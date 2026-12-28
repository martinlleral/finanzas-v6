/**
 * Lo que la app dice tiene que ser cierto, y lo que se carga tiene que llegar.
 *
 * Nace de la revisión del 27/12/2026 contra la v7.10: con buena señal todo
 * andaba, y las fallas aparecían cuando algo salía mal (sin señal, un archivo
 * que no carga, dos cosas a la vez). Cada caso reproduce una.
 *
 * Los que dicen «Control» tendrían que pasar en las dos versiones. Contra
 * 7eb4836 (v7.10) pasan 6 de 37: tres de los cinco controles, el de los
 * «atrás» muertos y el de conectar y desconectar a mano. El control que falla ahí, el de borrar, destapó otra falla:
 * el cartel de confirmación se abría detrás de la ficha y no se podía tocar. El
 * del ⚠️ falla porque esa versión no avisaba nada.
 *
 * Los diez últimos salieron de una revisión independiente del primer arreglo:
 * uno era nuevo y grave (al cambiar de planilla la app no se recargaba) y no se
 * veía porque el test servía la página al instante. Por eso ahora tarda 150 ms y
 * corre también en WebKit.
 *
 * Uso: node tools/confianza-test.js index.html [--webkit] [texto del caso]
 */
const pw = require('./_playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ARCHIVO = path.resolve(process.argv[2] || 'index.html');
const API = 'https://script.google.com/macros/s/PROPIA/exec', OTRA = 'https://script.google.com/macros/s/OTRA/exec';
const LENTO = +process.env.LENTO || 1;   // ver _playwright.js
const espera = ms => new Promise(r => setTimeout(r, ms * Math.min(LENTO, 2)));
// Espera un hecho en vez de un tiempo; si no pasa, lo dice la comprobación que sigue.
const hasta = async (cosa, ms = 3000) => { for (const fin = Date.now() + ms * LENTO; !cosa() && Date.now() < fin;) await espera(50); };
// Una app colgada es una falla, no una espera infinita.
const conTope = p => Promise.race([p, espera(25000 * Math.max(1, LENTO / 2)).then(() => { throw new Error(`no terminó en ${25 * LENTO} s`); })]);
const FILA = { d: '2026-12-20', t: 'Egreso', c: 'Salud', s: 'Farmacia', a: 5000, desc: 'prueba', p: '', u: 'tx_a' };
const PENDIENTE = { _uid: 'tx_v', d: '2026-12-20', t: 'Egreso', c: 'Salud', s: 'Farmacia', a: 100, desc: 'de la propia', p: '' };

// La app se sirve por http: el botón atrás y las recargas se portan como en el sitio.
const srv = http.createServer((q, r) => {
  const f = path.join(path.dirname(ARCHIVO), decodeURIComponent(q.url.split('?')[0]));
  const esPagina = q.url.split('?')[0] === '/';
  fs.readFile(esPagina ? ARCHIVO : f, (e, d) => {
    if (e) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', esPagina ? 'text/html' : /\.js$/.test(f) ? 'text/javascript' : 'application/octet-stream');
    // La página no llega al instante, como en la vida real: con 0 ms una
    // recarga cancelada por el historial no se notaba.
    setTimeout(() => r.end(d), esPagina ? 150 : 0);
  });
});

(async () => {
  await new Promise(r => srv.listen(0, r));
  const BASE = 'http://localhost:' + srv.address().port + '/';
  // Con --webkit corre en el motor de iPhone, que recarga y navega con otros tiempos.
  const browser = await pw[process.argv.includes('--webkit') ? 'webkit' : 'chromium'].launch();

  // Cada caso tiene su planilla, que vive fuera de la página y sobrevive a recargas.
  async function abrir({ filas = [], ls = {}, api = true, ruta = '', bloquear = null, ancho = 375, desdeAfuera = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: 740 }, locale: 'es-AR',
      timezoneId: 'America/Argentina/Buenos_Aires', hasTouch: true,
      serviceWorkers: 'block' });   // lo prueba pwa-test.js; en WebKit, con uno activo, Playwright no intercepta
    const s = { filas: { [API]: filas.map(f => ({ ...f })), [OTRA]: [] }, posts: [], lecturaMs: 0, envioMs: 0,
      sinEnvio: false, sinLectura: false };
    await ctx.route('https://script.google.com/**', async route => {
      const q = route.request(), url = q.url().split('?')[0], hoja = s.filas[url];
      if (q.method() !== 'POST') {
        const foto = JSON.stringify(hoja);
        const falla = s.sinLectura;
        if (s.lecturaMs) await espera(s.lecturaMs);
        return (falla ? route.abort() : route.fulfill({ contentType: 'application/json', body: foto })).catch(() => {});
      }
      const b = JSON.parse(q.postData());
      s.posts.push({ url, ...b });
      const falla = s.sinEnvio;
      if (s.envioMs) await espera(s.envioMs);
      if (falla) return route.abort().catch(() => {});
      let res;
      if (b.action === 'deleteTransaction') {
        const n = hoja.length; s.filas[url] = hoja.filter(f => f.u !== b.uid); res = { ok: true, deleted: n - s.filas[url].length };
      } else if (b.action === 'updateTransaction') {
        const f = hoja.find(x => x.u === b.uid); if (f) Object.assign(f, b.changes); res = { ok: true, updated: f ? 1 : 0 };
      } else {
        const txs = b.txs || [b], nuevas = txs.filter(t => !hoja.some(f => f.u === t.uid));
        nuevas.forEach(t => hoja.push({ d: t.date, t: t.type, c: t.category, s: t.subcategory, a: t.amount, desc: t.description, p: '', u: t.uid }));
        res = { ok: true, written: nuevas.length, writtenUids: nuevas.map(t => t.uid), skipped: txs.filter(t => !nuevas.includes(t)).map(t => t.uid) };
      }
      return route.fulfill({ json: res }).catch(() => {});
    });
    if (bloquear) await ctx.route(bloquear, r => r.abort());
    await ctx.addInitScript(([g, api]) => {
      if (localStorage.__sembrado) return;
      localStorage.__sembrado = 1; sessionStorage.FINANZAS_DEMO_VISTA = '1';
      if (api) { localStorage.FINANZAS_API_URL = api; localStorage.FINANZAS_API_TOKEN = 'tok-propio'; }
      Object.entries(g).forEach(([k, v]) => { localStorage[k] = typeof v === 'string' ? v : JSON.stringify(v); });
    }, [ls, api ? API : null]);
    const page = await ctx.newPage(); page.setDefaultTimeout(3000);
    page.errores = []; page.on('pageerror', e => page.errores.push(e.message));
    if (desdeAfuera) await page.goto('about:blank');
    await page.goto(BASE + ruta); await espera(500);
    // La primera lectura tiene que haber terminado: si llega después, pisa lo que el caso prepara.
    if (api) await page.waitForFunction(() => localStorage.FINANZAS_LEIDA_A, null, { timeout: 1000 * LENTO }).catch(() => {});
    return { ctx, page, s };
  }
  const toast = p => p.evaluate(() => document.getElementById('toast').innerText);
  const vista = p => p.evaluate(() => { const v = document.querySelector('.app-view.active'); return v ? v.id : 'ninguna'; }).catch(() => 'fuera');
  const dialogo = p => p.evaluate(() => document.getElementById('uiDialogModal').classList.contains('open')
    ? document.getElementById('uiDialogTitle').textContent + '\n' + document.getElementById('uiDialogMessage').textContent : '');
  const tocar = async (p, t) => { await p.locator('#uiDialogActions button', { hasText: t }).first().click(); await espera(350); };
  // Atrás, y hasta que la app acomodó el historial (o se salió de ella).
  const atras = async p => {
    await p.goBack({ waitUntil: 'commit', timeout: 1500 * LENTO }).catch(() => {}); await espera(300);
    await p.waitForFunction(() => typeof _profundidad !== 'function' || (!_ajuste && !_viajando && _profundidad() === ((history.state && history.state.prof) || 0)),
      null, { timeout: 1500 * LENTO }).catch(() => {});
  };
  // Como una persona: monto, Egreso, categoría, subcategoría.
  const hastaConfirmar = async p => {
    for (const n of '1250') await p.click(`.num-key:text-is("${n}")`);
    await p.click('.btn-egreso'); await espera(150);
    await p.click('#catList .list-row:has-text("Salud")'); await espera(100);
    await p.click('#catList .list-row:has-text("Farmacia")'); await espera(450);
  };
  const ficha = async p => { await p.evaluate(() => openHistory()); await espera(200); await p.evaluate(() => openTxActions(TRANSACTIONS[0])); await espera(200); };
  const montos = p => p.evaluate(() => TRANSACTIONS.map(t => t.a).join());
  const guardado = async (p, s) => ({ posts: s.posts.length, planilla: s.filas[API].length, cola: await p.evaluate(() => _loadQueue().length) });

  const CASOS = [
    ['Un gasto sube aunque fallen el papel picado y los gráficos', async () => {
      const { page, s } = await abrir({ bloquear: /confetti|chart/i });
      await hastaConfirmar(page); await page.click('#saveBtn'); await espera(700);
      const g = await guardado(page, s);
      await page.evaluate(() => openHistory()); await espera(200);
      return [[g.planilla === 1, 'tiene que llegar a la planilla: ' + JSON.stringify(g)], [!page.errores.length, 'errores: ' + page.errores]];
    }],
    ['Control: con todo cargado, un gasto sube', async () => {
      const { page, s } = await abrir();
      await hastaConfirmar(page); await page.click('#saveBtn'); await espera(700);
      const g = await guardado(page, s);
      return [[g.planilla === 1 && g.cola === 0, JSON.stringify(g)], [await vista(page) === 'homeView', 'vuelve al inicio']];
    }],
    ['Sin lugar en el teléfono para el caché, el gasto igual entra en la cola y sube', async () => {
      const { page, s } = await abrir();
      await page.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
        if (k === 'FINANZAS_CACHE') throw new DOMException('lleno', 'QuotaExceededError'); return o.call(this, k, v); }; });
      await hastaConfirmar(page); await page.click('#saveBtn'); await espera(700);
      const g = await guardado(page, s);
      return [[g.planilla === 1, JSON.stringify(g)]];
    }],
    ['Editar sin señal dice que no se guardó, y la ficha queda con lo escrito', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await ficha(page); s.sinEnvio = true;
      await page.click('#txActionsBody button:has-text("Editar")'); await page.fill('#txEditAmount', '7777');
      await page.click('#txActionsBody button:has-text("Guardar")'); await espera(300);
      const t = await toast(page), m = await montos(page), escrito = await page.inputValue('#txEditAmount').catch(() => 'cerrada');
      s.sinEnvio = false; await page.click('#txActionsBody button:has-text("Guardar")').catch(() => {}); await espera(400);
      return [[/No se guardó/.test(t), 'decía: ' + t], [m === '5000', 'la pantalla mostraba ' + m], [escrito === '7777', 'la ficha: ' + escrito],
              [s.filas[API][0].a === 7777, 'al reintentar llega']];
    }],
    ['Control: editar con señal cambia la pantalla y la planilla', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await ficha(page); await page.click('#txActionsBody button:has-text("Editar")'); await page.fill('#txEditAmount', '7777');
      await page.click('#txActionsBody button:has-text("Guardar")'); await espera(400);
      return [[/Actualizada/.test(await toast(page)), 'aviso'], [await montos(page) === '7777', 'pantalla'], [s.filas[API][0].a === 7777, 'planilla']];
    }],
    ['Borrar sin señal dice que no se borró, y el movimiento sigue a la vista', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await ficha(page); s.sinEnvio = true;
      await page.click('#txActionsBody button:has-text("Eliminar")'); await espera(200); await tocar(page, 'Eliminar');
      return [[/No se borró/.test(await toast(page)), 'decía: ' + await toast(page)], [await montos(page) === '5000', 'tiene que seguir']];
    }],
    ['Control: borrar con señal lo saca de la planilla', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await ficha(page); await page.click('#txActionsBody button:has-text("Eliminar")'); await espera(200); await tocar(page, 'Eliminar');
      return [[/Eliminada/.test(await toast(page)), 'aviso'], [s.filas[API].length === 0, 'planilla'], [await montos(page) === '', 'pantalla']];
    }],
    ['Borrar un «no se pudo subir» sin señal no lo pierde', async () => {
      const tx = { ...PENDIENTE, _failed: true };
      const { page } = await abrir({ ls: { FINANZAS_FAILED: [{ id: 1, txs: [tx], attempts: 1, error: 'x' }], FINANZAS_OPTIMISTIC: [tx] } });
      await page.route('https://script.google.com/**', r => r.abort());
      const r = await page.evaluate(async () => ({ ok: await deleteTxFromSheet(TRANSACTIONS.find(t => t._uid === 'tx_v')), n: _deadLetterCount(), o: OPTIMISTIC_TXS.length }));
      return [[r.ok === false && r.n === 1 && r.o === 1, JSON.stringify(r)]];
    }],
    ['Editar un «no se pudo subir»: lo que después sube es lo editado', async () => {
      const tx = { ...PENDIENTE, _failed: true };
      const { page, s } = await abrir({ ls: { FINANZAS_FAILED: [{ id: 1, txs: [tx], attempts: 1, error: 'x' }], FINANZAS_OPTIMISTIC: [tx] } });
      await page.evaluate(async () => { await updateTxFromSheet(TRANSACTIONS.find(t => t._uid === 'tx_v'), { a: 250 }); reintentarFallidas(); });
      await espera(600);
      return [[s.filas[API].length === 1 && s.filas[API][0].a === 250, JSON.stringify(s.filas[API])]];
    }],
    ['Una lectura lenta no esconde el gasto que se cargó mientras tanto', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await hastaConfirmar(page); s.lecturaMs = 900; s.envioMs = 300;
      await page.click('#saveBtn'); await page.evaluate(() => { openHistory(); }); await espera(1300);
      const m = await montos(page);
      return [[s.filas[API].length === 2, 'planilla'], [m.split(',').length === 2, 'en pantalla: ' + m]];
    }],
    ['Una lectura lenta no deshace una edición', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      s.lecturaMs = 700; s.envioMs = 200;
      await page.evaluate(() => { fetchSync(); }); await espera(100);
      await page.evaluate(() => updateTxFromSheet(TRANSACTIONS[0], { a: 7777 })); await espera(700);
      return [[await montos(page) === '7777', 'en pantalla: ' + await montos(page)]];
    }],
    ['Un link de otra planilla pregunta, y «Seguir con la mía» no cambia nada', async () => {
      const { page, s } = await abrir({ filas: [FILA], ruta: '?api=' + encodeURIComponent(OTRA) + '&token=tok-otra' });
      const d = await dialogo(page); if (d) await tocar(page, 'Seguir con la mía');
      const e = await page.evaluate(() => ({ url: localStorage.FINANZAS_API_URL, tok: localStorage.FINANZAS_API_TOKEN, n: TRANSACTIONS.length }));
      return [[/otra planilla/.test(d), 'no preguntó'], [e.url === API && e.tok === 'tok-propio' && e.n === 1, JSON.stringify(e)], [!s.posts.some(p => p.url === OTRA), 'nada va a la otra']];
    }],
    ['Al cambiar de planilla, lo pendiente no va a la otra y sube al volver', async () => {
      const x = await abrir({ ls: { FINANZAS_PENDING: [{ id: 1, txs: [PENDIENTE], attempts: 0 }], FINANZAS_OPTIMISTIC: [PENDIENTE], FINANZAS_API_URL: API } });
      const { page, s } = x; s.sinEnvio = true; s.filas[API] = [];
      await page.evaluate(q => localStorage.setItem('FINANZAS_PENDING', q), JSON.stringify([{ id: 1, txs: [PENDIENTE], attempts: 0 }]));
      await page.goto(BASE + '?api=' + encodeURIComponent(OTRA) + '&token=tok-otra'); await espera(500);
      if (await dialogo(page)) { await tocar(page, 'Cambiar de planilla'); if (await dialogo(page)) await tocar(page, 'guardarlos aparte'); }
      await espera(600); s.sinEnvio = false; await page.evaluate(() => processPendingQueue()); await espera(400);
      const enOtra = s.posts.filter(p => p.url === OTRA).length, url = await page.evaluate(() => API_URL);
      await page.evaluate(() => openConfig()); const panel = await page.evaluate(() => document.getElementById('cfgSyncEstado').innerText);
      await page.goto(BASE + '?api=' + encodeURIComponent(API) + '&token=tok-propio'); await espera(500);
      if (await dialogo(page)) await tocar(page, 'Cambiar de planilla');
      await hasta(() => s.filas[API].some(f => f.u === 'tx_v'));
      return [[url === OTRA, 'tenía que cambiar'], [enOtra === 0, enOtra + ' envíos a la otra'], [/1 sin subir de otra planilla/.test(panel), 'el panel: ' + panel],
              [s.filas[API].some(f => f.u === 'tx_v'), 'al volver tiene que subir'],
              [!s.posts.some(p => (p.url === OTRA) !== (p.token === 'tok-otra')), 'cada planilla con su token']];
    }],
    ['Si es la misma planilla con otra dirección, lo pendiente viaja', async () => {
      const { page, s } = await abrir(); s.sinEnvio = true;
      await page.evaluate(q => localStorage.setItem('FINANZAS_PENDING', q), JSON.stringify([{ id: 1, txs: [PENDIENTE], attempts: 0 }]));
      await page.goto(BASE + '?api=' + encodeURIComponent(OTRA) + '&token=tok-otra'); await espera(500);
      if (await dialogo(page)) { await tocar(page, 'Cambiar de planilla'); await tocar(page, 'llevarlos'); }
      s.sinEnvio = false;   // recién ahora: antes, un reintento lo sube a la propia, y está bien
      await hasta(() => s.filas[OTRA].some(f => f.u === 'tx_v'), 8000);
      return [[s.filas[OTRA].some(f => f.u === 'tx_v'), 'tiene que subir a la dirección nueva']];
    }],
    ['Control: un dispositivo sin planilla se conecta con el link, sin preguntas', async () => {
      const { page } = await abrir({ api: false, ruta: '?api=' + encodeURIComponent(API) + '&token=t' });
      return [[await page.evaluate(() => API_URL) === API, 'conectado'], [!await dialogo(page), 'sin diálogo']];
    }],
    ['Salir de ⚙️ con una categoría sin guardar pregunta; «Guardar» la guarda', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; renderConfig(); });
      await page.click('#configView .back-btn'); await espera(400);
      const d = await dialogo(page); if (d) await tocar(page, 'Guardar'); await espera(500);
      return [[/sin guardar/.test(d), 'no preguntó'], [s.posts.filter(p => p.type === '__CONFIG__').length === 2, 'tiene que subir'],
              [await vista(page) === 'homeView', 'y salir: ' + await vista(page)], [await page.evaluate(() => 'Nueva' in SCHEMA.Egreso), 'queda']];
    }],
    ['«Descartar» vuelve a como estaba, y sin cambios no pregunta', async () => {
      const { page } = await abrir({ filas: [FILA] });
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; });
      await page.click('#configView .back-btn'); await espera(400); if (await dialogo(page)) await tocar(page, 'Descartar');
      const queda = await page.evaluate(() => 'Nueva' in SCHEMA.Egreso);
      await page.evaluate(() => openConfig()); await espera(100); await page.click('#configView .back-btn'); await espera(400);
      return [[!queda, 'tenía que descartarse'], [!await dialogo(page) && await vista(page) === 'homeView', 'sin cambios sale directo']];
    }],
    ['Guardar categorías sin señal dice que no se guardaron y no las pierde al sincronizar', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      s.sinEnvio = true;
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; saveConfig(); }); await espera(500);
      const d = await dialogo(page); if (d) await tocar(page, 'OK');
      s.sinEnvio = false; s.filas[API].push({ d: '2026-12-01', t: '__CONFIG__', c: 'schema', s: '', a: 0, p: '', u: 'cfg',
        desc: Buffer.from(JSON.stringify({ Egreso: { Salud: ['Farmacia'] }, Ingreso: {} })).toString('base64') });
      await page.evaluate(() => fetchSync());
      const sigue = await page.evaluate(() => 'Nueva' in SCHEMA.Egreso);
      await page.evaluate(() => saveConfig()); await espera(500);
      return [[/No se guardó/.test(d), 'decía: ' + d], [sigue, 'una lectura no puede pisar lo que se está editando'],
              [s.posts.filter(p => p.type === '__CONFIG__').length >= 3, 'el segundo intento sube']];
    }],
    ['Dos carteles juntos: el primero vuelve entero y contesta', async () => {
      const { page } = await abrir();
      const r = await page.evaluate(async () => {
        let v = 'nada'; uiPrompt('PRIMERO', { defaultValue: 'x' }).then(x => { v = x; });
        document.getElementById('uiDialogInput0').value = 'escrito'; uiAlert('SEGUNDO');
        await new Promise(r => setTimeout(r, 100)); document.querySelector('#uiDialogActions button').click();
        await new Promise(r => setTimeout(r, 400)); const texto = document.getElementById('uiDialogMessage').textContent;
        document.querySelector('#uiDialogActions .btn-primary').click(); await new Promise(r => setTimeout(r, 100));
        return { texto, v };
      });
      return [[r.texto === 'PRIMERO' && r.v === 'escrito', JSON.stringify(r)]];
    }],
    ['Atrás en «Confirmar» vuelve al inicio, y otra vez atrás sale', async () => {
      const { page } = await abrir({ desdeAfuera: true });
      await hastaConfirmar(page); await atras(page); const v1 = await vista(page);
      await atras(page);
      return [[v1 === 'homeView', 'quedó en ' + v1], [page.url() === 'about:blank', 'no salió: ' + page.url()]];
    }],
    ['Atrás cierra de a una capa: cartel, ficha, vista', async () => {
      const { page } = await abrir({ filas: [FILA], desdeAfuera: true });
      await ficha(page); await page.click('#txActionsBody button:has-text("Eliminar")'); await espera(250);
      const e = () => page.evaluate(() => [...document.querySelectorAll('.modal-overlay.open')].map(m => m.id).join('+') + '@' + document.querySelector('.app-view.active').id);
      const v = [await e()]; for (let i = 0; i < 3; i++) { await atras(page); v.push(await e().catch(() => 'fuera')); }
      return [[v.join(' → ') === 'uiDialogModal+txActionsModal@historyView → txActionsModal@historyView → @historyView → @homeView'
        || v.join(' → ') === 'txActionsModal+uiDialogModal@historyView → txActionsModal@historyView → @historyView → @homeView', v.join(' → ')]];
    }],
    ['Cerrar con los botones no deja «atrás» muertos', async () => {
      const { page } = await abrir({ filas: [FILA], desdeAfuera: true });
      await ficha(page); await page.click('#txActionsModal .back-btn'); await espera(250);
      await page.click('#historyView .back-btn'); await espera(250);
      await hastaConfirmar(page); await page.click('#saveBtn'); await espera(500);
      const v = await vista(page); await atras(page);
      return [[v === 'homeView', v], [page.url() === 'about:blank', 'un solo atrás tiene que salir']];
    }],
    ['Atrás en ⚙️ con cambios sin guardar pregunta, y «Seguir editando» no sale', async () => {
      const { page } = await abrir({ filas: [FILA], desdeAfuera: true });
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; }); await espera(200);
      await atras(page); const d = await dialogo(page); if (d) await tocar(page, 'Seguir editando');
      const v = await vista(page); await atras(page);
      return [[/sin guardar/.test(d), 'no preguntó'], [v === 'configView', 'quedó en ' + v], [/sin guardar/.test(await dialogo(page)), 'la segunda vez también pregunta']];
    }],
    ['Si no se puede leer la planilla lo dice, con la fecha del dato, y se va al leer', async () => {
      const { page, s } = await abrir({ filas: [FILA], ancho: 320 });
      const antes = await page.evaluate(() => Number(localStorage.FINANZAS_LEIDA_A));
      const sinAviso = await page.evaluate(() => { openHistory(); const e = document.getElementById('estadoLectura'); return !e || e.offsetParent === null; });
      // Abrir el historial también lee: que termine, o borra el aviso con razón.
      await page.waitForFunction(t => Number(localStorage.FINANZAS_LEIDA_A) > t, antes, { timeout: 1500 * LENTO }).catch(() => {});
      s.sinLectura = true; await page.evaluate(() => fetchSync()); await espera(200);
      const r = await page.evaluate(() => { const e = document.getElementById('estadoLectura'), v = document.getElementById('historyView');
        return { t: e && e.offsetParent ? e.innerText : '', ancho: v.scrollWidth <= v.clientWidth, inicio: document.getElementById('syncBtn').getAttribute('aria-label') }; });
      s.sinLectura = false; if (r.t) await page.click('#estadoLectura'); await espera(500);
      return [[sinAviso, 'con la planilla leída no se muestra'], [/No se pudo leer.*hoy a las \d\d:\d\d/.test(r.t), 'decía: ' + r.t], [r.ancho, 'entra en 320 px'],
              [/No se pudo leer/.test(r.inicio), 'en el inicio lo dice el botón: ' + r.inicio],
              [await page.evaluate(() => { const e = document.getElementById('estadoLectura'); return !!e && e.hidden; }), 'al leer se va']];
    }],
    // Visto en un Android con VPN (28/12/2026): Chrome nunca se entera de que no hubo
    // señal y no dispara `online`. El gasto subía por el reintento y el ⚠️ quedaba.
    ['Cuando vuelve la señal sin que el navegador avise, el gasto sube y el ⚠️ se va', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      s.sinLectura = s.sinEnvio = true; await page.evaluate(() => fetchSync());
      const boton = () => page.evaluate(() => document.getElementById('syncBtn').getAttribute('aria-label'));
      const sinSenal = await boton();
      await hastaConfirmar(page); await page.click('#saveBtn'); await hasta(() => s.posts.length > 0);
      s.filas[API].push({ ...FILA, u: 'tx_b', a: 900 });   // lo cargó otra persona mientras tanto
      s.sinLectura = s.sinEnvio = false;
      await page.waitForFunction(() => !_loadQueue().length && !_lecturaFallo, null, { timeout: 6000 * LENTO }).catch(() => {});
      return [[/No se pudo leer/.test(sinSenal), 'sin señal el botón decía: ' + sinSenal], [s.filas[API].length === 3, 'filas: ' + s.filas[API].length],
              [/^Sincronizar/.test(await boton()), 'con señal el botón dice: ' + await boton()], [await montos(page) === '5000,900,1250' || await montos(page) === '5000,1250,900', 'en pantalla: ' + await montos(page)]];
    }],
    ['Control: si el gasto sube y la planilla sigue sin leerse, el ⚠️ queda', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      s.sinLectura = true; await page.evaluate(() => fetchSync());
      await hastaConfirmar(page); await page.click('#saveBtn'); await hasta(() => s.filas[API].length === 2);
      await espera(600);
      const b = await page.evaluate(() => document.getElementById('syncBtn').getAttribute('aria-label'));
      return [[s.filas[API].length === 2, 'no subió'], [/No se pudo leer/.test(b), 'el botón dice: ' + b]];
    }],
    ['Conectar pegando la URL y el token deja el dispositivo conectado; desconectar, en la demo', async () => {
      const { page } = await abrir({ api: false });
      await page.evaluate(() => { configureApi(); }); await espera(250);
      await page.fill('#uiDialogInput0', API); await tocar(page, 'OK');
      await page.fill('#uiDialogInput0', 'tok-propio'); await tocar(page, 'OK'); await espera(600);
      if (/Listo/.test(await dialogo(page))) { await tocar(page, 'OK'); await espera(600); }
      const a = await page.evaluate(() => API_URL);
      await page.evaluate(() => { configureApi(); }); await espera(250);
      await page.fill('#uiDialogInput0', ''); await tocar(page, 'OK'); await tocar(page, 'Desconectar'); await espera(600);
      if (/Listo/.test(await dialogo(page))) { await tocar(page, 'OK'); await espera(600); }
      return [[a === API, 'conectado a: ' + a], [await page.evaluate(() => IS_DEMO && !localStorage.FINANZAS_API_URL), 'desconectado']];
    }],
    ['Si otra pestaña cambia de planilla, esta no manda nada a la anterior', async () => {
      const { ctx, page, s } = await abrir({ filas: [FILA] });
      const otra = await ctx.newPage(); await otra.goto(BASE); await espera(400);
      await otra.evaluate(([u, t]) => { _cambiarPlanilla(u, t); }, [OTRA, 'tok-otra']); s.sinEnvio = true;
      await otra.reload(); await espera(300);
      await otra.evaluate(tx => { OPTIMISTIC_TXS.push(tx); saveOptimisticTxs(); enqueueSync([tx]); }, { ...PENDIENTE, _uid: 'tx_deB' }); await espera(200);
      s.posts.length = 0; s.sinEnvio = false;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))).catch(() => {}); await espera(900);
      return [[!s.posts.some(p => p.url === API), 'mandó a la anterior: ' + JSON.stringify(s.posts.map(p => p.uid))],
              [await page.evaluate(() => API_URL) === OTRA, 'esta pestaña también tiene que pasar a la nueva']];
    }],
    ['Un envío en vuelo al cambiar de planilla no termina en la otra', async () => {
      const { page, s } = await abrir(); s.sinEnvio = true;
      await page.evaluate(q => localStorage.setItem('FINANZAS_PENDING', q), JSON.stringify([{ id: 1, txs: [PENDIENTE], attempts: 7 }]));
      s.envioMs = 300; await page.evaluate(() => { processPendingQueue(); }); await espera(80);
      const r = await page.evaluate(async ([u, t]) => { _cambiarPlanilla(u, t); await new Promise(r => setTimeout(r, 500)); return { p: _loadQueue().length, f: _deadLetterCount(), ap: Object.keys(localStorage).filter(k => k.startsWith('FINANZAS_APARTE::')).length }; }, [OTRA, 'x']).catch(() => null)   // la app se recarga sola: es lo esperable
        || await espera(800) || await page.evaluate(() => ({ p: _loadQueue().length, f: _deadLetterCount(), ap: Object.keys(localStorage).filter(k => k.startsWith('FINANZAS_APARTE::')).length }));
      return [[r.p === 0 && r.f === 0 && r.ap === 1, JSON.stringify(r)]];
    }],
    ['Borrar o editar algo que volvió a la cola no dice «listo»: pide esperar', async () => {
      const tx = { ...PENDIENTE };
      const { page, s } = await abrir({ filas: [] }); s.sinEnvio = true; s.sinLectura = true;
      const r = await page.evaluate(async tx => { TRANSACTIONS.push({ ...tx, _failed: true }); OPTIMISTIC_TXS.push(tx); saveOptimisticTxs(); _saveQueue([{ id: 1, txs: [tx], attempts: 0 }]);
        const t = TRANSACTIONS.find(x => x._uid === 'tx_v'); return [await deleteTxFromSheet(t), await updateTxFromSheet(t, { a: 250 }), document.getElementById('toast').innerText]; }, tx);
      return [[r[0] === false && r[1] === false && /Esperá/.test(r[2]), JSON.stringify(r)]];
    }],
    ['Un fallido que en realidad había llegado, si se borra, no vuelve', async () => {
      const { page, s } = await abrir({ filas: [{ ...FILA, u: 'tx_v', a: 100 }] });
      await page.evaluate(tx => localStorage.setItem('FINANZAS_FAILED', JSON.stringify([{ id: 1, txs: [tx], attempts: 8, error: 'x' }])), PENDIENTE);
      await page.evaluate(async () => { await fetchSync(); await deleteTxFromSheet(TRANSACTIONS.find(t => t.u === 'tx_v')); });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await espera(600);
      return [[s.filas[API].length === 0, JSON.stringify(s.filas[API])]];
    }],
    ['Dos filas iguales sin uid: un borrado que no contestó no se lleva las dos al reintentar', async () => {
      const f = { ...FILA, u: '' }; const { page, s } = await abrir({ filas: [f, f] });
      await page.route('https://script.google.com/**', async (r) => {   // borra una, por firma, y la respuesta se pierde
        if (r.request().method() !== 'POST') return r.fallback();
        s.filas[API].splice(0, 1); return r.fulfill({ body: '<html>error</html>', contentType: 'text/html' }); });
      await ficha(page); await page.click('#txActionsBody button:has-text("Eliminar")'); await espera(200); await tocar(page, 'Eliminar');
      const t = await toast(page), abierta = await page.evaluate(() => document.getElementById('txActionsModal').classList.contains('open'));
      return [[/No sabemos si se borró/.test(t), 'decía: ' + t], [!abierta, 'la ficha tiene que cerrarse'], [s.filas[API].length === 1, 'quedó ' + s.filas[API].length]];
    }],
    ['En una planilla nueva, una lectura no da por guardado lo que se edita en ⚙️', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await page.evaluate(async () => { openConfig(); SCHEMA.Egreso['Nueva'] = []; await fetchSync(); });
      const enCache = await page.evaluate(() => /Nueva/.test(localStorage.getItem('FINANZAS_CFG::' + API_URL) || ''));
      await page.click('#configView .back-btn'); await espera(300);
      return [[/sin guardar/.test(await dialogo(page)), 'no preguntó'], [!enCache, 'quedó en el caché sin guardarse']];
    }],
    ['Sin nada de lugar: con señal sube igual; sin señal dice que no se guardó y no se pierde lo escrito', async () => {
      const { page, s } = await abrir();
      await page.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) {
        if (/PENDING|OPTIMISTIC|CACHE/.test(k)) throw new DOMException('lleno', 'QuotaExceededError'); return o.call(this, k, v); }; });
      s.sinEnvio = true; await hastaConfirmar(page); await page.fill('#descInput', 'pan'); await page.click('#saveBtn'); await espera(500);
      const d = await dialogo(page); if (d) await tocar(page, 'OK');
      const v = await vista(page), escrito = await page.inputValue('#descInput');
      s.sinEnvio = false; await espera(600); await page.click('#saveBtn').catch(() => {}); await espera(500);
      return [[/No se guardó/.test(d), 'decía: ' + d], [v === 'confirmView' && escrito === 'pan', v], [s.filas[API].length === 1, 'filas ' + s.filas[API].length], [await vista(page) === 'homeView', 'al final: ' + await vista(page)]];
    }],
    ['Si suben las categorías y no los alias, lo dice así', async () => {
      const { page } = await abrir({ filas: [FILA] });
      await page.route('https://script.google.com/**', r => r.request().method() === 'POST' && JSON.parse(r.request().postData()).category === 'aliases' ? r.abort() : r.fallback());
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; saveConfig(); }); await espera(500);
      return [[/categorías se guardaron/.test(await dialogo(page)), 'decía: ' + await dialogo(page)]];
    }],
    ['Atrás dos veces mientras ⚙️ guarda no deja carteles sueltos', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      await page.evaluate(() => { openConfig(); SCHEMA.Egreso['Nueva'] = []; }); await espera(150);
      await page.click('#configView .back-btn'); await espera(250); s.envioMs = 400; await tocar(page, 'Guardar');
      await atras(page); await espera(1000);
      return [[await vista(page) === 'homeView' && !await dialogo(page), await vista(page) + ' ' + await dialogo(page)], [!page.errores.length, page.errores.join()]];
    }],
    ['Al volver a la app después de un rato, vuelve a leer la planilla', async () => {
      const { page, s } = await abrir({ filas: [FILA] });
      s.filas[API].push({ ...FILA, u: 'tx_b', a: 900 });   // lo cargó otra persona
      await page.evaluate(() => { localStorage.setItem('FINANZAS_LEIDA_A', String(Date.now() - 3600e3)); document.dispatchEvent(new Event('visibilitychange')); });
      await espera(400);
      return [[await montos(page) === '5000,900', 'en pantalla: ' + await montos(page)]];
    }],
  ];

  const filtro = process.argv.slice(3).find(a => !a.startsWith('--'));
  const lista = CASOS.filter(([n]) => !filtro || n.includes(filtro));
  const res = new Array(lista.length);
  let i = 0;
  // De a 6 a la vez: los casos son independientes.
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < lista.length) {
      const k = i++;
      try { res[k] = (await pw.siSeCierra(lista[k][0], () => conTope(lista[k][1]()))).filter(([ok]) => !ok).map(([, m]) => m); }
      catch (e) { res[k] = ['se cortó: ' + e.message.split('\n')[0]]; }
    }
  }));
  await browser.close(); srv.close();
  lista.forEach(([n], k) => { console.log((res[k].length ? '❌ ' : '✅ ') + n); res[k].forEach(f => console.log('   ⚠️  ' + f)); });
  const ok = res.filter(r => !r.length).length;
  console.log(`\n${ok}/${lista.length} pasaron`);
  process.exit(ok === lista.length ? 0 : 1);
})();
