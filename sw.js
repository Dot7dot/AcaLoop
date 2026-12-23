// Service worker: cache the app shell so AcaLoop works offline after the first visit.
const VERSION = 'acaloop-v8';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/tokens.css', 'css/app.css',
  'js/main.js', 'js/icons.js', 'js/state.js', 'js/db.js', 'js/audio.js', 'js/media.js', 'js/engine.js', 'js/mixgraph.js',
  'js/denoiser.js', 'js/denoise.worker.js', 'js/clipboard.js',
  'js/stage.js', 'js/preview.js', 'js/recorder.js', 'js/latency.js', 'js/exporter.js', 'js/toast.js',
  'js/ui/dom.js', 'js/ui/timeline.js', 'js/ui/sheets.js', 'js/ui/ctxmenu.js',
  'js/core/time.js', 'js/core/snap.js', 'js/core/layout.js', 'js/core/mix.js', 'js/core/schema.js', 'js/core/history.js',
  'js/core/lufs.js', 'js/core/analysis.js', 'js/core/latency.js', 'js/core/mime.js', 'js/core/denoise.js', 'js/core/clipboard.js', 'js/core/bars.js', 'js/core/framecache.js', 'js/core/wav.js', 'js/framecache.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache:'reload' bypasses the HTTP cache (GitHub Pages sends max-age=600) so a new version never precaches stale files
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const NET_TIMEOUT = 3000;

// Network-first with a short timeout, falling back to the cache. Online users therefore always get the newest
// files (revalidated with the server, never the 10-minute HTTP cache); offline or on a bad connection the cached
// shell is used. The cache write is kept alive with waitUntil so iOS does not kill it mid-way.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const fromCache = async () => (await cache.match(req, { ignoreSearch: true }))
      || (req.mode === 'navigate' ? await cache.match('index.html') : null)
      || new Response('', { status: 504 });
    const net = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok) e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    });
    net.catch(() => {});
    let timer;
    const timeout = new Promise((r) => { timer = setTimeout(() => r(null), NET_TIMEOUT); });
    try {
      const res = await Promise.race([net, timeout]);
      if (res) return res.ok || res.status === 304 ? res : ((await cache.match(req, { ignoreSearch: true })) || res);
    } catch { /* offline: fall through */ } finally { clearTimeout(timer); }
    return fromCache();
  })());
});
