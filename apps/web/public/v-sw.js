/*
 * Vendor screens offline (/v only). The page and its scripts are kept so the vendor's phone can open
 * the pickup list with no signal; the list itself comes from the phone's saved copy (lib/offline.ts).
 * API calls are never cached here: money and handovers always go to the server, or wait in the queue.
 */
const CACHE = "d2c-vendor-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("d2c-vendor-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  // Built scripts and styles never change under the same name: the saved copy is enough.
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  // Pages: the network first (always fresh), the saved copy when there is no signal.
  if (req.mode === "navigate" || url.pathname.startsWith("/v")) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("/v"))),
    );
  }
});
