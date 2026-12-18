/* 財PFM Service Worker —— 联网优先，覆盖后立即可见新版 */
/* 版本号 v163：每次覆盖 index.html 后，把下面 CACHE_NAME 里的数字 +1（v162 → v163） */
const CACHE_NAME = 'caipfm-v163';
const CORE = ['./', './index.html', './manifest.webmanifest',
  './icons/favicon-32.png?v=124', './icons/apple-touch-icon-180.png?v=124'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(c => c.addAll(CORE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* index.html / 页面导航：联网优先，拿到新版立刻写缓存；断网才用缓存 */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isPage = req.mode === 'navigate' || url.pathname.endsWith('.html') ||
                 url.pathname === '/' || url.pathname.endsWith('/index.html');
  if (isPage) {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put('./index.html', copy));
        }
        return res;
      }).catch(() => caches.match('./index.html').then(hit => hit || Response.error()))
    );
    return;
  }

  /* 静态资源：缓存优先，没有再联网并回填 */
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, copy));
      }
      return res;
    }))
  );
});
