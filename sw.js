/* PC QUEST web edition - minimal offline shell */
const CACHE = "pc-quest-shell-v6";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./art/compass.webp",
  "./art/forest.webp",
  "./art/hardware.webp",
  "./art/network.webp",
  "./art/paper.webp",
  "./art/software.webp",
  "./art/trial.webp",
  "./art/virus.webp",
  "./manifest.webmanifest",
  "./icon.svg",
  "./data/cases.json",
  "./data/tools.json",
  "./data/catalog.json",
  "./js/core.js",
  "./js/ui.js",
  "./js/audio.js",
  "./js/world.js",
  "./js/catalog.js",
  "./js/app.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("pc-quest-shell-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API data always prefers the network, falling back to the last good copy.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request)),
    );
    return;
  }

  // Static shell and audio: network first so updates show up online, cache for offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request)),
  );
});
