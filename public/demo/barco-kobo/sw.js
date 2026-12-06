/* バーコ工房 service worker — cache-first app shell (offline support). */
var CACHE = "barco-kobo-v3";
// "." は入れない。末尾の / を外して転送するサーバー（LP の Next.js など）では、
// 転送された応答を画面の読み込みに返すとブラウザがエラーにするため。
var ASSETS = [
  "index.html",
  "styles.css",
  "barcode.js",
  "app.js",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () {
    return self.skipWaiting();
  }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  // Google Fonts などクロスオリジンはネットワーク優先で素通し
  if (url.origin !== self.location.origin) return;
  // スコープの入り口（…/barco-kobo/）を開いたときは、しまってある index.html で開く。
  // サーバーが末尾の / を外して転送すると、転送先はスコープの外でオフラインだと開けないため
  var scopePath = new URL(self.registration.scope).pathname;
  if (req.mode === "navigate" && url.pathname === scopePath) {
    e.respondWith(caches.match("index.html").then(function (cached) { return cached || fetch(req); }));
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      return cached || fetch(req).then(function (res) {
        // 転送（3xx）や失敗の応答はしまわない。しまうと、オフラインで開いたときに
        // スコープの外へ転送されて開けなくなる（その場合は下の index.html で開く）
        if (res.ok && res.type === "basic" && !res.redirected) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return caches.match("index.html"); });
    })
  );
});
