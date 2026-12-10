const name = "klipby-__VERSION__";
const files = __FILES__;
const pages = new Set(["/", ...__PAGE_PATHS__]);
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(name).then((cache) => cache.addAll(files))),
);
self.addEventListener("message", (event) => {
  if (event.data === "KLIPBY_ACTIVATE") event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((key) => key.startsWith("klipby-") && key !== name);
      // Tabs still running the previous bundle can lazy-load their hashed chunks.
      if ((await self.clients.matchAll()).length) old.pop();
      for (const key of old) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== "GET") return;
  const page = event.request.mode === "navigate" && pages.has(url.pathname.replace(/\/$/, "") || "/");
  if (!page && url.search) return;
  const path = page ? "/index.html" : url.pathname;
  if (files.includes(path))
    event.respondWith(
      caches.open(name).then(async (cache) => (await cache.match(path)) ?? fetch(event.request)),
    );
  else if (
    path.startsWith("/assets/") &&
    ["script", "style", "font"].includes(event.request.destination)
  )
    event.respondWith(
      (async () => {
        const previous = (await caches.keys()).find((key) => key.startsWith("klipby-") && key !== name);
        const cached = previous && (await caches.match(path, { cacheName: previous }));
        return cached || fetch(event.request);
      })(),
    );
});
