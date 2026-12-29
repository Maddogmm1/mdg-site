// MDG Site: works with no signal once opened (basements, plant rooms). With signal the latest page is used and
// kept; without, the kept copy. Jobs and ticks live in the phone's own storage; from the company's cloud they
// also go up and down, sealed on the phone (site.js, "the cloud").
const CACHE = "mdg-site-v16";
const FILES = ["./", "index.html", "site_crypto.js", "site.js", "site_visit.js", "manifest.webmanifest", "icon.svg"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  // only the page's own files: never the cloud's answers (jobs, sign-in), which must always be fresh
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  // audit, 27 Dec: on one bar of signal the page waited for the network; now the kept copy after 3 seconds,
  // and the fresh one is still kept for next time when it arrives
  const net = fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  });
  const kept = () => caches.match(e.request).then(r => r || caches.match("index.html"));
  const slow = new Promise(res => setTimeout(() => kept().then(r => r && res(r)), 3000));
  e.respondWith(Promise.race([net.catch(() => kept()), slow]));
  e.waitUntil(net.catch(() => null));
});
