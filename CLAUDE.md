# Finanzas V6.2 — App de Finanzas Personales

## Qué es
Aplicación web de finanzas personales para registrar ingresos y egresos, con sincronización opcional a Google Sheets e interfaz neumórfica.

## Stack
- HTML5 + CSS3 + JavaScript vanilla
- Chart.js (gráficos)
- canvas-confetti (animaciones)
- Google Apps Script (sync con Google Sheets, opcional)
- localStorage (persistencia offline)

## Estructura
- **Archivo único**: `index.html` (~4800 líneas). **Line endings LF**, igual que el resto del repo (`core.autocrlf=input`, sin `.gitattributes`). Fue CRLF hasta que se normalizó; la regla que sobrevive es la razón, no el formato: **no correr nada que reescriba los finales de línea de punta a punta** — genera un diff de miles de líneas irrevisable que esconde el cambio real.
- `server/apps_script.gs` (backend, **LF**) — se despliega a mano copiando y pegando en el editor de Apps Script.
- `server/dedupe_movimientos.py` — limpieza de duplicados históricos del sheet (dry-run por default).
- `docs/spec-entrar-con-google.md` — spec del camino B (la app escribe directo en la planilla, sin Apps Script). **Sin construir**: arranca por dos pruebas que deciden si se hace.
- Vistas: home, historial, tendencias, Mar de Pan, hogar, config, mes, breakdown, sub, confirm
- Modales: categorías, acciones de tx, diálogo, QR
- `lib/`: librerías y tipografía de terceros, servidas por la propia app (versiones y origen en `lib/README.md`). **No volver a un CDN**: el 27/12/2026 jsDelivr rechazó a una casa entera.
- Sin package.json — todo vanilla, sin build step

## Deploy
- Cliente: GitHub Pages via GitHub Actions → https://martinlleral.github.io/finanzas-v6. **Se publica al pushear `main`, solo si pasan todas las suites en GitHub.** En una rama `calidad-*` corren las suites y no se publica. El sitio lleva solo `index.html`, `sw.js`, `manifest.webmanifest` y `lib/`: un archivo nuevo que la app use hay que sumarlo en `deploy.yml`.
- Instancia nueva (otra persona, su propia planilla): `ONBOARDING.md`.
- Qué backend está publicado: `curl -sL "<API_URL>?action=ping"` devuelve la versión (desde el backend v8; uno anterior contesta `{"error":"Unauthorized"}`).
- Backend: manual. Desplegar **el servidor primero**; ambas direcciones son compatibles (servidor v3 + cliente v2 funciona; cliente v3 + servidor v2 funciona degradado sin dedupe).

## Configuración
- `API_URL`: vacía por defecto, así la app arranca en modo local/offline y no
  necesita backend para probarla
- `SCHEMA`: configurable con categorías y subcategorías
- **Módulos (fase A):** el negocio está activo solo si el esquema tiene su categoría (`negocioActivo()`). Una instancia nueva arranca con `SCHEMA_HOGAR` y no ve nada del negocio; la familiar lo tiene en su esquema sincronizado y no se migra. Todo lo que depende del módulo pregunta por esa función: la fase B (elegir módulos al empezar) entra por ahí.
- **Esquema y alias se guardan por planilla y juntos**: `localStorage['FINANZAS_CFG::' + conector.clavePlanilla()] = {schema, aliases}` (con Apps Script, la clave es la URL), solo vía `_guardarConfigLocal()`. El mismo navegador puede usar dos planillas; con un caché único, las categorías de una terminaban subidas a la otra. `FINANZAS_SCHEMA`/`FINANZAS_ALIASES` son el formato viejo: se migran a la planilla conectada y se borran; antes de cambiar de planilla (QR, ⚙️), `_anotarOrigenCacheViejo()` anota de cuál eran para que no se migren a la nueva. Guardar la config exige `_esquemaConfirmado` (leída de esta planilla o de su caché).
- **Una extracción se reconoce por la marca `Extracción→Hogar`** en la descripción, esté el módulo visible o no. El editor de movimientos no la deja borrar.
- ⚠️ **`SCHEMA_DEMO` va con categorías genéricas de ejemplo.** Es el esquema que
  ve cualquiera que abra la demo: no poner ahí las categorías de una instancia
  real, aunque parezcan inocuas (un árbol de categorías dice bastante sobre la
  economía de quien lo usa).

## Contrato con el sheet
Esquema **posicional, SIN fila de header**. La fila 1 puede contener un
movimiento con texto de header pegado en la col G; `getRawData()` la saltea, así
que esa fila es invisible para la app. No escribir nada en la fila 1.

```
A Fecha | B Tipo | C Categoría | D Subcategoría | E Monto | F Descripción | G Forma de Pago | H uid | I origen
```

- **Columna H = uid**: clave de idempotencia. Filas legacy y las que escribe `cierre.py` la tienen vacía → el servidor las trata como "sin idempotencia, escribir siempre".
- **Columna I = origen**: qué dispositivo escribió la fila (`DEVICE_NAME`, se cambia en ⚙️). Aditiva como la H; las filas de `cierre.py` la tienen vacía.
- Las filas `__CONFIG__` **no son movimientos**: son el SCHEMA/ALIASES serializados en base64 dentro del campo descripción.
- El sheet lo escribe **también** `cierre.py --cargar-finanzas` del skill `/cierremdp` (gspread + service account, filas de 7 columnas). No romper ese contrato.

## Convenciones aprendidas (no romper)
- **La app abre sin señal** (`sw.js`): la página se pide a la red y, si no contesta en 2,5 s, sale la copia guardada; `lib/` se guarda una vez, por eso cada archivo lleva su versión en el nombre. **Si cambia la lista de `lib/`, actualizar `ARCHIVOS` y subir el número de `CACHE`.** El service worker nunca toca los pedidos a la planilla ni guarda el link con el token. **Una página se entrega y se guarda solo si llegó entera** (hasta `</html>`): con media página, la app se ve y no responde.
- **El manifiesto no se ofrece en iPhone**: ahí el ícono conserva el link con el que se agregó, y con manifiesto arrancaría sin él, en la demo.
- **Cero servidores ajenos**: ni letra, ni gráficos, ni sonido. `pwa-test.js` lo vigila.
- **Primero la cola, después la pantalla.** En `submitFinal`, `enqueueSync` va antes de dibujar, guardar el caché o festejar: si algo de eso falla, el gasto ya está a salvo. Editar y borrar son al revés que antes: la pantalla cambia **cuando la planilla confirmó**, y si no confirmó se dice (`updateTxFromSheet`, `deleteTxFromSheet`).
- **Que un envío llegue es la prueba de que hay señal**, no el evento `online`: con una VPN el navegador no lo dispara nunca (visto en un Android el 28/12/2026). Por eso `_drainQueue` vuelve a leer si la última lectura había fallado.
- **Una lectura vieja no se aplica.** Todo lo que cambia la planilla desde la app pasa por `_cambiando()` o suma a `_cambios`; `fetchSync` descarta lo que se leyó antes de ese cambio.
- **Lo pendiente es de su planilla.** Cambiar de planilla va siempre por `_cambiarPlanilla()`, que guarda aparte la cola de la anterior. Un link con otra planilla pregunta antes. Una página que quedó abierta con la planilla anterior (`_otraPlanilla()`) no escribe ni manda nada: se recarga.
- **Recargar es `_recargar()`**, nunca `location.reload()`: un `history.go` pedido justo antes cancela la recarga y la app sigue con la planilla anterior (en WebKit, siempre).
- **El botón atrás cierra una capa.** Cada vista, modal o confirmación cuenta en `_profundidad()`, y `_ajustarHistorial()` acomoda el historial del navegador. No llamar a `history.pushState` ni a `history.back` en otro lado. Los modales se abren y cierran con `openModalA11y`/`closeModalA11y`, y los carteles (`#uiDialogModal`) van arriba de todos.
- **El documento nunca scrollea.** Todo el scroll vive dentro de cada `.app-view`. Las 8 vistas inactivas están en `translateX(100%)`: la contención depende de `html{overflow:clip}` + `body{position:relative;overflow:clip}`. Tocar eso destapa 8 anchos de pantalla de scroll lateral.
- Variables de layout en `:root`: `--pad-x` (padding lateral de las vistas) y `--sa-*` (safe-area del notch; valen 0px sin `viewport-fit=cover`).
- `--amt-chars` la escribe `setAmountDisplay()` y la consume el `clamp()` de `.amount-display`. **Ese es el único lugar que puede escribir el monto en pantalla.**
- El coeficiente `0.62` del clamp es el ancho de avance de un dígito en Outfit 300. **Si se cambia la tipografía, re-medirlo con Playwright**, no adivinarlo (medido 31/7/2026: 0.59).
- **Toda conversación con donde viven los datos pasa por `conector`** (spec de B, §3): leer, agregar, editar, borrar, guardar la config y el 🩺. Hoy hay uno, `crearConectorAppsScript()`; B y C son otro conector con el mismo contrato (está escrito arriba de esa función). La cola, los reintentos, el buffer optimista y el dead-letter son de la app, no del conector. Sin destino configurado `conector` es `null`: es la demo (`IS_DEMO`). Lo que todavía lee `API_URL`/`API_TOKEN` directo es el ⚙️ de Apps Script (QR, «Cambiar URL», el estado del token) y la migración del caché viejo (`FINANZAS_SCHEMA_ORIGEN` se anota y se compara con la URL): se reemplaza en la fase 4. Hoy da lo mismo, porque la clave de Apps Script es la URL; un conector cuya clave no lo sea tiene que pasar esas comparaciones a `clavePlanilla()`.
- Todo POST a Apps Script pasa por `apiPost(url, payload)` (lo llama solo su conector), que usa `Content-Type: text/plain;charset=utf-8` **a propósito**: `application/json` no es CORS-safelisted y dispara un preflight que Apps Script no responde. Volver a `no-cors` reintroduce los duplicados.
- El `uid` **tiene que viajar al servidor** en cada POST. Es lo único que evita que un reintento escriba la fila dos veces.
- La config se serializa con `jsonToB64`/`b64ToJson` (TextEncoder). **No usar `btoa` directo**: escribe latin-1, rompe los acentos y explota con un emoji.
- Offline-first: funciona sin API configurada
- Formatos argentinos (ARS, dd/MM/yyyy)

## Auditoría del dato
El skill `/auditarfinanzas` (en `~/.claude/skills/auditarfinanzas/`) audita el sheet read-only y traduce cada hallazgo a un fix con archivo:línea. Correrlo después de cada tanda de fixes (`quick`) o una vez por mes (`deep`). Guarda un libro mayor que mide si los fixes anteriores funcionaron.

**El skill LEE; los scripts de `server/` ESCRIBEN.** Esa separación es deliberada: la promesa de que `auditar.py` no puede tocar la base de datos de la familia es lo que lo hace confiable, y tiene un guard que se auto-verifica. Después de cada corrida de auditoría:

```bash
~/.venvs/facturador/bin/python server/publicar_auditoria.py --aplicar
```

Eso refresca la pestaña **`Auditoría`** del spreadsheet: las 5 advertencias para leer los datos (plata contada dos veces, montos nominales en un país con inflación alta, desde cuándo hay registro real del negocio, subregistro reciente, negocio+hogar mezclados) con los números **calculados del dato**, no escritos a mano. Más el estado del dato y el libro de fixes.

Es seguro para el uso diario: escribe solo en esa pestaña, tiene un assert de que el destino no es `Movimientos`, verifica después que la hoja de datos no cambió, y la app nunca la lee (`getSheet()` busca `Movimientos` por nombre).

## Tests (requieren `npm i -g playwright && playwright install chromium webkit`)

**`tools/todos.sh`** corre todas en paralelo y sale con error si alguna falla. En GitHub corren de a dos y con más espera (`A_LA_VEZ=2`, `LENTO=4`): con 4 núcleos, todas juntas dejan a WebKit sin dibujar y fallan pruebas sanas. **Las suites abren la app por http** (`servir()` en `tools/_playwright.js`), nunca con `file://`: ahí Chromium a veces pierde `localStorage` al recargar. **Una prueba espera un hecho antes que un tiempo fijo**: las que contaban milisegundos fallaban al azar allá. Para reproducir esa lentitud en una Mac: `LENTO=4 A_LA_VEZ=3 taskpolicy -c background tools/todos.sh`. De a una:

```bash
node tools/sync-test.js index.html          # motor de sincronización — 15/15
node tools/auth-test.js server/apps_script.gs     # autenticación — 11/11
node tools/backend-test.js server/apps_script.gs  # backend contra hoja simulada — 29/29
node tools/diag-test.js index.html          # el 🩺 de ⚙️ — 7/7
node tools/hogar-test.js index.html         # módulos: modo hogar vs instancia familiar — 33/33
node tools/layout-harness.js index.html     # layout — 0 fallas de 105 mediciones
node tools/smoke-test.js index.html         # flujo end-to-end + calibración tipográfica
node tools/torta-test.js index.html         # colores de las tortas — 38/38
node tools/avisos-test.js index.html        # avisos del hogar en impersonal — 4/4
node tools/fecha-test.js index.html         # la fecha de un gasto, en hora del teléfono — 3/3
node tools/demo-test.js index.html          # la demo se anuncia y la desconexión no pierde gastos — 14/14
node tools/confianza-test.js index.html     # lo que la app dice es cierto, y lo cargado llega — 37/37 (y con `--webkit`)
node tools/pwa-test.js index.html           # abre sin señal, se instala y se actualiza sola — 17/17
```

- **`sync-test.js`** cubre los caminos donde un bug **no se ve**: la transacción se escribe dos veces o desaparece en silencio. Mockea el servidor y verifica el estado real de la cola, el buffer optimista y los POST. Contra el código previo a la v3 pasaban **1 de los 5 primeros** (el primero falla con `filasEnSheet: esperaba 1, hubo 2`, que es el bug reproducido). Los casos D11 simulan un Android con ahorro de batería y el teléfono bloqueado: se agotan los 8 reintentos y, al volver a la app (`visibilitychange`) o al abrirla de cero, el movimiento se sube solo, sin duplicar aunque el primer envío hubiera llegado; un rechazo no se reenvía y un fallido que se borró no vuelve. Contra `694640f` pasa **6 de 9**.
- **`auth-test.js`** mockea `PropertiesService` para correr `checkAuth_` fuera de Google. Contra la versión previa pasa **2 de 11**.
- **`backend-test.js`** corre el `.gs` real contra un Google Sheets simulado: idempotencia por uid, validar-todo-antes-de-escribir, truncado de config vs descripción, lock ocupado, expansión de grilla, delete por uid. Es la otra mitad de `sync-test.js` (que prueba el cliente contra un servidor simulado). Contra el backend previo a la v7 pasa **0 de 16** (hoy son 29 casos: se sumaron `instalar()`, `ping` y la versión en las respuestas).
- **`diag-test.js`** prueba el diagnóstico de conexión contra un servidor simulado. Existe porque el 🩺 informó «IDEMPOTENCIA ❌ — puede duplicar» cuando el servidor no había duplicado: lo que había fallado era el segundo envío de la prueba. **Un diagnóstico que miente manda a buscar una falla que no existe.** Contra el cliente v7.6 pasa **2 de 5**.
- **`hogar-test.js`** prueba los módulos: una instancia nueva nace sin negocio, la familiar sigue igual, y el negocio aparece sin recargar cuando la sincronización trae su esquema. Contra la v7.7 pasa **1 de 8**; contra la v7.8 original, **13 de 32**; contra la penúltima tanda de arreglos (`4ada9d0`), **30 de 32**.
- **`torta-test.js`** dibuja las cuatro tortas reales con los tres esquemas del código y mira los colores que quedaron en el gráfico. El color sale del **orden en el menú** (`coloresTorta`), no de un hash del nombre: con 12 colores, el hash hacía chocar dos categorías ya con 5 o 6 porciones. Contra el código anterior (`22e4bdd`) pasa **14 de 37**; contra `38b9057`, que tenía 12 colores, falla solo el hogar de 13 categorías.
- **`layout-harness.js`**: 7 viewports × 10 vistas × 4 modales, con montos de 9 dígitos tipeados por la ruta real y stress de `$123.456.789`. **Assertion: 0 fallas.** Baseline del 31/7/2026 antes de los fixes: 105.

- **`fecha-test.js`** fija el reloj a las 22:30 del 31/12 en hora argentina (en UTC ya es 1/1) y mira la fecha que propone la confirmación, la que se guarda con el campo vacío, el mes que exporta «Exportar mes» y el día del caché de los avisos; el mediodía del mismo día es el control. Además, ninguna fecha de calendario puede armarse con `toISOString().slice(…)`: da la fecha en UTC, y de 21 a 24 h ya es mañana. Para una fecha, `fechaLocal()`. Contra `694640f` pasa **1 de 3** (el control).

- **`avisos-test.js`** mira que los avisos del hogar hablen en impersonal («se gastó», «el patrimonio del hogar»). En un hogar de dos, «gastaste… Aflojá un toque» le llega a quien tenga el teléfono por un gasto que pudo hacer la otra persona. Dos mitades: todos los textos de `_computeInsightsInner` salvo los del negocio (que le hablan a quien lo lleva), y tres escenarios con fecha fija que disparan los avisos con verbo, con un chequeo de **qué** avisos aparecieron para que el léxico no pase solo. Contra `22baddd` pasa **0 de 4**; con los avisos apagados (un mutante), los tres escenarios fallan por cobertura.

- **`confianza-test.js`** simula lo que pasa cuando algo sale mal: sin señal, sin un archivo, sin lugar, dos cosas a la vez, el botón atrás. Corre contra una planilla falsa que sobrevive a las recargas y maneja la app como una persona. `todos.sh` lo corre también en WebKit, el motor de iPhone. Contra `7eb4836` pasa **6 de 37**.

- **`demo-test.js`** cubre lo que pasa sin la dirección de la planilla: la demo se anuncia al abrir, un teléfono que estuvo conectado dice que perdió la conexión (`SE_DESCONECTO`), ⚙️ pregunta antes de desconectar, lo cargado en la demo se ofrece subir al reconectar (`_ofrecerHuerfanos`; antes se veía como cargado y no subía nunca) y la demo no nombra al negocio real. Contra `07731e8` pasa **2 de 14** (los dos controles). Los demás tests que abren la demo marcan `FINANZAS_DEMO_VISTA` para saltear el aviso.

**Mutantes del conector (fase 1, 06/12/2026):** se rompió a propósito cada método del conector (16 mutantes). Con las suites de antes se atrapaban 6: no miraban «ok sin el uid», el aviso del token, una lectura fallida leída como planilla vacía, que editar y borrar lleguen y avisen, la clave del caché de config ni dos líneas del 🩺. Se sumaron 8 casos (sync, hogar, diag) que pasan contra `07731e8` y matan a los 10 que sobrevivían. Después, la revisión adversarial encontró que ninguna suite miraba la forma de los pedidos (el token, la URL de lectura, el Content-Type): un caso en `sync-test` y otro en el caso base de `diag-test`, con 9 mutantes que sacan el token o mandan `application/json`. El arnés queda en `tools/mutantes-conector.py` (hoy 27 mutantes más un control que no rompe nada; 44 min medidos el 07/12). **El control corre primero: si falla, la corrida no vale y el arnés sale con 2 sin correr nada** (antes, con playwright ausente, todo salía «atrapado» y el resumen daba la cobertura completa). **Si se toca el conector, correrlo: tiene que atraparlos a todos (salida 0).**

**Correr `tools/todos.sh` antes de publicar cualquier cambio.** `shot-375-home.png` se renueva solo a pedido: `node tools/smoke-test.js index.html --foto`.

## Seguridad: el token

**No está en el código, y es a propósito.** Vive en las Propiedades del script (Apps Script → Configuración del proyecto → Propiedades → `SECRET_TOKEN`). Antes era una constante con un placeholder en el repo; como el despliegue es "seleccioná todo y reemplazá", pegar el archivo pisaba el token real con el placeholder — y `checkAuth_` tenía un modo permisivo justo para ese valor, así que **la autenticación se apagaba en silencio**.

- `verificarToken()` desde el editor dice si está configurado, sin revelarlo.
- `setupToken()` genera y guarda uno nuevo (después hay que cargarlo en cada dispositivo desde ⚙️).
- **Falla cerrado**: sin token configurado el script rechaza todo (la única excepción es `?action=ping`, que va antes de la autenticación y por eso no lee ni escribe la planilla: solo dice la versión y si hay token). Es deliberado — un servidor cerrado se nota en el primer uso, uno abierto no se nota nunca. Nada se pierde: el cliente encola y reintenta.
- Chequeo externo: `curl "<API_URL>?action=getRawData&token=BASURA"` tiene que devolver `{"error":"Unauthorized"}`.
