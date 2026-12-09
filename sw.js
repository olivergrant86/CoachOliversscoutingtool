/* sw.js — keeps a copy of the app on the device so it opens with no signal.
 *
 * Every page file (HTML, CSS, scripts, logo, the Supabase library) is fetched from the network
 * when there's a connection and the copy on the device is refreshed. If the network fails or
 * takes longer than a few seconds (bad cell service at an away field), the device's copy is
 * used instead. Calls to the Supabase database are never touched here — storage.js handles
 * offline data itself (see its IndexedDB copy).
 */
const SW_CACHE = "dda-app-v1";
const SW_TIMEOUT_MS = 4000;
const SW_SHELL = [
  "./", "index.html", "css/style.css", "img/logo.png", "manifest.webmanifest",
  "js/supabase-client.js", "js/storage.js", "js/gamelog-parser.js", "js/reports.js", "js/offense.js",
  "js/gameday.js", "js/notes.js", "js/pitchermode.js", "js/cards.js", "js/app.js", "js/admin.js",
  "js/situations.js", "js/seriesprep.js", "js/recordbook.js", "js/qab.js", "js/hitter-cards.js", "js/screenmode.js", "js/auth.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2",
];
const SW_CDN = ["https://cdn.jsdelivr.net/"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SW_CACHE).then(cache =>
    // One file failing (e.g. a flaky connection) shouldn't stop the rest being stored.
    Promise.all(SW_SHELL.map(u => cache.add(new Request(u, { cache: "reload" })).catch(() => {})))
  ).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("dda-app-") && k !== SW_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !SW_CDN.some(p => req.url.startsWith(p))) return; // database, auth, fonts: hands off
  event.respondWith(swNetworkFirst(req, req.mode === "navigate"));
});

async function swNetworkFirst(req, isPage) {
  const cache = await caches.open(SW_CACHE);
  const network = fetch(req).then(res => {
    if (res && (res.ok || res.type === "opaque")) cache.put(isPage ? "index.html" : req, res.clone()).catch(() => {});
    return res;
  });
  network.catch(() => {}); // when the device's copy was used, a failed refresh is expected
  const cached = () => cache.match(isPage ? "index.html" : req, { ignoreSearch: true })
    .then(hit => hit || (isPage ? cache.match("./") : undefined));
  try {
    const res = await Promise.race([network, new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), SW_TIMEOUT_MS))]);
    if (res && (res.ok || res.type === "opaque")) return res;
    return (await cached()) || res;
  } catch (e) {
    // Slow or no network: use this device's copy (the network request keeps going and refreshes it).
    const hit = await cached();
    if (hit) return hit;
    return network; // nothing stored yet — wait for the network after all
  }
}
