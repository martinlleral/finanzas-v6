// Playwright, instalado global o donde diga NODE_PATH (así corre también en GitHub Actions).
const { execSync } = require('child_process');
const path = require('path');
module.exports = (() => {
  for (const de of [() => 'playwright', () => '/opt/homebrew/lib/node_modules/playwright',
                    () => path.join(execSync('npm root -g').toString().trim(), 'playwright')]) {
    try { return require(de()); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  }
  console.error('Falta playwright: npm i -g playwright && npx playwright install chromium');
  process.exit(2);
})();
