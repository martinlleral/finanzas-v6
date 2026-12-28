# Tu propia instancia de Finanzas: guía de instalación

> **Probada el 27-28/11/2026** de punta a punta con una planilla nueva (en una
> cuenta que ya tenía otras), una compu con Chrome y un Android real (Chrome 158).
> Sin probar todavía: una cuenta de Google recién creada y el iPhone. Los pasos
> marcados con ⚠️ son los que falta confirmar.

## Cómo funciona, en tres líneas

- **La app** es una página web. Se abre desde un link y se puede dejar como ícono en el teléfono.
- **Tus datos** viven en una planilla de Google que es tuya. Nadie más la ve, tampoco quien te pasó la app.
- **Un puente** (un script de Google pegado a tu planilla) recibe lo que cargás en la app y lo escribe en la planilla.

Lo que vas a hacer es crear la planilla, pegarle el puente y decirle a la app dónde está. Es una sola vez.

## Qué necesitás

- Una cuenta de Google.
- Una computadora durante unos 15 minutos. La parte de Google no se puede hacer cómoda desde el teléfono.
- Tu teléfono, para el final.

## Antes de instalar nada: probala

Abrí <https://martinlleral.github.io/finanzas-v6>. Sin configurar nada arranca en
modo demo, con datos inventados. Sirve para ver si te gusta. Lo que cargues en
demo no va a ninguna planilla.

---

## Parte 1 · La planilla y el puente (en la computadora)

1. **Creá una planilla vacía.** Entrá a <https://sheets.new> y ponele un nombre, por ejemplo «Finanzas». Si a la derecha se abre un panel de «Tablas», cerralo.
2. **Abrí el editor del puente.** En el menú de la planilla: *Extensiones → Apps Script*. Se abre otra pestaña con un poco de código de ejemplo.
3. **Pegá el código.** Borrá todo lo que haya en el editor y pegá el contenido completo de [`server/apps_script.gs`](server/apps_script.gs). Guardá con el ícono del disquete.
4. **Corré la instalación.** Arriba, en el desplegable que está al lado de «Ejecutar», elegí `instalar` y tocá **▶ Ejecutar**.
5. **Dale permiso.** Google va a mostrar una pantalla que asusta: *«Google no verificó esta aplicación»*. Es esperable: el script es tuyo y lo acabás de pegar vos. Tocá *Configuración avanzada → Ir a Proyecto sin título (no seguro) → Permitir*. «Proyecto sin título» es el nombre que Google le puso a tu script. El permiso es para que el script escriba en tu planilla.
6. **Copiá tu token.** Abajo, en el *Registro de ejecución*, aparece «INSTALACIÓN LISTA» y una clave larga. Esa clave es tu **token**: copiala y guardala un minuto en un lugar a mano. Es la llave de tu planilla.
7. **Publicá el puente.** Arriba a la derecha: *Implementar → Nueva implementación*. En el engranaje elegí **App web**. Completá así y tocá *Implementar*:
   - *Ejecutar como:* **Yo**
   - *Usuarios con acceso:* **Cualquiera**. Viene en «Solo yo». Ojo: hay otra opción parecida, «Cualquier persona que tenga una Cuenta de Google». Con esa, la app no puede leer.
8. **Copiá la URL.** Termina en `/exec`. Es la dirección de tu puente.
9. **Comprobá que responde.** Pegá esa URL en el navegador y agregale al final `?action=ping`. Tenés que ver algo así:

   ```
   {"ok":true,"backend":"v8","tokenConfigurado":true}
   ```

   Si ves una página de error de Google, la URL no es la correcta. Volvé al paso 7.

> **«Cualquiera» no deja tu planilla abierta.** Quiere decir que la app
> puede hablar con el puente sin iniciar sesión en Google. Para leer o escribir
> hace falta además el token. La URL sola no alcanza.

## Parte 2 · Conectar la app (en la misma computadora)

1. Abrí <https://martinlleral.github.io/finanzas-v6>.
2. Tocá **⚙️** y después **Cambiar URL**.
3. Pegá la **URL** del paso 8 y aceptá.
4. En la pantalla siguiente pegá el **token** del paso 6 y aceptá. Aunque el campo diga «opcional», no lo es: sin token el puente rechaza todo. Tocá OK en el aviso y la app se recarga.
5. **Probá.** Cargá un gasto de $1. Mirá tu planilla: tiene que aparecer en la fila 2, debajo de los títulos.
6. En **⚙️** tocá **🩺 Probar conexión**. Las tres pruebas tienen que dar ✅: lectura, escritura e idempotencia.

## Parte 3 · Tu teléfono

En la computadora, en **⚙️**, tocá **📱 Configurar otro dispositivo**. Aparece un código QR.

**Android.** Escaneá el QR con la cámara y abrí el link. Se abre la app en Chrome, ya conectada. Para dejarla como ícono, en el menú de Chrome (⋮) elegí *Instalar y crear acceso directo* → **Crear acceso directo** → *Agregar*, y aceptá el cartel del teléfono. Chrome también puede ofrecerte **Instalar**: esa opción es nueva y todavía no la probamos en un teléfono; si la elegís, abrí la app desde el ícono y corré el 🩺. El ícono comparte los datos con Chrome: abrirla desde el ícono o desde Chrome es lo mismo.

Después, en **⚙️**, ponele un nombre al teléfono (por ejemplo, el tuyo) y tocá **🩺 Probar conexión**, con la pantalla prendida hasta que termine.

**iPhone.** ⚠️ Acá hay una trampa conocida. El ícono de la pantalla de inicio guarda sus datos **aparte** de Safari. Si escaneás el QR, la configuración queda en Safari y el ícono arranca vacío. El orden que funciona hoy es:

1. Abrí <https://martinlleral.github.io/finanzas-v6> en Safari.
2. *Compartir → Agregar a inicio.*
3. Abrí la app **desde el ícono**. Va a avisar que es una demo: tocá «Ver la demo».
4. Adentro del ícono: **⚙️ → Cambiar URL**, y pegá primero la URL y después el token. Para tenerlos en el teléfono, mandátelos a vos misma por un chat o una nota.
5. Tocá **🩺 Probar conexión** y confirmá las tres ✅.

Desde ese momento usá siempre el ícono. Si alguna vez abrís la app en Safari, es otra copia con otros datos.

## Parte 4 · Sumar a otra persona de tu casa

Desde un dispositivo que ya funcione: **⚙️ → 📱 Configurar otro dispositivo**, y que escanee el QR. En iPhone vale lo mismo que en la parte 3.

> **El QR es la llave completa.** Quien lo escanee puede leer y escribir en tu
> planilla. Mostralo solo a quien quieras darle ese acceso.

---

## Si algo no anda

Lo primero es siempre **⚙️ → 🩺 Probar conexión**. El resultado se copia solo al portapapeles, listo para pegarlo en un chat a quien te esté ayudando. No incluye tu token ni tu URL.

| Qué ves | Qué suele ser | Qué hacer |
|---|---|---|
| «El token de acceso no coincide» | El token cargado no es el de tu puente | ⚙️ → Cambiar URL, y volver a pegar los dos datos |
| Lectura ❌ «respuesta ilegible» | La URL guardada no llega a tu puente | Repetir el paso 9 de la parte 1 con esa URL |
| El primer gasto no aparece en la app | La planilla no tiene los títulos en la fila 1 | Correr `instalar` (parte 1, paso 4) |
| Movimientos «sin subir» | No hay señal, o el token está mal | Nada se pierde: suben solos cuando se arregla |
| «No se pudo subir» | En Android con ahorro de batería, el teléfono se bloqueó o la pantalla se apagó justo después de cargar | Se vuelve a intentar solo cuando abrís la app; si el aviso sigue, tocá 🔄. **No lo cargues de nuevo:** puede que ya esté en la planilla, y reintentar no lo duplica |
| El 🩺 da ❌ en lectura y escritura | La pantalla se apagó durante la prueba | Repetila con la pantalla prendida |
| «Esto es una demo» o «Se perdió la conexión con tu planilla», y ya la usabas | Ese dispositivo perdió la dirección de tu planilla. Los gastos que muestra son inventados; los tuyos siguen en la planilla | No cargues nada ahí. Volvé a conectarlo con el QR (parte 4) y ponele otra vez su nombre en ⚙️ si cambió |
| «Hay movimientos que nunca subieron» | Se cargaron mientras el dispositivo estaba desconectado | Si son gastos de verdad, «Subirlos». Si ya los volviste a cargar, van a quedar dos veces: borrá uno desde la app |
| El ícono del iPhone está vacío y Safari no | Son dos copias separadas | Configurar adentro del ícono (parte 3) |

## Cuidar la llave

- **No compartas** la URL junto con el token, ni una captura del QR.
- **Si se filtró,** cambiá el token: en el editor del puente elegí `setupToken` y ▶ Ejecutar. Genera uno nuevo. Después hay que cargarlo de nuevo en cada dispositivo.
- **Para saber si hay token** sin verlo: `verificarToken`.

## Cuando salga una versión nueva

- **La app** se actualiza sola: es una página. En iPhone conviene cerrarla y volver a abrirla.
- **El puente** no se actualiza solo. Hay que pegar el archivo nuevo en el editor, guardar y publicar así: *Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar*. **No** uses «Nueva implementación»: crea otra URL y tus dispositivos seguirían hablando con el código viejo.

## Si querés dejar de usarla

Primero apagá el puente: en el editor, *Implementar → Administrar implementaciones →* el ícono de **Archivar**. Desde ese momento la URL deja de responder. Después, si querés, mandá la planilla a la papelera.

El orden importa. Si mandás la planilla a la papelera primero, el puente **sigue respondiendo** y el editor no se puede abrir desde la papelera: hay que sacar la planilla de la papelera, archivar y volver a mandarla.
