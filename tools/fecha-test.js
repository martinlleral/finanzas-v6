/**
 * Test de la fecha de los movimientos: en hora del teléfono, no en UTC.
 *
 * La fecha por defecto de un gasto salía de `new Date().toISOString()`, que da
 * la fecha en UTC. Argentina está 3 horas atrás: de 21 a 24 h, todo gasto se
 * guardaba con la fecha de MAÑANA, y el 31 a la noche caía en el mes
 * siguiente. Se midió dos veces en un Android real (27 y 28/11/2026, a las 22).
 * Lo mismo pasaba con el mes que exporta «Exportar mes», con el nombre de los
 * archivos exportados y con el día que invalida el caché de los avisos.
 *
 * Dos mitades:
 *  1. En la app, con el reloj y la zona horaria fijos: la fecha que propone la
 *     confirmación, la que se guarda si el campo queda vacío, el mes que
 *     exporta «Exportar mes» y el día del caché de los avisos. Se corre dos
 *     veces: al mediodía del 31/12 (el control: pasa en las dos versiones,
 *     así que si falla a la noche es por la hora y no por otra cosa) y a las
 *     22:30 del 31/12, cuando en UTC ya es 1/1/2027.
 *  2. En el código: ninguna fecha de calendario se arma con
 *     `toISOString().slice(…)`. Cubre los lugares que la mitad 1 no recorre
 *     (el nombre del CSV de pendientes, la sonda del 🩺). `toISOString()`
 *     entero sigue valiendo para los instantes (cuándo falló un envío, el
 *     orden de las filas de config): no son una fecha de calendario.
 *
 * Uso: node tools/fecha-test.js index.html
 *
 * Contra el código anterior (694640f) pasa 1 de 3: el control del mediodía.
 */
const { chromium } = require('/opt/homebrew/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const TZ = 'America/Argentina/Buenos_Aires';
const MOMENTOS = [
  { nombre: 'Mediodía del 31/12 (control)', hora: '2026-12-31T12:00:00-03:00',
    dia: '2026-12-31',
    porque: 'En UTC también es el 31: tiene que pasar en las dos versiones.' },
  { nombre: '22:30 del 31/12, cuando en UTC ya es 1/1/2027', hora: '2026-12-31T22:30:00-03:00',
    dia: '2026-12-31',
    porque: 'Un gasto de fin de año no puede caer en enero, ni el mes exportado ser el que viene.' },
];

async function probarMomento(browser, file, m) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 },
                                         isMobile: true, hasTouch: true, timezoneId: TZ,
                                         acceptDownloads: true });
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', e => errores.push('pageerror: ' + e.message));
  // El reloj queda fijo en ese instante; los timers siguen andando.
  await page.clock.setFixedTime(new Date(m.hora));
  await page.addInitScript(() => sessionStorage.setItem('FINANZAS_DEMO_VISTA', '1'));  // el aviso de la demo lo prueba demo-test.js
  await page.goto(file, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  const real = {};
  // Sanidad del montaje: el teléfono «vive» en Argentina y en ese instante.
  real.relojDelTelefono = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  });

  // 1. La fecha que propone la confirmación (el camino real: tipear, Egreso,
  //    categoría, subcategoría).
  for (const d of '1500') {
    await page.locator('.num-key', { hasText: new RegExp(`^${d}$`) }).first().click();
  }
  await page.locator('.big-btn', { hasText: /EGRESO|GASTO|SALIDA/i }).first().click();
  await page.waitForTimeout(400);
  await page.locator('#catList .list-row').first().click();
  await page.waitForTimeout(300);
  const enConfirmar = () => page.locator('#confirmView').evaluate(e => e.classList.contains('active'));
  if (!(await enConfirmar())) {   // la categoría tenía subcategorías
    await page.locator('#catList .list-row').first().click();
  }
  await page.waitForTimeout(400);
  real.llegoAConfirmar = await enConfirmar();
  real.fechaPropuesta = await page.locator('#txDate').inputValue();

  // 2. La que se guarda si el campo de fecha queda vacío.
  await page.locator('#txDate').fill('');
  await page.locator('#descInput').fill('prueba fecha');
  const antes = await page.evaluate(() => TRANSACTIONS.length);
  await page.locator('#saveBtn').click();
  await page.waitForTimeout(500);
  real.fechaGuardadaSinFecha = await page.evaluate((n) => {
    const nuevas = TRANSACTIONS.slice(n);
    return nuevas.length ? nuevas[nuevas.length - 1].d : '(no se guardó)';
  }, antes);

  // 3. «Exportar mes»: un gasto de ese día tiene que estar en el CSV del mes,
  //    y el archivo llamarse como ese mes.
  await page.evaluate((dia) => {
    TRANSACTIONS.push({ d: dia, t: 'Egreso', c: 'Prueba', s: '', a: 1, desc: 'MARCA-FIN-DE-ANO', p: '' });
  }, m.dia);
  const descarga = page.waitForEvent('download', { timeout: 4000 }).catch(() => null);
  await page.evaluate(() => exportCSV('month'));
  const dl = await descarga;
  if (dl) {
    real.archivoDelMes = dl.suggestedFilename();
    const contenido = fs.readFileSync(await dl.path(), 'utf8');
    real.gastoDelDiaEnElCSV = contenido.includes('MARCA-FIN-DE-ANO');
  } else {
    real.archivoDelMes = '(no descargó nada)';
    real.gastoDelDiaEnElCSV = false;
  }

  // 4. El día con el que se invalida el caché de los avisos.
  real.diaDelCacheDeAvisos = await page.evaluate(() => _insightsCacheKey().split('|').pop());

  await ctx.close();

  const esperado = {
    llegoAConfirmar: true,
    fechaPropuesta: m.dia,
    fechaGuardadaSinFecha: m.dia,
    archivoDelMes: `finanzas_${m.dia.slice(0, 7)}.csv`,
    gastoDelDiaEnElCSV: true,
    diaDelCacheDeAvisos: m.dia,
  };
  const fallas = Object.entries(esperado)
    .filter(([k, v]) => real[k] !== v)
    .map(([k, v]) => `${k}: esperaba ${v}, hubo ${real[k]}`);
  errores.forEach(e => fallas.push(e));
  return { caso: m.nombre, ok: fallas.length === 0, fallas, real, porque: m.porque };
}

function probarCodigo(file) {
  const src = fs.readFileSync(file, 'utf8');
  const lineas = src.split('\n');
  const fallas = [];
  lineas.forEach((l, i) => {
    if (/toISOString\(\)\s*\.slice\(/.test(l)) fallas.push(`línea ${i + 1}: ${l.trim().slice(0, 110)}`);
  });
  return {
    caso: 'Ninguna fecha de calendario se arma con toISOString().slice(…)',
    ok: fallas.length === 0, fallas, real: { encontradas: fallas.length },
    porque: 'Cubre los lugares que la app no recorre en este test (CSV de pendientes, sonda del 🩺).',
  };
}

(async () => {
  const ruta = path.resolve(process.argv[2] || 'index.html');
  const file = 'file://' + ruta;
  const browser = await chromium.launch();
  const resultados = [];
  for (const m of MOMENTOS) resultados.push(await probarMomento(browser, file, m));
  await browser.close();
  resultados.push(probarCodigo(ruta));

  let fallaron = 0;
  for (const r of resultados) {
    console.log(`${r.ok ? '✅' : '❌'} ${r.caso}`);
    console.log(`   ${r.porque}`);
    if (!r.ok) {
      fallaron++;
      r.fallas.forEach(f => console.log(`   ⚠️  ${f}`));
      console.log('   estado:', JSON.stringify(r.real));
    }
  }
  console.log(`\n${resultados.length - fallaron}/${resultados.length} pasaron`);
  process.exit(fallaron ? 1 : 0);
})();
