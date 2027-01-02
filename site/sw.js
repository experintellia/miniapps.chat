// Minimal service worker: makes the store installable and usable offline.
// Bump VERSION when the shell changes.
const VERSION = "v113";
const SHELL = ["./", "index.html", "style.css", "viewer.js", "app.js", "apps.json", "polished.json", "manifest.webmanifest", "icons/favicon.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "no-cache" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // .xdc downloads go straight to the network so the browser handles them natively.
  if (url.pathname.endsWith(".xdc")) return;
  // Shared app links (app/<id>/) only send people on to the store. Do that here, so they also open offline.
  const shared = e.request.mode === "navigate" && url.pathname.match(/^(.*\/)app\/([^/]+)\/?$/);
  if (shared) return e.respondWith(Response.redirect(`${url.origin}${shared[1]}#app/${shared[2]}`));
  // Network first, cache as fallback: the catalog and shell stay fresh when online.
  e.respondWith(
    // no-cache: always revalidate with the server, so a new deploy shows up on the next reload
    // instead of after the browser's HTTP cache (10 min on GitHub Pages) runs out
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(url.hash ? url.href.split("#")[0] : e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
