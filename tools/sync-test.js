/**
 * Tests del motor de sincronización.
 *
 * Estos son los caminos donde un bug NO se ve: la transacción desaparece en
 * silencio o se escribe dos veces, y nadie se entera hasta revisar el sheet.
 * Se mockea `fetch` para simular al servidor y se verifica el estado real de
 * la cola, del buffer optimista y de los POST que salieron.
 *
 * Uso: node tools/sync-test.js index.html
 *
 * Para comprobar que los tests SIRVEN (o sea, que fallan cuando el bug está):
 *
 *     git show <commit-anterior-a-la-v3>:index.html > /tmp/viejo.html
 *     node tools/sync-test.js /tmp/viejo.html
 *
 * Contra el código previo a la v3 pasaban 1 de los 5 primeros. El primero
 * falla con `filasEnSheet: esperaba 1, hubo 2` y `uidsEnviados: ["", ""]`: el
 * cliente viejo mandaba el uid vacío y una sola transacción terminaba escrita
 * dos veces. Ese es, exactamente, el bug que se veía en el sheet.
 *
 * Los casos «al volver a la app» (D11) simulan un Android con ahorro de
 * batería: con la pantalla bloqueada fallan todos los envíos, se agotan los 8
 * reintentos y el movimiento queda en fallidos (medido el 28/11/2026). Contra
 * 694640f pasan 6 de 9: fallan el del gasto que queda trabado (A), el del
 * borrado (C) y el de la app que se abre de cero (D); el del rechazo (B) es
 * una guarda y pasa en las dos versiones.
 * El C además falla contra un mutante que reencola sin olvidar lo borrado: la
 * fila borrada vuelve a la planilla.
 *
 * Los cinco casos de la fase 1 del conector (06/12/2026: «ok sin el uid»,
 * «backend viejo», «Unauthorized», «editar» y «no se encontró») miran conductas
 * que ya existían y que ninguna suite cubría: rompiendo el conector a propósito
 * (16 mutantes), las suites de antes atraparon 6. Pasan contra 07731e8 (antes del
 * conector) y contra la rama, y cada uno falla contra el mutante que rompe lo suyo.
 * El de «los pedidos de siempre» se sumó después de la revisión adversarial de
 * la fase 1: ningún caso miraba el token, la URL de lectura ni el Content-Type.
 */
const { chromium, servir } = require('./_playwright');
const path = require('path');

// Prepara la página: API configurada + fetch mockeado
const PREPARAR = (guion) => {
  window.__posts = [];            // solo las altas (addTransaction/s)
  window.__otras = [];            // los borrados
  window.__guion = guion;         // respuestas por índice de POST
  window.__sheet = [];            // filas "escritas" en el sheet falso
  window.__pedidos = [];          // TODO lo que salió, tal cual: url, método, Content-Type, cuerpo
  const realFetch = window.fetch;
  window.fetch = async (url, opt) => {
    window.__pedidos.push({ url: String(url), metodo: (opt && opt.method) || 'GET',
                            ct: opt && opt.headers ? opt.headers['Content-Type'] : undefined,
                            modo: opt ? opt.mode : undefined,
                            body: opt && opt.body ? JSON.parse(opt.body) : null });
    if (!opt || opt.method !== 'POST') {
      // GET getRawData → devolver el sheet falso (o el error que diga el caso)
      const cuerpo = window.__getError ? { error: window.__getError } : window.__sheet;
      return { ok: true, status: 200, json: async () => cuerpo,
               text: async () => JSON.stringify(cuerpo) };
    }
    const body = JSON.parse(opt.body);
    if (body.action === 'deleteTransaction') {
      // Como el backend: borra por uid.
      window.__otras.push(body);
      const antes = window.__sheet.length;
      window.__sheet = window.__sheet.filter(r => !(body.uid && r.u === body.uid));
      return { ok: true, status: 200,
               text: async () => JSON.stringify({ ok: true, deleted: antes - window.__sheet.length }) };
    }
    if (body.action === 'updateTransaction') {
      // Como el backend: edita por uid las claves que lleguen en `changes`.
      window.__otras.push(body);
      const fila = window.__sheet.find(r => body.uid && r.u === body.uid);
      if (fila) Object.keys(body.changes || {}).forEach(k => { fila[k] = body.changes[k]; });
      return { ok: true, status: 200,
               text: async () => JSON.stringify({ ok: true, updated: fila ? 1 : 0 }) };
    }
    window.__posts.push(body);
    const i = window.__posts.length - 1;
    const resp = window.__guion[i] || window.__guion[window.__guion.length - 1] || { kind: 'ok' };

    // El servidor idempotente: escribe solo los uid que no estén
    const txs = body.txs || [body];
    window.__escritosEnEstePost = [];
    if (resp.kind === 'ok' || resp.kind === 'ok-pero-sin-respuesta' || resp.kind === 'ok-viejo') {
      txs.forEach(t => {
        if (t.uid && window.__sheet.some(r => r.u === t.uid)) return;  // dedupe por uid
        window.__escritosEnEstePost.push(t.uid);
        window.__sheet.push({ d: t.date, t: t.type, c: t.category, s: t.subcategory,
                              a: t.amount, desc: t.description, p: t.paymentMethod || '',
                              u: t.uid || '' });
      });
    }
    if (resp.kind === 'ok') {
      // Como el backend v7+: dice qué uid escribió y cuál salteó por repetido.
      const escritos = window.__escritosEnEstePost || [];
      const salteados = txs.map(t => t.uid).filter(u => u && !escritos.includes(u));
      return { ok: true, status: 200, text: async () => JSON.stringify({
        ok: true, written: escritos.length, writtenUids: escritos, skipped: salteados }) };
    }
    if (resp.kind === 'ok-sin-mi-uid') {
      // Contesta ok, pero no escribió ni salteó este uid: `ok` dice «terminé»,
      // no «guardé lo tuyo». Pasó con un `{ok:true, written:0}`.
      return { ok: true, status: 200, text: async () => JSON.stringify({
        ok: true, written: 0, writtenUids: [], skipped: [] }) };
    }
    if (resp.kind === 'ok-viejo') {
      // Un backend anterior a la v7: escribe y contesta ok, sin decir qué uid.
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, written: txs.length }) };
    }
    if (resp.kind === 'ok-pero-sin-respuesta') {
      // ESTE es el caso que generaba los duplicados: el servidor escribió,
      // pero la respuesta no vuelve (corte de red a mitad del 302).
      throw new TypeError('Failed to fetch');
    }
    if (resp.kind === 'sin-red') {
      // Pantalla bloqueada con ahorro de batería: el envío ni sale.
      throw new TypeError('Failed to fetch');
    }
    if (resp.kind === 'transitorio') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ error: 'Sheet ocupado, reintentá', retriable: true }) };
    }
    if (resp.kind === 'fatal') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ error: 'Tipo inválido: X' }) };
    }
    return realFetch(url, opt);
  };
};

const CARGAR_TX = ({ desc, monto }) => {
  const tx = { _uid: _makeTxUid(), d: '2026-07-31', t: 'Egreso', c: 'HogarYVida',
               s: 'Familia', a: monto, desc: desc, p: '' };
  OPTIMISTIC_TXS.push(tx);
  saveOptimisticTxs();
  TRANSACTIONS.push(tx);
  enqueueSync([tx]);
  // Los casos comparan contra este: después de una lectura, la fila que está en
  // pantalla es la de la planilla y trae su uid en `u`, no en `_uid`.
  window.__uidCargado = tx._uid;
  return tx._uid;
};

// Defensivo a propósito: este mismo test tiene que poder correr contra la
// versión VIEJA del cliente (que no tiene _loadQueue ni dead-letter) para
// demostrar que efectivamente REPRODUCE el bug. Un test que pasa en las dos
// versiones no prueba nada.
const ESTADO = () => ({
  posts: window.__posts.length,
  filasEnSheet: window.__sheet.length,
  cola: (typeof _loadQueue === 'function'
          ? _loadQueue().length
          : JSON.parse(localStorage.getItem('FINANZAS_PENDING') || '[]').length),
  optimistas: OPTIMISTIC_TXS.length,
  deadLetter: (typeof _deadLetterCount === 'function' ? _deadLetterCount() : 0),
  uidsEnviados: window.__posts.map(p => p.uid || (p.txs || []).map(t => t.uid).join(',')),
  uidsDistintos: new Set(window.__posts.map(p => p.uid || (p.txs || []).map(t => t.uid).join(','))).size,
});

// Insiste hasta que el movimiento cae en fallidos (8 envíos que no vuelven).
const AGOTAR_REINTENTOS = async () => {
  for (let i = 0; i < 20 && _deadLetterCount() === 0; i++) await processPendingQueue();
};

// Se bloquea el teléfono y se vuelve a la app: es lo que dispara un Android al
// desbloquear. `online` no se dispara en ese caso (medido el 28/11).
const VOLVER_A_LA_APP = () => {
  const poner = (estado) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  // Con una lectura reciente, para mirar solo el reintento: si no, la app además
  // vuelve a leer la planilla (eso lo prueba confianza-test.js).
  if (typeof _lecturaFallo !== 'undefined') { _lecturaFallo = false; localStorage.setItem('FINANZAS_LEIDA_A', String(Date.now())); }
  poner('hidden');
  poner('visible');
};

const OCHO_SIN_VOLVER = [{ kind: 'ok-pero-sin-respuesta' }, ...Array(7).fill({ kind: 'sin-red' })];

const CASOS = [
  {
    nombre: 'Servidor escribe pero la respuesta no vuelve → el retry NO debe duplicar',
    guion: [{ kind: 'ok-pero-sin-respuesta' }, { kind: 'ok' }],
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0 },
    porque: 'Es el bug original. El uid hace que el segundo POST sea un no-op en el servidor.',
  },
  {
    nombre: 'Error transitorio (lock ocupado) → reintenta, NO descarta',
    guion: [{ kind: 'transitorio' }, { kind: 'ok' }],
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0 },
    porque: 'Dos dispositivos guardando a la vez es normal en una familia. Descartarla perdería el gasto.',
  },
  {
    nombre: 'Error fatal (validación) → dead-letter, NO reintenta al infinito',
    guion: [{ kind: 'fatal' }],
    esperado: { filasEnSheet: 0, cola: 0, deadLetter: 1, posts: 1 },
    porque: 'Reintentar un "Tipo inválido" 8 veces no lo arregla.',
  },
  {
    nombre: 'Tras un fatal, la tx queda BORRABLE (no fantasma imborrable)',
    guion: [{ kind: 'fatal' }],
    esperadoExtra: async (page) => ({
      borrable: await page.evaluate(() => {
        const tx = OPTIMISTIC_TXS[OPTIMISTIC_TXS.length - 1];
        return tx ? !_txIsPendingSync(tx) : null;
      }),
    }),
    esperado: { deadLetter: 1 },
    esperadoExtraValores: { borrable: true },
    porque: 'Si _txIsPendingSync la sigue bloqueando, queda visible y sin poder borrarse nunca.',
  },
  {
    nombre: 'Dos gastos IDÉNTICOS legítimos → se guardan los DOS',
    dos: true,
    guion: [{ kind: 'ok' }, { kind: 'ok' }],
    esperado: { filasEnSheet: 2, cola: 0, deadLetter: 0 },
    porque: '"Niñera $8000" dos veces el mismo día pasa de verdad. Purgar por firma perdería uno EN SILENCIO.',
  },
  {
    nombre: 'El servidor dice ok pero NO confirma el uid → el movimiento sigue en la cola y sube después',
    guion: [{ kind: 'ok-sin-mi-uid' }, { kind: 'ok' }],
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0, optimistas: 0, posts: 2 },
    porque: 'Un ok que no trae el uid propio no saca nada de la cola: si lo sacara, el gasto no estaría en ningún lado (pasó con {ok:true, written:0}).',
  },
  {
    nombre: 'Backend viejo, sin writtenUids → se confía en el ok y la cola no se traba',
    guion: [{ kind: 'ok-viejo' }],
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0, optimistas: 0, posts: 1 },
    porque: 'Un teléfono nuevo contra un script viejo no puede hacer otra cosa: bloquear la cola sería peor.',
  },
  {
    nombre: 'La lectura vuelve con «Unauthorized» → avisa que el token no coincide',
    guion: [{ kind: 'ok' }],
    pasos: async (page) => page.evaluate(async () => {
      await new Promise(r => setTimeout(r, 300));
      window.__getError = 'Unauthorized';
      const t = document.getElementById('toast'); t.innerText = '';
      const r = await fetchSync();
      return { lecturaDevolvio: r, avisoToken: /token de acceso no coincide/.test(t.innerText) };
    }),
    esperado: { filasEnSheet: 1, cola: 0 },
    esperadoExtraValores: { lecturaDevolvio: false, avisoToken: true },
    porque: 'El token mal configurado es la falla más probable: «Error al sincronizar» a secas no dice qué hacer.',
  },
  {
    nombre: 'Editar un movimiento ya subido → el cambio viaja con su uid y llega a la planilla',
    guion: [{ kind: 'ok' }],
    pasos: async (page) => {
      await page.waitForTimeout(800);
      return page.evaluate(async () => {
        const tx = TRANSACTIONS.find(t => t && t.desc === 'Niñera');
        const r = await updateTxFromSheet(tx, { desc: 'Niñera tarde', a: 9000 });
        const fila = window.__sheet[0] || {};
        return { editado: r, enPlanilla: fila.desc + ' $' + fila.a,
                 editadoPorUid: window.__otras.some(o => o.action === 'updateTransaction' && o.uid === window.__uidCargado) };
      });
    },
    esperado: { filasEnSheet: 1, cola: 0 },
    esperadoExtraValores: { editado: true, enPlanilla: 'Niñera tarde $9000', editadoPorUid: true },
    porque: 'Editar en el teléfono y que la planilla siga con el valor viejo es un error que nadie ve hasta el cierre del mes.',
  },
  {
    nombre: 'Borrar o editar algo que la planilla ya no tiene → lo dice, no queda en silencio',
    guion: [{ kind: 'ok' }],
    pasos: async (page) => {
      await page.waitForTimeout(800);
      return page.evaluate(async () => {
        const t = document.getElementById('toast');
        const tx = TRANSACTIONS.find(x => x && x.desc === 'Niñera');
        window.__sheet = [];                       // alguien la borró de la planilla
        t.innerText = '';
        await updateTxFromSheet(tx, { desc: 'Niñera 2' });
        const avisoEditar = /No se encontró/.test(t.innerText);
        t.innerText = '';
        await deleteTxFromSheet(tx);
        const avisoBorrar = /No se encontró/.test(t.innerText);
        return { avisoEditar, avisoBorrar };
      });
    },
    esperado: { cola: 0 },
    esperadoExtraValores: { avisoEditar: true, avisoBorrar: true },
    porque: 'Antes era silencio total: la fila seguía (o no estaba) en la planilla y la pantalla mostraba otra cosa sin explicación.',
  },
  {
    nombre: 'Los pedidos al servidor son los de siempre: URL, token, action, uid y Content-Type text/plain',
    // El servidor publicado no cambia con la app: si un pedido pierde el token
    // o cambia de forma, contesta Unauthorized y cada alta se reintenta hasta
    // caer en fallidos, en todos los teléfonos. Con application/json aparece el
    // preflight que Apps Script no responde. Ninguna suite lo miraba.
    guion: [{ kind: 'ok' }],
    pasos: async (page) => {
      await page.waitForTimeout(800);
      return page.evaluate(async () => {
        const uid = window.__uidCargado;
        // Un lote de dos (addTransactions), la lectura, editar, borrar y la config.
        const a = { _uid: _makeTxUid(), d: '2026-07-31', t: 'Egreso', c: 'HogarYVida',
                    s: 'Familia', a: 100, desc: 'Pan', p: '' };
        const b = { ...a, _uid: _makeTxUid(), desc: 'Leche' };
        OPTIMISTIC_TXS.push(a, b); saveOptimisticTxs(); TRANSACTIONS.push(a, b);
        enqueueSync([a, b]);
        await new Promise(r => setTimeout(r, 800));
        await processPendingQueue();
        await fetchSync();
        // fetchSync rearma TRANSACTIONS desde la planilla: se busca de nuevo por uid.
        const hoy = () => TRANSACTIONS.find(t => t && (t.u || t._uid) === uid);
        // Si no está (un alta sin uid, por ejemplo), el caso falla por sus valores, sin reventar la suite.
        if (hoy()) await updateTxFromSheet(hoy(), { desc: 'Niñera tarde' });
        if (hoy()) await deleteTxFromSheet(hoy());
        await saveConfigToSheet('schema', SCHEMA);

        const P = window.__pedidos;
        const unicos = (xs) => xs.filter((v, i) => xs.indexOf(v) === i);
        const llaves = (o) => Object.keys(o || {}).sort().join(',');
        const posts = P.filter(p => p.metodo === 'POST');
        const de = (accion, f) => posts.filter(p => p.body.action === accion && (!f || f(p.body)));
        const alta = de('addTransaction', x => x.type !== CONFIG_MARKER)[0] || {};
        const lote = de('addTransactions')[0] || {};
        const editar = de('updateTransaction')[0] || {};
        const borrar = de('deleteTransaction')[0] || {};
        const config = de('addTransaction', x => x.type === CONFIG_MARKER)[0] || {};
        return {
          lecturas: unicos(P.filter(p => p.metodo !== 'POST').map(p => p.url)).join(' | '),
          envios: unicos(posts.map(p => p.url + ' ' + p.ct + (p.modo ? ' ' + p.modo : ''))).join(' | '),
          tokens: unicos(posts.map(p => String(p.body.token))).join(','),
          acciones: unicos(posts.map(p => p.body.action)).sort().join(','),
          alta: llaves(alta.body),
          altaConSuUid: !!alta.body && alta.body.uid === uid,
          lote: llaves(lote.body) + ' · ' + ((lote.body && lote.body.txs) || []).map(llaves).join(' / '),
          loteConSusUid: !!lote.body && lote.body.txs.map(t => t.uid).join() === [a._uid, b._uid].join(),
          editar: llaves(editar.body) + ' · ' + JSON.stringify(editar.body && editar.body.changes),
          borrar: llaves(borrar.body),
          editarYBorrarPorUid: !!editar.body && !!borrar.body && editar.body.uid === uid
                               && borrar.body.uid === uid && !!editar.body.signature && !!borrar.body.signature,
          config: llaves(config.body) + ' · ' + (config.body ? config.body.category : ''),
        };
      });
    },
    esperado: { cola: 0 },
    esperadoExtraValores: {
      lecturas: 'https://fake.example/exec?action=getRawData&token=test',
      envios: 'https://fake.example/exec text/plain;charset=utf-8',
      tokens: 'test',
      acciones: 'addTransaction,addTransactions,deleteTransaction,updateTransaction',
      alta: 'action,amount,category,date,description,origen,paymentMethod,subcategory,token,type,uid',
      altaConSuUid: true,
      lote: 'action,token,txs · amount,category,date,description,origen,paymentMethod,subcategory,type,uid'
            + ' / amount,category,date,description,origen,paymentMethod,subcategory,type,uid',
      loteConSusUid: true,
      editar: 'action,changes,signature,token,uid · {"desc":"Niñera tarde"}',
      borrar: 'action,signature,token,uid',
      editarYBorrarPorUid: true,
      config: 'action,amount,category,date,description,subcategory,token,type,uid · schema',
    },
    porque: 'El servidor publicado no cambia con la app: un pedido sin token o con otra forma deja la cola reintentando en todos los teléfonos.',
  },
  {
    nombre: 'D11-A · Agotó los reintentos con el teléfono bloqueado → al volver a la app se sube solo, sin duplicar',
    // El primer envío LLEGÓ (se perdió la respuesta) y los otros 7 no salieron:
    // es el caso en que reencolar podría duplicar la fila.
    guion: [...OCHO_SIN_VOLVER, { kind: 'ok' }],
    pasos: async (page) => {
      await page.evaluate(AGOTAR_REINTENTOS);
      const antes = await page.evaluate(ESTADO);
      await page.evaluate(VOLVER_A_LA_APP);
      await page.waitForTimeout(1500);
      return { deadLetterAlBloquear: antes.deadLetter, filasAlBloquear: antes.filasEnSheet };
    },
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0, optimistas: 0, posts: 9, uidsDistintos: 1 },
    esperadoExtraValores: { deadLetterAlBloquear: 1, filasAlBloquear: 1 },
    porque: 'Antes quedaba en «no se pudo subir» hasta tocar 🔄. El reintento lleva el mismo uid y el servidor lo saltea: una sola fila.',
  },
  {
    nombre: 'D11-B · Un rechazo del servidor NO se reenvía solo al volver a la app',
    guion: [{ kind: 'fatal' }],
    pasos: async (page) => {
      await page.waitForTimeout(300);
      await page.evaluate(VOLVER_A_LA_APP);
      await page.waitForTimeout(800);
      return {};
    },
    esperado: { filasEnSheet: 0, deadLetter: 1, posts: 1 },
    porque: 'Un «Tipo inválido» no se arregla reintentando: reenviarlo en cada desbloqueo sería un error nuevo cada vez.',
  },
  {
    nombre: 'D11-C · Un fallido que se BORRÓ no vuelve a subirse al volver a la app',
    guion: [...OCHO_SIN_VOLVER, { kind: 'ok' }],
    pasos: async (page) => {
      await page.evaluate(AGOTAR_REINTENTOS);
      const borrado = await page.evaluate(async () => {
        const tx = TRANSACTIONS.find(t => t && t._failed);
        return tx ? await deleteTxFromSheet(tx) : 'no había fallido';
      });
      await page.waitForTimeout(300);
      await page.evaluate(VOLVER_A_LA_APP);
      await page.waitForTimeout(1500);
      await page.evaluate(() => fetchSync());
      const sigueEnPantalla = await page.evaluate(() => TRANSACTIONS.some(t => t && t.desc === 'Niñera'));
      return { borrado, sigueEnPantalla };
    },
    esperado: { filasEnSheet: 0, cola: 0, deadLetter: 0, optimistas: 0, posts: 8 },
    esperadoExtraValores: { borrado: true, sigueEnPantalla: false },
    porque: 'Si quedara en fallidos, el reintento automático subiría algo que la persona borró (y con el primer envío llegado, la fila borrada volvería).',
  },
  {
    nombre: 'D11-D · Si la app se volvió a abrir de cero, el fallido también se sube solo',
    // Android descarta las pestañas de fondo: al volver, la página se carga de
    // nuevo y no hay `visibilitychange`. Lo que quedó de la sesión anterior:
    alAbrir: () => {
      const tx = { _uid: 'tx_sesion_anterior', d: '2026-11-26', t: 'Egreso', c: 'HogarYVida',
                   s: 'Familia', a: 8000, desc: 'Niñera', p: '', _failed: true };
      localStorage.setItem('FINANZAS_OPTIMISTIC', JSON.stringify([tx]));
      localStorage.setItem('FINANZAS_FAILED', JSON.stringify([
        { id: 1, txs: [tx], attempts: 8, error: 'TypeError: Failed to fetch', at: '2026-11-26T17:13:00.000Z' }]));
    },
    guion: [{ kind: 'ok' }],
    esperado: { filasEnSheet: 1, cola: 0, deadLetter: 0, optimistas: 0, posts: 1 },
    porque: 'Volver a la app también es abrirla de nuevo. Y un fallido de antes de esta versión (sin nada nuevo guardado) también vuelve.',
  },
];

(async () => {
  const file = await servir(path.resolve(process.argv[2] || 'index.html'));
  const browser = await chromium.launch();
  const resultados = [];

  for (const caso of CASOS) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    // API_URL se lee de localStorage al cargar: setearla ANTES del goto
    await page.addInitScript(() => {
      localStorage.setItem('FINANZAS_API_URL', 'https://fake.example/exec');
      localStorage.setItem('FINANZAS_API_TOKEN', 'test');
    });
    if (caso.alAbrir) {
      // El estado y el servidor falso tienen que estar ANTES de que cargue.
      await page.addInitScript(caso.alAbrir);
      await page.addInitScript(PREPARAR, caso.guion);
    }
    await page.goto(file, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    if (caso.alAbrir) {
      await page.waitForTimeout(1500);
      const real = await page.evaluate(ESTADO);
      const fallas = Object.entries(caso.esperado)
        .filter(([k, v]) => real[k] !== v)
        .map(([k, v]) => `${k}: esperaba ${v}, hubo ${real[k]}`);
      resultados.push({ caso: caso.nombre, ok: fallas.length === 0, fallas, real, porque: caso.porque });
      await ctx.close();
      continue;
    }
    await page.evaluate(PREPARAR, caso.guion);
    await page.evaluate(() => { localStorage.removeItem('FINANZAS_FAILED');
                                localStorage.removeItem('FINANZAS_PENDING');
                                OPTIMISTIC_TXS.length = 0; saveOptimisticTxs(); });

    await page.evaluate(CARGAR_TX, { desc: 'Niñera', monto: 8000 });
    if (caso.dos) await page.evaluate(CARGAR_TX, { desc: 'Niñera', monto: 8000 });

    let extra = {};
    if (caso.pasos) {
      extra = await caso.pasos(page);
    } else {
      // Dejar que corran los retries con backoff
      await page.waitForTimeout(1200);
      await page.evaluate(() => processPendingQueue());
      await page.waitForTimeout(1500);
    }

    const estado = await page.evaluate(ESTADO);
    if (caso.esperadoExtra) extra = { ...extra, ...(await caso.esperadoExtra(page)) };
    const esperado = { ...caso.esperado, ...(caso.esperadoExtraValores || {}) };
    const real = { ...estado, ...extra };
    const fallas = Object.entries(esperado)
      .filter(([k, v]) => real[k] !== v)
      .map(([k, v]) => `${k}: esperaba ${v}, hubo ${real[k]}`);
    resultados.push({ caso: caso.nombre, ok: fallas.length === 0, fallas, real, porque: caso.porque });
    await ctx.close();
  }
  await browser.close();

  let fallaron = 0;
  for (const r of resultados) {
    console.log(`${r.ok ? '✅' : '❌'} ${r.caso}`);
    console.log(`   ${r.porque}`);
    if (!r.ok) { fallaron++; r.fallas.forEach(f => console.log(`   ⚠️  ${f}`)); console.log('   estado:', JSON.stringify(r.real)); }
  }
  console.log(`\n${resultados.length - fallaron}/${resultados.length} pasaron`);
  process.exit(fallaron ? 1 : 0);
})();
