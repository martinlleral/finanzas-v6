// Playwright, instalado global o donde diga NODE_PATH (así corre también en GitHub Actions).
const { execSync } = require('child_process');
const path = require('path');
const cargar = () => {
  for (const de of [() => 'playwright', () => '/opt/homebrew/lib/node_modules/playwright',
                    () => path.join(execSync('npm root -g').toString().trim(), 'playwright')]) {
    try { return require(de()); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  }
  console.error('Falta playwright: npm i -g playwright && npx playwright install chromium');
  process.exit(2);
};
const pw = module.exports = cargar();

// LENTO=4: en una máquina lenta (GitHub) las esperas fijas y los topes duran
// cuatro veces más. Lo que se exige es lo mismo. Las suites con `espera` propia
// lo aplican ellas.
const LENTO = +process.env.LENTO || 1;
if (LENTO > 1) for (const motor of [pw.chromium, pw.webkit]) {
  const launch = motor.launch.bind(motor);
  motor.launch = async (...a) => {
    const b = await launch(...a), nuevoCtx = b.newContext.bind(b), nuevaPag = b.newPage.bind(b);
    const estirar = p => {
      const w = p.waitForTimeout.bind(p), t = p.setDefaultTimeout.bind(p);
      p.waitForTimeout = ms => w(ms * LENTO); p.setDefaultTimeout = ms => t(ms * LENTO);
      return p;
    };
    b.newPage = async (...x) => estirar(await nuevaPag(...x));
    b.newContext = async (...x) => { const c = await nuevoCtx(...x), n = c.newPage.bind(c); c.newPage = async () => estirar(await n()); return c; };
    return b;
  };
}

// La app se prueba por http, como se usa. Con file://, Chromium a veces pierde
// localStorage al recargar (28/12/2026, en GitHub: 91 de 960; por http, 0 de 960).
// Sin sw.js: al service worker lo prueba pwa-test.js con su propio sitio.
pw.servir = async (archivo) => {
  const fs = require('fs'), raiz = path.dirname(path.resolve(archivo));
  const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
  const srv = require('http').createServer((q, r) => {
    const f = path.join(raiz, path.normalize(decodeURIComponent(q.url.split('?')[0])));
    if (f.endsWith('/sw.js')) { r.statusCode = 404; return r.end(); }
    fs.readFile(f, (e, d) => {
      if (e) { r.statusCode = 404; return r.end(); }
      r.setHeader('content-type', tipos[path.extname(f)] || 'application/octet-stream'); r.end(d);
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  srv.unref();   // que no mantenga vivo el proceso
  return `http://127.0.0.1:${srv.address().port}/${encodeURIComponent(path.basename(archivo))}`;
};

// El WebKit de Linux a veces se cierra solo (2 de 18 corridas en GitHub). Eso, y
// nada más, se intenta otra vez, y se dice. Una comprobación que falla no.
pw.siSeCierra = async (nombre, caso) => {
  try { return await caso(); } catch (e) {
    if (!/has been closed|crashed/i.test(e.message)) throw e;
    console.log(`↻ el navegador se cerró solo, segundo intento: ${nombre}`);
    return caso();
  }
};
