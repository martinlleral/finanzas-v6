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
