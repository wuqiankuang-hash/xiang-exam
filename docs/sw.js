const CACHE = "xiang-exam-shell-v50";
const ENTRY = new URL("./index.html", self.location.href).href;
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const ENTRY_PATH = new URL(ENTRY).pathname;
const SHELL = [
  ENTRY, "./forecast-2027.html", "./forecast-2027.csv", "./styles.css", "./scan.css", "./core.js", "./pen.js", "./scan.js", "./photos.js", "./paper.js", "./app.js", "./manifest.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" })))));
});

self.addEventListener("message", event => {
  if (event.data?.type !== "APPLY_UPDATE" || !event.source?.id) return;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const anotherAppWindow = clients.some(client => client.id !== event.source.id &&
      [SCOPE_PATH, ENTRY_PATH].includes(new URL(client.url).pathname));
    if (anotherAppWindow) {
      event.ports[0]?.postMessage("other-app-window");
      return;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith("xiang-exam-shell-") && name !== CACHE)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  const path = new URL(request.url).pathname;
  if (((path.startsWith(SCOPE_PATH+"papers/") && /\.(exam|solutions)\.pdf$/.test(path)) || (path.startsWith(SCOPE_PATH+"printed/") && /\/\d{2}\.pdf$/.test(path))) && !request.headers.has("Range")) {
    event.respondWith(caches.open("xiang-exam-print-v1").then(async cache=>(await cache.match(request))||fetch(request)));
    return;
  }
  if (request.mode === "navigate" && (path===SCOPE_PATH || path===ENTRY_PATH)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(ENTRY)) || fetch(request)));
    return;
  }
  if (!SHELL.some(url => new URL(url, self.location.href).href === request.url)) return;
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(request)) || fetch(request)));
});

