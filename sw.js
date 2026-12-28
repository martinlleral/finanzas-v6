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

// Las copias guardadas pueden fallar (sin lugar, dañadas): entonces, solo la red.
const buscar = (pedido) => caches.open(CACHE).then(c => c.match(pedido)).catch(() => undefined);
const guardar = (pedido, res) => caches.open(CACHE).then(c => c.put(pedido, res)).catch(() => {});

// Baja la página ENTERA antes de darla por buena. fetch() contesta con los
// encabezados: si la señal se corta en el medio, media página es una app con
// botones que no hacen nada, y guardada taparía la copia buena.
// Se arma una respuesta nueva porque el navegador no acepta una redirigida.
async function bajarPagina() {
  const res = await fetch(PAGINA, { cache: 'no-cache' });
  const tipo = res.headers.get('content-type') || 'text/html', texto = await res.text();
  return {
    entera: res.ok && /text\/html/.test(tipo) && /<\/html>\s*$/i.test(texto),
    respuesta: () => new Response(texto, { status: res.status, statusText: res.statusText, headers: { 'content-type': tipo } }),
  };
}

// Se guarda siempre con la misma clave, sin lo que traiga la dirección: un link
// de configuración lleva el token y no tiene que quedar acá.
const guardarPagina = (p) => p.entera ? guardar(PAGINA, p.respuesta()) : undefined;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ARCHIVOS);
    await guardarPagina(await bajarPagina());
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
    const red = bajarPagina();
    e.waitUntil(red.then(guardarPagina).catch(() => {}));
    e.respondWith((async () => {
      const copia = await buscar(PAGINA);
      if (!copia) return (await red).respuesta();
      const tope = new Promise(r => setTimeout(r, ESPERA_MS));
      const p = await Promise.race([red.catch(() => null), tope]);
      return p && p.entera ? p.respuesta() : copia;
    })());
    return;
  }

  if (url.pathname.startsWith(new URL('lib/', self.registration.scope).pathname)) {
    e.respondWith((async () => {
      const copia = await buscar(e.request);
      if (copia) return copia;
      const res = await fetch(e.request);
      if (res.ok) e.waitUntil(guardar(e.request, res.clone()));
      return res;
    })());
  }
});
