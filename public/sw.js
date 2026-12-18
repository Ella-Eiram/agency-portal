// Agency Portal service worker: makes the app installable and keeps a copy of the app screens
// for when the connection drops. Always tries the network first, so updates show right away.
const CACHE = "agency-portal-v1";
const SHELL = ["/", "/index.html", "/admin.html", "/host.html", "/recruiter.html", "/css/style.css",
  "/js/ui.js", "/js/firebase.js", "/js/firebase-config.js", "/js/login.js", "/js/admin.js", "/js/host.js",
  "/js/recruiter.js", "/js/referral.js", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  // Only this site's own files. Firebase sign-in and database traffic is never touched.
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match("/index.html")))
  );
});
