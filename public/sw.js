// Increment whenever the SPA deployment behaviour changes. Hashed Vite chunks
// must never be permanently served cache-first: a newly deployed index can
// legitimately reference a chunk that was absent from an older cache.
const CACHE_VERSION = "v7";
const SHELL_CACHE = `boat-shell-${CACHE_VERSION}`;
const ASSET_CACHE = `boat-assets-${CACHE_VERSION}`;
const APP_SHELL = ["/", "/manifest.webmanifest", "/member-app.webmanifest", "/boat-logo-square.svg", "/boat-icon-192.png", "/boat-icon-512.png", "/boat-icon-maskable-512.png", "/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => ![SHELL_CACHE, ASSET_CACHE].includes(key)).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/boat-api/") || url.pathname.startsWith("/__sb_functions/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put("/", copy)).catch(() => undefined);
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match("/")))
    );
    return;
  }

  if (url.pathname.startsWith("/assets/") || /\.(?:js|css|svg|png|jpg|jpeg|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        // Network-first prevents a deployed index.html and a stale hashed
        // chunk cache from getting out of sync. The cache remains a fallback
        // for an actual offline visit.
        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          const cached = await cache.match(request);
          if (cached) return cached;
          return new Response("Asset unavailable while offline", { status: 503, statusText: "Service Unavailable" });
        }
      })
    );
  }
});
