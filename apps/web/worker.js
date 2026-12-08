const name = "klipby-__VERSION__";
const files = __FILES__;
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(name).then((cache) => cache.addAll(files))),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((key) => key.startsWith("klipby-") && key !== name);
      for (const key of old) await caches.delete(key);
      if (!old.length) await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== "GET" || url.search) return;
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (files.includes(path))
    event.respondWith(
      caches.open(name).then(async (cache) => (await cache.match(path)) ?? fetch(event.request)),
    );
});
