// Service worker: cache the app shell so AcaLoop works offline after the first visit.
const VERSION = 'acaloop-v5';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/tokens.css', 'css/app.css',
  'js/main.js', 'js/icons.js', 'js/state.js', 'js/db.js', 'js/audio.js', 'js/media.js', 'js/engine.js', 'js/mixgraph.js',
  'js/denoiser.js', 'js/denoise.worker.js', 'js/clipboard.js',
  'js/stage.js', 'js/preview.js', 'js/recorder.js', 'js/latency.js', 'js/exporter.js', 'js/toast.js',
  'js/ui/dom.js', 'js/ui/timeline.js', 'js/ui/sheets.js', 'js/ui/ctxmenu.js',
  'js/core/time.js', 'js/core/snap.js', 'js/core/layout.js', 'js/core/mix.js', 'js/core/schema.js', 'js/core/history.js',
  'js/core/lufs.js', 'js/core/analysis.js', 'js/core/latency.js', 'js/core/mime.js', 'js/core/denoise.js', 'js/core/clipboard.js', 'js/core/bars.js', 'js/core/framecache.js', 'js/framecache.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// stale-while-revalidate for same-origin GETs; navigations fall back to the cached shell
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { net.catch(() => {}); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') return cache.match('index.html');
    return new Response('', { status: 504 });
  }));
});
