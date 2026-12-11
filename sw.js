/* Offline support: keeps the app itself on the phone so it opens without signal.
   The ride data is fetched fresh from the Google Sheet by app.js and saved on the phone there.
   Change VERSION whenever you update the app files so phones pick up the new version. */
const VERSION = "vcm-ridebook-v1";
const QR_LIB = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";
const SHELL = ["./", "index.html", "app.css", "app.js", "config.js", "rides.json", "manifest.webmanifest",
  "icons/icon-192.png", "icons/maskable-192.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL).then(() => c.add(QR_LIB).catch(() => {}))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.url === QR_LIB) { e.respondWith(caches.match(QR_LIB).then(r => r || fetch(e.request))); return; }
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Google Sheet, fonts, Maps: straight to the network
  // Network first, so updates show straight away; fall back to the saved copy offline.
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html")))
  );
});
