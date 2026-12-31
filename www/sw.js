// Chỉ dùng cho bản web/PWA. Ưu tiên mạng để người dùng luôn nhận bản mới; cache chỉ dùng khi mất mạng.
importScripts('./version.js');
const CACHE_NAME = 'autumn-chat-' + self.AUTUMN_VERSION;
const APP_SHELL = ['./', './index.html', './config.js', './version.js', './vendor.js', './manifest.json', './logo.png', './favicon-32x32.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)));
        }
        return res;
      })
      .catch(async () => (await caches.match(event.request)) ?? Response.error())
  );
});
