/**
 * La app como aplicación: abre sin señal, se actualiza sola y no depende de
 * servidores ajenos.
 *
 * Sirve el sitio por http, lo apaga, lo vuelve lento o publica otra versión, y
 * mira qué ve la persona. Contra la v7.11 (sin service worker) pasan 3 de 17:
 * los dos controles y la redirección.
 *
 * Uso: node tools/pwa-test.js index.html
 */
const pw = require('./_playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ARCHIVO = path.resolve(process.argv[2] || 'index.html'), RAIZ = path.dirname(ARCHIVO);
const API = 'https://script.google.com/macros/s/PROPIA/exec';
const espera = ms => new Promise(r => setTimeout(r, ms));
// Una app colgada es una falla, no una espera infinita.
// Las máquinas de GitHub dibujan más lento (WebKit, sin placa de video): se espera más, se exige lo mismo.
const LENTO = +process.env.LENTO || 1;
const conTope = p => Promise.race([p, espera(25000 * LENTO).then(() => { throw new Error(`no terminó en ${25 * LENTO} s`); })]);
const TIPOS = { '.js': 'text/javascript', '.html': 'text/html', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };

(async () => {
  const browser = await pw.chromium.launch();

  // Cada caso, su propio sitio: apagarlo no molesta a los demás.
  async function sitio({ ua, sinSW } = {}) {
    const s = { version: null, demoraMs: 0, apagado: false, pedidos: [], filas: [], ajenos: new Set() };
    const srv = http.createServer(async (q, r) => {
      const ruta = decodeURIComponent(q.url.split('?')[0]).replace(/^\/app\//, '');
      if (s.apagado) return q.socket.destroy();
      if (s.redirige && ruta === '') { r.statusCode = 301; r.setHeader('location', '/app/index.html'); return r.end(); }
      s.pedidos.push(q.url);
      if (s.demoraMs) await espera(s.demoraMs);
      const f = ruta === '' ? ARCHIVO : path.join(RAIZ, ruta);
      fs.readFile(f, (e, d) => {
        if (e) { r.statusCode = 404; return r.end(); }
        r.setHeader('content-type', TIPOS[path.extname(f)] || 'text/plain');
        if (s.sinCopias && ruta === 'sw.js') d = Buffer.from(d + `;self.addEventListener('activate', () => { caches.open = () => Promise.reject(new Error('sin lugar')); });`);
        r.setHeader('cache-control', 'max-age=600');   // como GitHub Pages
        if (f === ARCHIVO && s.version) d = Buffer.from(d.toString().replace(/APP_VERSION = '[^']+'/, `APP_VERSION = '${s.version}'`));
        // La señal se corta a mitad de la página: sin avisar, o cerrando la conexión.
        if (f === ARCHIVO && s.corte) { r.write(d.subarray(0, 100000)); if (s.corte === 'cierra') setTimeout(() => q.socket.destroy(), 300); return; }
        r.end(d);
      });
    });
    await new Promise(r => srv.listen(0, r));
    const url = `http://localhost:${srv.address().port}/app/`;
    const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, ...(ua ? { userAgent: ua } : {}) });
    ctx.on('request', q => { const h = new URL(q.url()).host; if (!h.startsWith('localhost') && h !== 'script.google.com') s.ajenos.add(h); });
    await ctx.route(/^https:/, async route => {
      const q = route.request();
      if (new URL(q.url()).host !== 'script.google.com' || s.apagado) return route.abort().catch(() => {});
      if (q.method() !== 'POST') return route.fulfill({ json: s.filas });
      const b = JSON.parse(q.postData());
      s.filas.push({ d: b.date, t: b.type, c: b.category, s: b.subcategory, a: b.amount, desc: b.description, p: '', u: b.uid });
      return route.fulfill({ json: { ok: true, written: 1, writtenUids: [b.uid], skipped: [] } });
    });
    await ctx.addInitScript(([api, sinSW]) => {
      if (sinSW) delete Navigator.prototype.serviceWorker;
      if (!localStorage.FINANZAS_API_URL) { localStorage.FINANZAS_API_URL = api; localStorage.FINANZAS_API_TOKEN = 'tok'; }
    }, [API, !!sinSW]);
    const page = await ctx.newPage(); page.setDefaultTimeout(4000);
    page.errores = []; page.on('pageerror', e => page.errores.push(e.message));
    const abrir = async (q = '') => { try { await page.goto(url + q, { timeout: 12000 }); return true; } catch (e) { return false; } };
    const lista = () => page.evaluate(async t => {   // instalado y con la copia guardada
      if (!('serviceWorker' in navigator)) return false;
      return Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(r => setTimeout(() => r(false), t))]);
    }, 2500 * LENTO);
    return { s, ctx, page, url, abrir, lista, cerrar: async () => { await ctx.close(); srv.closeAllConnections(); srv.close(); } };
  }
  const version = p => p.evaluate(() => APP_VERSION).catch(() => 'no abrió');
  const cargar = async p => {
    for (const n of '1250') await p.click(`.num-key:text-is("${n}")`);
    await p.click('.btn-egreso'); await espera(200);
    await p.click('#catList .list-row >> nth=0'); await espera(200);
    if (!await p.evaluate(() => document.getElementById('confirmView').classList.contains('active'))) await p.click('#catList .list-row >> nth=0');
    await espera(450); await p.click('#saveBtn'); await espera(400);
  };

  const CASOS = [
    ['Control: con señal abre y carga un gasto', async x => {
      await x.abrir(); await espera(300); await cargar(x.page); await espera(300);
      return [[x.s.filas.length === 1, 'filas: ' + x.s.filas.length], [!x.page.errores.length, x.page.errores.join()]];
    }],
    ['Sin señal, abre de cero, carga un gasto y lo sube al volver la señal', async x => {
      await x.abrir(); await x.lista(); await espera(300);
      x.s.apagado = true; await x.page.close(); x.page = await x.ctx.newPage(); x.page.setDefaultTimeout(4000);
      const abrio = await x.page.goto(x.url).then(() => true, () => false);
      if (!abrio) return [[false, 'no abrió']];
      await espera(300);
      const letra = await x.page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('300 40px Outfit', '0') && typeof Chart === 'function' && !!Chart.version; });
      await cargar(x.page);
      const cola = await x.page.evaluate(() => _loadQueue().length);
      x.s.apagado = false; await x.page.evaluate(() => window.dispatchEvent(new Event('online'))); await espera(800);
      return [[letra, 'letra y gráficos'], [cola === 1, 'cola: ' + cola], [x.s.filas.length === 1, 'al volver, filas: ' + x.s.filas.length]];
    }],
    ['Una versión nueva se ve la próxima vez que se abre', async x => {
      await x.abrir(); await x.lista(); await espera(300);
      x.s.version = 'v99'; await x.abrir();
      const v = await version(x.page), sw = await x.lista();
      return [[v === 'v99' && sw, `versión ${v}, con service worker: ${sw}`]];
    }],
    ['Con la red muy lenta abre la copia guardada, y la nueva queda para la próxima', async x => {
      await x.abrir(); await x.lista(); await espera(300);
      x.s.version = 'v99'; x.s.demoraMs = 4500;
      const t = Date.now(); await x.abrir(); const ms = Date.now() - t, v1 = await version(x.page);
      await espera(3500); x.s.apagado = true; await x.abrir();
      return [[ms < 3800, `tardó ${ms} ms`], [v1 !== 'v99', 'primero la guardada'], [await version(x.page) === 'v99', 'después la nueva: ' + await version(x.page)]];
    }],
    ['Si quedó abierta desde ayer, al volver toma la versión nueva; con un monto a medio cargar, no', async x => {
      await x.abrir(); await x.lista(); await x.abrir(); x.s.version = 'v99';
      const volver = () => x.page.evaluate(() => { _abiertaDesde = Date.now() - 24 * 3600e3; document.dispatchEvent(new Event('visibilitychange')); });
      await x.page.click('.num-key:text-is("7")'); await volver(); await espera(500); const v1 = await version(x.page);
      await x.page.evaluate(() => pressNum('back')); await volver(); await espera(900);
      return [[v1 !== 'v99', 'con un monto escrito no se recarga'], [await version(x.page) === 'v99', await version(x.page)]];
    }],
    ['Mientras se renueva sola, no deja teclear algo que se va a borrar', async x => {
      await x.abrir(); await x.lista(); await x.abrir(); x.s.demoraMs = 1500;
      const tapa = volver => x.page.evaluate(volver => {
        if (volver) { _abiertaDesde = Date.now() - 24 * 3600e3; document.dispatchEvent(new Event('visibilitychange')); }
        const b = [...document.querySelectorAll('.num-key')].find(e => e.innerText.trim() === '7').getBoundingClientRect();
        return !!document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).closest('#loader'); }, volver);
      await espera(300); const antes = await tapa(), durante = await tapa(true);
      await espera(4500); const despues = await tapa();
      return [[!antes, 'antes no'], [durante, 'el teclado tiene que quedar tapado'], [!despues, 'al terminar vuelve']];
    }],
    ['Si el sitio pasa a redirigir, la app instalada sigue abriendo', async x => {
      await x.abrir(); await x.lista(); await x.abrir(); x.s.redirige = true; x.s.version = 'v99';
      await x.abrir(); return [[await version(x.page) === 'v99', await version(x.page)]];
    }],
    ['Si fallan las copias del teléfono, abre igual con señal', async x => {
      x.s.sinCopias = true; await x.abrir(); await x.lista(); await espera(300); await x.abrir();
      const c = await x.page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
      return [[c, 'el service worker tiene que estar activo'], [/^v/.test(await version(x.page)), await version(x.page)]];
    }],
    ['El token de un link de configuración no queda en la copia guardada', async x => {
      await x.abrir(); await x.lista();
      await x.abrir('?api=' + encodeURIComponent(API) + '&token=SECRETO123'); await espera(500);
      const r = await x.page.evaluate(async () => { const u = []; for (const k of await caches.keys()) for (const q of await (await caches.open(k)).keys()) u.push(q.url); return u; });
      return [[r.some(u => u.endsWith('/app/')), 'tiene que haber copia: ' + r.length], [!r.some(u => /SECRETO|token|api=/.test(u)), r.join(' ')],
              [await x.page.evaluate(() => localStorage.FINANZAS_API_TOKEN) === 'SECRETO123', 'el link igual configura']];
    }],
    ['No borra lo que guardaron otros sitios del mismo origen, y sí sus copias viejas', async x => {
      await x.page.route('**/app/vacia', r => r.fulfill({ contentType: 'text/html', body: 'x' }));
      await x.page.goto(x.url + 'vacia');
      await x.page.evaluate(async () => { await caches.open('otro-proyecto'); await caches.open('finanzas-v6-0'); });
      await x.abrir(); await x.lista(); await espera(400);
      const k = await x.page.evaluate(() => caches.keys());
      return [[k.includes('otro-proyecto'), k.join()], [!k.includes('finanzas-v6-0') && k.length === 2, k.join()]];
    }],
    ['Se puede instalar: manifiesto e íconos completos, y en iPhone no se ofrece', async x => {
      // En iPhone el ícono conserva el link con el que se agregó; con manifiesto
      // arrancaría sin él y el ícono nuevo abriría en demo.
      await x.abrir();
      const m = await x.page.evaluate(async () => { const l = document.querySelector('link[rel=manifest]'); if (!l) return null;
        const j = await (await fetch(l.href)).json(); const ok = [];
        for (const i of j.icons) { const im = new Image(); im.src = new URL(i.src, l.href); await im.decode().catch(() => {}); ok.push(im.naturalWidth + 'x' + im.naturalHeight === i.sizes); }
        return { d: j.display, n: j.short_name, ok }; });
      const y = await sitio({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
      await y.abrir(); const enIphone = await y.page.evaluate(() => !!document.querySelector('link[rel=manifest]')); await y.cerrar();
      const z = await sitio({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' });
      await z.ctx.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }));
      await z.abrir(); const enIpad = await z.page.evaluate(() => !!document.querySelector('link[rel=manifest]')); await z.cerrar();
      return [[m && m.d === 'standalone' && m.ok.length === 3 && m.ok.every(Boolean), JSON.stringify(m)], [!enIphone, 'en iPhone no va'], [!enIpad, 'en iPad tampoco']];
    }],
    ['No le pide nada a servidores ajenos, tampoco al guardar un gasto', async x => {
      await x.abrir(); await espera(300); await cargar(x.page); await x.page.evaluate(() => { openHistory(); shareConfig(); }); await espera(400);
      return [[x.s.ajenos.size === 0, [...x.s.ajenos].join()], [await x.page.evaluate(() => !!document.querySelector('#qrContainer svg')), 'el QR se dibuja']];
    }],
    ['Control: en un navegador sin service worker la app anda igual', async x => {
      await x.cerrar(); const y = await sitio({ sinSW: true });
      await y.abrir(); await espera(300); await cargar(y.page); await espera(300);
      const r = [[y.s.filas.length === 1, 'filas'], [!y.page.errores.length, y.page.errores.join()]]; await y.cerrar(); return r;
    }],
  ];

  // Con el service worker activo, los envíos a la planilla tienen que salir igual,
  // también en el motor de iPhone. Contra un servidor local de verdad, de otro
  // origen y con la redirección que hace Apps Script: Playwright no intercepta
  // los pedidos de una página con service worker en WebKit.
  for (const motor of ['chromium', 'webkit']) CASOS.push([`Con el service worker activo, el gasto llega a otro origen (${motor})`, async x => {
    const filas = [];
    const planilla = http.createServer((q, r) => {
      r.setHeader('access-control-allow-origin', '*');
      if (q.url.startsWith('/eco')) return r.end(decodeURIComponent(q.url.split('?r=')[1]));
      if (q.method !== 'POST') return r.end(JSON.stringify(filas));
      let c = ''; q.on('data', d => { c += d; }).on('end', () => {
        const b = JSON.parse(c); filas.push({ d: b.date, t: b.type, c: b.category, s: b.subcategory, a: b.amount, desc: '', p: '', u: b.uid });
        r.statusCode = 302; r.setHeader('location', '/eco?r=' + encodeURIComponent(JSON.stringify({ ok: true, written: 1, writtenUids: [b.uid], skipped: [] }))); r.end();
      });
    });
    await new Promise(r => planilla.listen(0, r));
    const b = await pw[motor].launch();
    try {
      const c = await b.newContext(), p = await c.newPage(); p.setDefaultTimeout(4000);
      await p.addInitScript(u => { localStorage.FINANZAS_API_URL = u; localStorage.FINANZAS_API_TOKEN = 't'; }, `http://localhost:${planilla.address().port}/exec`);
      await p.goto(x.url); await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await espera(400); await p.goto(x.url); await espera(300);
      const activo = await p.evaluate(() => !!navigator.serviceWorker.controller);
      await cargar(p); await espera(900);
      const cola = await p.evaluate(() => _loadQueue().length);
      x.s.apagado = true; await p.close(); const q = await c.newPage(); const abre = await q.goto(x.url).then(() => q.evaluate(() => APP_VERSION)).catch(e => 'no abrió: ' + e.message.split('\n')[0]);
      return [[activo, 'el service worker tiene que estar activo'], [filas.length === 1 && cola === 0, `filas ${filas.length}, cola ${cola}`], [/^v/.test(abre), 'sin señal: ' + abre]];
    } finally { await b.close(); planilla.close(); }
  }]);

  // Media página es una app con botones muertos: tiene que salir la copia, y la
  // copia no puede quedar pisada por la mitad que llegó.
  for (const motor of ['chromium', 'webkit']) CASOS.push([`Si la señal se corta a mitad de la descarga, abre la copia entera (${motor})`, async x => {
    const b = await pw[motor].launch(), malas = [];
    try {
      for (const corte of ['se cuelga', 'cierra']) {
        x.s.corte = null; const c = await b.newContext(), p = await c.newPage(); p.setDefaultTimeout(4000);
        const anda = async () => { for (const fin = Date.now() + 3000 * LENTO; Date.now() < fin; await espera(100))
          if (await Promise.race([p.evaluate(() => typeof pressNum === 'function').catch(() => false), espera(1500).then(() => false)])) return true;
          return false; };
        await p.goto(x.url); await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await espera(500); await p.goto(x.url);
        x.s.corte = corte; await p.goto(x.url, { waitUntil: 'commit' }).catch(() => {}); await espera(3500);
        if (!await anda()) malas.push([false, corte + ': con el corte no abrió la copia']);
        x.s.corte = null; x.s.apagado = true; await p.goto(x.url, { waitUntil: 'commit' }).catch(() => {}); await espera(800);
        if (!await anda()) malas.push([false, corte + ': la copia quedó pisada']);
        x.s.apagado = false; await c.close();
      }
      return malas;
    } finally { await b.close(); }
  }]);

  const res = new Array(CASOS.length); let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < CASOS.length) {
      const k = i++;
      const intento = async () => { const x = await sitio(); try { return await conTope(CASOS[k][1](x)); } finally { await x.cerrar().catch(() => {}); } };
      try { res[k] = (await pw.siSeCierra(CASOS[k][0], intento)).filter(([ok]) => !ok).map(([, m]) => m); }
      catch (e) { res[k] = ['se cortó: ' + e.message.split('\n')[0]]; }
    }
  }));
  await browser.close();
  CASOS.forEach(([n], k) => { console.log((res[k].length ? '❌ ' : '✅ ') + n); res[k].forEach(f => console.log('   ⚠️  ' + f)); });
  const ok = res.filter(r => !r.length).length;
  console.log(`\n${ok}/${CASOS.length} pasaron`);
  process.exit(ok === CASOS.length ? 0 : 1);
})();
