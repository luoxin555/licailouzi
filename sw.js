/* 理财记账 · Service Worker（离线缓存版）
 * 缓存策略总览：
 *  - 导航 / 首屏 HTML：stale-while-revalidate —— 先秒回缓存，后台静默更新；断网也能开。
 *  - 同源静态资源（图标 / manifest 等）：cache-first，未命中再取网络并回填。
 *  - /api/*（NAS 数据接口）：network-only，绝不缓存，避免把旧账目当新数据写回。
 *  - 跨域行情接口（基金 / 股票 / 汇率 / 金价）：不介入，交给页面内的行情缓存层处理。
 */
const VERSION = "2026-12-15.sticky.1";
const CACHE = "licai-jizhang-" + VERSION;
const SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png?v=124",
  "./icons/icon-512.png?v=124",
  "./icons/icon-maskable-512.png?v=124",
  "./icons/icon-maskable-1024.png?v=124",
  "./icons/apple-touch-icon-180.png?v=124",
  "./icons/favicon-32.png?v=124"
];
const OFFLINE_HTML = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>离线 · 理财记账</title><style>' +
  'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'background:#0a1832;color:#eaf3ff;font:16px/1.7 -apple-system,"PingFang SC",sans-serif;text-align:center;padding:28px}' +
  'div{max-width:340px}h1{font-size:20px;margin:0 0 12px}p{color:#a3b9e2;margin:8px 0;font-size:14px}' +
  'b{color:#3fe3c4}</style></head><body><div><h1>暂时离线</h1>' +
  '<p>现在没有网络，也没有可用的离线缓存。</p>' +
  '<p>请先联网打开一次本应用，界面会被缓存下来，之后断网也能秒开。</p>' +
  '<p><b>账目数据不会丢失</b>，恢复网络后重新打开即可。</p></div></body></html>';

self.addEventListener("install", function (e) {
  e.waitUntil((async function () {
    const cache = await caches.open(CACHE);
    /* 逐个 precache，单个失败不影响其余；cache:"reload" 绕过 HTTP 缓存拿最新副本 */
    await Promise.all(SHELL.map(function (u) {
      return cache.add(new Request(u, { cache: "reload" })).catch(function () {});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", function (e) {
  e.waitUntil((async function () {
    const keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
  })());
});

self.addEventListener("message", function (e) {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", function (e) {
  const req = e.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }

  /* 跨域请求（行情 JSONP / fetch）：不介入，浏览器直连，页面自己缓存兜底 */
  if (url.origin !== self.location.origin) return;

  /* NAS 数据接口：network-only，绝不缓存，避免旧账目被当成新数据 */
  if (url.pathname.indexOf("/api/") >= 0) return;

  /* 导航 / 首屏：stale-while-revalidate —— 缓存先回（秒开），后台静默更新 */
  if (req.mode === "navigate") {
    e.respondWith((async function () {
      const cache = await caches.open(CACHE);
      const cached = await cache.match("./index.html");
      const network = fetch(req).then(function (res) {
        if (res && res.ok) cache.put("./index.html", res.clone());
        return res;
      }).catch(function () { return null; });
      if (cached) {
        network.catch(function () {});   // 后台更新，不阻塞首屏
        return cached;
      }
      const res = await network;
      return res || new Response(OFFLINE_HTML, {
        status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }
      });
    })());
    return;
  }

  /* 同源静态资源：cache-first，未命中取网络并回填 */
  e.respondWith((async function () {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok && (res.type === "basic" || res.type === "opaque")) {
        cache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response("", { status: 504, statusText: "Offline" });
    }
  })());
});
