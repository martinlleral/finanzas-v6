/* Service worker: la app abre sin señal.
 *
 * La página se pide primero a la red (así una versión nueva llega sola al
 * abrir) y, si la red no contesta en ESPERA_MS, sale la última copia guardada.
 * Lo de lib/ lleva su versión en el nombre: se guarda una vez y no se vuelve a
 * pedir. Nunca toca los pedidos a la planilla: solo los de este sitio.
 *
 * tools/pwa-test.js lo prueba. */
const PREFIJO = 'finanzas-v6-';          // el origen (github.io) lo comparten otros sitios
const CACHE = PREFIJO + '1';             // subirlo si cambia la lista ARCHIVOS
const ESPERA_MS = 2500;
const PAGINA = new URL('./', self.registration.scope).href;
const ARCHIVOS = [
  'lib/confetti-1.6.0.js', 'lib/chart-4.6.4.js', 'lib/qrcode-1.4.4.js',
  'lib/outfit-latin-300-normal.woff2', 'lib/outfit-latin-600-normal.woff2',
  'lib/outfit-latin-ext-300-normal.woff2', 'lib/outfit-latin-ext-600-normal.woff2',
];

// La página se guarda siempre con la misma clave, sin lo que traiga la
// dirección: un link de configuración lleva el token y no tiene que quedar acá.
async function guardarPagina(res) {
  if (!res.ok || res.redirected || !/text\/html/.test(res.headers.get('content-type') || '')) return;
  await (await caches.open(CACHE)).put(PAGINA, res);
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ARCHIVOS);
    await guardarPagina(await fetch(PAGINA, { cache: 'no-cache' }));
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const viejos = (await caches.keys()).filter(k => k.startsWith(PREFIJO) && k !== CACHE);
    await Promise.all(viejos.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;

  if (e.request.mode === 'navigate') {
    if (url.origin + url.pathname !== PAGINA && !url.pathname.endsWith('/index.html')) return;
    const red = fetch(PAGINA, { cache: 'no-cache' });
    const guardada = red.then(r => guardarPagina(r.clone())).catch(() => {});
    e.waitUntil(guardada);
    e.respondWith((async () => {
      const copia = await (await caches.open(CACHE)).match(PAGINA);
      if (!copia) return red;
      const tope = new Promise(r => setTimeout(r, ESPERA_MS));
      const res = await Promise.race([red.catch(() => null), tope]);
      return res && res.ok ? res : copia;
    })());
    return;
  }

  if (url.pathname.startsWith(new URL('lib/', self.registration.scope).pathname)) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const copia = await cache.match(e.request);
      if (copia) return copia;
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    })());
  }
});
