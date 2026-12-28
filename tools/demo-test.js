/**
 * Tests de la demo y de la desconexión.
 *
 * Sin la dirección de la planilla guardada, la app arranca en demo. El
 * 26/12/2026 un teléfono que ya se usaba quedó así: quien lo usa vio gastos
 * inventados y el nombre de un negocio ajeno, y creyó que se habían mezclado
 * los datos de dos casas. Además, lo que se carga en la demo quedaba en el
 * teléfono y, al reconectar, se veía como cargado sin subir nunca.
 *
 * Cubre: el aviso al abrir (primera vez, desconectado, desconectado a
 * propósito), la confirmación antes de desconectar, qué pasa con lo cargado en
 * la demo al reconectar, y que la demo no nombre al negocio real.
 *
 * Uso: node tools/demo-test.js index.html
 *
 * Contra el código anterior (07731e8) pasan 2 de 14: los dos controles.
 */
const { chromium, servir } = require('./_playwright');
const path = require('path');

const API = 'https://script.google.com/macros/s/PLANILLA/exec';
const ESQUEMA = { Egreso: { Comida: ['Super'] }, Ingreso: { Sueldo: [] } };

// Servidor falso: la planilla vive fuera de la página, así sobrevive a recargas.
async function abrir(browser, file, { guardado = {}, planilla = [], ancho = 375, alto = 667 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: ancho, height: alto } });
  const srv = { filas: planilla, altas: 0 };
  await ctx.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fulfill({ json: srv.filas });
    const b = JSON.parse(req.postData());
    const txs = b.txs || [b];
    srv.altas += txs.length;
    txs.forEach(t => { if (!srv.filas.some(f => f.u === t.uid)) srv.filas.push({ d: t.date, t: t.type,
      c: t.category, s: t.subcategory, a: t.amount, desc: t.description, p: '', u: t.uid }); });
    return route.fulfill({ json: { ok: true, written: txs.length, writtenUids: txs.map(t => t.uid), skipped: [] } });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  await page.addInitScript((g) => {
    window.__persist = 0;
    try { navigator.storage.persist = async () => { window.__persist++; return true; }; } catch (e) {}
    if (localStorage.getItem('__sembrado')) return;
    localStorage.setItem('__sembrado', '1');
    Object.entries(g).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)));
  }, guardado);
  await page.goto(file, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  return { ctx, page, srv };
}

const CONECTADO = { FINANZAS_API_URL: API, FINANZAS_API_TOKEN: 'tok' };
const dialogo = (page) => page.evaluate(() => {
  const m = document.getElementById('uiDialogModal');
  return m.classList.contains('open')
    ? document.getElementById('uiDialogTitle').textContent + '\n' + document.getElementById('uiDialogMessage').textContent : '';
});
const tocar = async (page, texto) => {
  await page.locator('#uiDialogActions button', { hasText: texto }).click();
  await page.waitForTimeout(400);
};
// Carga un gasto por la pantalla, como una persona.
const cargar = async (page) => {
  for (const d of '4321') await page.locator('.num-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  await page.locator('.big-btn', { hasText: /EGRESO|GASTO|SALIDA/i }).first().click();
  await page.waitForTimeout(300);
  await page.locator('#catList .list-row').first().click();
  await page.waitForTimeout(200);
  if (!await page.evaluate(() => document.getElementById('confirmView').classList.contains('active')))
    await page.locator('#catList .list-row').first().click();
  await page.waitForTimeout(300);
  await page.locator('#saveBtn').click();
  await page.waitForTimeout(300);
};
const conectarPorQR = async (page, file) => {
  await page.goto(file + '?api=' + encodeURIComponent(API) + '&token=tok', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
};
const estado = (page) => page.evaluate(() => ({
  optimistas: OPTIMISTIC_TXS.length, cola: _loadQueue().length,
  visibles: TRANSACTIONS.filter(t => Number(t.a) === 4321).length, url: localStorage.getItem('FINANZAS_API_URL') }));
// Si el código viejo no pregunta nada, sigue de largo y falla por el resultado.
const pasarAviso = async (page) => { if (await dialogo(page)) await tocar(page, /Ver la demo/); };

const cargadoEnDemoYReconectado = async (browser, file) => {
  const x = await abrir(browser, file);
  await pasarAviso(x.page);
  await cargar(x.page);
  await conectarPorQR(x.page, file);
  return x;
};

// Todo el texto y los rótulos de la demo, vista por vista.
const NOMBRES = async (page) => page.evaluate(async () => {
  const hallados = new Set();
  const re = /mar\s?de\s?pan|\bmdp\b/i;
  const mirar = (donde) => {
    document.querySelectorAll('body *').forEach(e => {
      if (/^(SCRIPT|STYLE)$/.test(e.tagName)) return;
      [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data)
        .concat(['aria-label', 'title', 'placeholder'].map(a => e.getAttribute(a) || ''))
        .filter(t => re.test(t)).forEach(t => hallados.add(donde + ': ' + t.trim().slice(0, 70)));
    });
  };
  mirar('inicio');
  for (const f of ['openHistory', 'openTrends', 'openMarDePan', 'openHogar', 'openConfig']) {
    await window[f](); await new Promise(r => setTimeout(r, 150)); mirar(f);
  }
  // Los avisos rotan en pantalla: se miran todos, no solo el que tocó.
  for (const v of ['home', 'history', 'hogar', 'mdp'])
    (_computeInsightsInner(v) || []).filter(i => re.test(i.text)).forEach(i => hallados.add('aviso ' + v + ': ' + i.text));
  return [...hallados];
});

const CASOS = [
  ['Primera vez: la demo se anuncia, y una vez vista no insiste', async (b, f) => {
    const { page } = await abrir(b, f);
    const d1 = await dialogo(page); if (d1) await tocar(page, 'Ver la demo');
    await page.reload(); await page.waitForTimeout(500);
    return [[/inventados/.test(d1), 'tiene que decir que los datos son inventados'],
            [/desconect/.test(d1), 'tiene que nombrar al que ya la usaba'],
            [!await dialogo(page), 'en la misma visita no se repite']];
  }],
  ['Teléfono que venía de la v7.9 y perdió la dirección: dice que se perdió, en cada carga', async (b, f) => {
    const { page } = await abrir(b, f, { guardado: { ['FINANZAS_CFG::' + API]: { schema: ESQUEMA, aliases: {} } } });
    const d1 = await dialogo(page); if (d1) await tocar(page, 'Ver la demo igual');
    await page.reload(); await page.waitForTimeout(500);
    return [[/Se perdió la conexión/.test(d1), 'primera carga'],
            [/Se perdió la conexión/.test(await dialogo(page)), 'segunda carga']];
  }],
  ['«Conectar» explica el QR y deja pegar la URL', async (b, f) => {
    const { page } = await abrir(b, f);
    if (!await dialogo(page)) return [[false, 'no hubo aviso']];
    await tocar(page, 'Conectar mi planilla');
    const d = await dialogo(page);
    await tocar(page, 'Pegar la URL');
    return [[/Configurar otro dispositivo/.test(d), 'tiene que decir cómo sacar el QR'],
            [/URL de tu Google Apps Script/.test(await dialogo(page)), 'tiene que abrir el campo de la URL']];
  }],
  ['El aviso entra entero en una pantalla de 320 × 568 y sus botones se leen', async (b, f) => {
    const { page } = await abrir(b, f, { ancho: 320, alto: 568,
      guardado: { ['FINANZAS_CFG::' + API]: { schema: ESQUEMA, aliases: {} } } });
    if (!await dialogo(page)) return [[false, 'no hubo aviso']];
    const r = await page.evaluate(() => {
      const s = document.querySelector('#uiDialogModal .modal-sheet'), x = s.getBoundingClientRect();
      return { dentro: x.left >= 0 && x.right <= innerWidth && x.top >= 0 && x.bottom <= innerHeight,
        corta: s.scrollWidth > s.clientWidth + 1,
        botones: [...document.querySelectorAll('#uiDialogActions button')].every(e => {
          const y = e.getBoundingClientRect(); return y.height >= 44 && y.bottom <= x.bottom && e.scrollWidth <= e.clientWidth + 1; }),
        contraste: Math.min(...[...document.querySelectorAll('#uiDialogActions button')].map(e => {
          const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(v => v / 255)
            .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const st = getComputedStyle(e), a = lum(st.color), f = lum(st.backgroundColor);
          return (Math.max(a, f) + 0.05) / (Math.min(a, f) + 0.05); })) };
    });
    return [[r.dentro && !r.corta, 'la hoja se sale'], [r.botones, 'los botones no entran o son chicos'],
            [r.contraste >= 4.5, 'un botón no se lee: contraste ' + r.contraste.toFixed(2)]];
  }],
  ['⚙️ con el campo vacío pregunta antes de desconectar; cancelar no toca nada', async (b, f) => {
    const { page } = await abrir(b, f, { guardado: CONECTADO });
    await page.evaluate(() => { configureApi(); }); await page.waitForTimeout(300);
    await page.fill('#uiDialogInput0', ''); await tocar(page, 'OK');
    const d = await dialogo(page);
    if (/Desconectar/i.test(d)) await tocar(page, 'Cancelar');
    return [[/¿Desconectar la planilla\?/.test(d), 'tiene que preguntar'],
            [(await estado(page)).url === API, 'la dirección tiene que seguir guardada']];
  }],
  ['Desconectar a propósito: queda en demo sin decir que «se perdió»', async (b, f) => {
    const { page } = await abrir(b, f, { guardado: CONECTADO });
    await page.evaluate(() => { configureApi(); }); await page.waitForTimeout(300);
    await page.fill('#uiDialogInput0', ''); await tocar(page, 'OK');
    if (/¿Desconectar/.test(await dialogo(page))) await tocar(page, 'Desconectar');
    await page.waitForTimeout(800);   // se recarga sola (hasta la v7.10 pedía un OK más)
    if (/Listo/.test(await dialogo(page))) { await tocar(page, 'OK'); await page.waitForTimeout(800); }
    const d = await dialogo(page);
    return [[!(await estado(page)).url, 'tiene que desconectar'], [/Esto es una demo/.test(d), 'aviso común, no el de pérdida: ' + d]];
  }],
  ['Cargar un gasto en la demo avisa que no se guardó', async (b, f) => {
    const { page } = await abrir(b, f);
    await pasarAviso(page); await cargar(page);
    const t = await page.evaluate(() => document.getElementById('toast').innerText);
    return [[/no se guardó en ninguna planilla/.test(t), 'decía: ' + t]];
  }],
  ['Cargado en la demo → reconectar → «Subirlo»: llega una sola vez', async (b, f) => {
    const { page, srv } = await cargadoEnDemoYReconectado(b, f);
    const d = await dialogo(page);
    if (d) { await tocar(page, 'Subirlo'); await page.waitForTimeout(700); }
    await page.reload(); await page.waitForTimeout(800);
    const e = await estado(page);
    return [[/nunca subió/.test(d) && /4[.,]321/.test(d), 'tiene que mostrar cuál es'],
            [srv.filas.length === 1 && srv.altas === 1, `en la planilla: ${srv.filas.length}, envíos: ${srv.altas}`],
            [e.optimistas === 0 && e.cola === 0 && e.visibles === 1, JSON.stringify(e)],
            [!await dialogo(page), 'no vuelve a preguntar']];
  }],
  ['Cargado en la demo → reconectar → «borrarlo»: no sube y no queda de fantasma', async (b, f) => {
    const { page, srv } = await cargadoEnDemoYReconectado(b, f);
    if (await dialogo(page)) await tocar(page, 'borrarlo');
    const e = await estado(page);
    return [[srv.altas === 0, 'no tiene que subir'], [e.optimistas === 0 && e.visibles === 0, JSON.stringify(e)]];
  }],
  ['Cargado en la demo → «Ahora no»: no se pierde y vuelve a preguntar al abrir', async (b, f) => {
    const { page, srv } = await cargadoEnDemoYReconectado(b, f);
    if (await dialogo(page)) await tocar(page, 'Ahora no');
    await page.reload(); await page.waitForTimeout(900);
    return [[srv.altas === 0, 'no tiene que subir solo'], [/nunca subió/.test(await dialogo(page)), 'tiene que preguntar de nuevo']];
  }],
  ['Control: un gasto normal, conectado, sube y no pregunta nada', async (b, f) => {
    const { page, srv } = await abrir(b, f, { guardado: { ...CONECTADO, ['FINANZAS_CFG::' + API]: { schema: ESQUEMA, aliases: {} } } });
    const d0 = await dialogo(page);
    await cargar(page); await page.waitForTimeout(500);
    await page.evaluate(() => fetchSync()); await page.waitForTimeout(300);
    return [[!d0 && !await dialogo(page), 'no tiene que aparecer ningún diálogo'], [srv.filas.length === 1, 'filas: ' + srv.filas.length]];
  }],
  ['Conectada, pide que el navegador no borre los datos; en la demo no', async (b, f) => {
    const a = await abrir(b, f, { guardado: CONECTADO }), d = await abrir(b, f);
    return [[await a.page.evaluate(() => window.__persist) === 1, 'conectada tiene que pedirlo'],
            [await d.page.evaluate(() => window.__persist) === 0, 'la demo no']];
  }],
  ['Ni la demo ni un hogar sin negocio nombran a Mar de Pan', async (b, f) => {
    const { page } = await abrir(b, f); await pasarAviso(page);
    const enDemo = await NOMBRES(page);
    const h = await abrir(b, f, { guardado: CONECTADO });
    await h.page.evaluate(() => openConfig()); await h.page.waitForTimeout(200);
    const enHogar = await h.page.evaluate(() => document.getElementById('configView').innerText);
    return [[!enDemo.length, 'en la demo → ' + enDemo.join(' | ')],
            [!/mar\s?de\s?pan/i.test(enHogar), 'en ⚙️ de un hogar sin negocio']];
  }],
  ['Control: con el negocio activo sí se lo nombra (el chequeo de arriba puede fallar)', async (b, f) => {
    const { page } = await abrir(b, f, { guardado: { ...CONECTADO, ['FINANZAS_CFG::' + API]:
      { schema: { Egreso: { 'Mar de Pan': ['Insumos'] }, Ingreso: { 'Mar de Pan': [] } }, aliases: { MarDePan: 'Mar de Pan' } } } });
    const n = await NOMBRES(page);
    return [[n.some(x => /^openConfig.*Mar/.test(x)) && n.some(x => /^openMarDePan/.test(x)), 'hallados: ' + n.join(' | ')]];
  }],
];

(async () => {
  const file = await servir(path.resolve(process.argv[2] || 'index.html'));
  const browser = await chromium.launch();
  const res = new Array(CASOS.length);
  let i = 0;
  // De a cuatro: cada caso tiene su propio contexto y no comparten nada.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < CASOS.length) {
      const n = i++;
      try { res[n] = (await CASOS[n][1](browser, file)).filter(([ok]) => !ok).map(([, m]) => m); }
      catch (e) { res[n] = ['se cortó: ' + String(e.message).split('\n')[0]]; }
    }
  }));
  await browser.close();
  CASOS.forEach(([nombre], n) => {
    console.log(`${res[n].length ? '❌' : '✅'} ${nombre}`);
    res[n].forEach(m => console.log('   ⚠️  ' + m));
  });
  const ok = res.filter(r => !r.length).length;
  console.log(`\n${ok}/${CASOS.length} pasaron`);
  process.exit(ok === CASOS.length ? 0 : 1);
})();
