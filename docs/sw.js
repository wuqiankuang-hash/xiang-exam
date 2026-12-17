const CACHE = "xiang-exam-shell-v101";
const ENTRY = new URL("./index.html", self.location.href).href;
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const ENTRY_PATH = new URL(ENTRY).pathname;
const SHELL = [
  ENTRY, "./news-reader.mjs?v=79", "./forecast-2027.html", "./forecast-2027.csv", "./styles.css?v=100", "./scan.css", "./core.js?v=54", "./pen.js?v=56", "./scan.js", "./photos.js", "./paper.js?v=54", "./app.js?v=101", "./videos.js?v=90", "./mark-course.js?v=90", "./plan-question-index.js", "./news-quizzes.js?v=100", "./course-quizzes.js?v=96", "./politics-knowledge-bank.js?v=101", "./essay-interview-quizzes.js?v=96", "./manifest.webmanifest",
  "./record-sync-config.js?v=56", "./record-sync.js?v=69",
  "./objective-question-shortcuts.js?v=61", "./objective-methods.js?v=62", "./printed-review.js?v=60",
  "./printed-pages.js?v=55", "./interviews.js?v=62", "./printed-reader.mjs?v=58", "./printed-reader.mjs?v=66",
  "./vendor/pdfjs-6.5.438/pdf.min.mjs", "./vendor/pdfjs-6.5.438/pdf.worker.min.mjs",
  "./icon-180.png", "./icon-192.png", "./icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" }))))
    .then(()=>self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith("xiang-exam-shell-") && name !== CACHE)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  const url = new URL(request.url);
  const path = url.pathname;
  if (((path.startsWith(SCOPE_PATH+"papers/") && /\.(exam|solutions)\.pdf$/.test(path)) || (path.startsWith(SCOPE_PATH+"printed/") && /\/\d{2}(?:-r\d+)?\.pdf$/.test(path))) && !request.headers.has("Range")) {
    event.respondWith(caches.open("xiang-exam-print-v1").then(async cache=>(await cache.match(request))||fetch(request)));
    return;
  }
  if (request.mode === "navigate" && (path===SCOPE_PATH || path===ENTRY_PATH)) {
    if (url.searchParams.has("refresh")) {
      event.respondWith(fetch(request,{cache:"reload"}).then(response=>{
        if (!response.ok) throw new Error("Cannot refresh app");
        return response;
      }).catch(async()=>await caches.match(ENTRY,{cacheName:CACHE}) || Response.error()));
      return;
    }
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(ENTRY)) || fetch(request)));
    return;
  }
  if (!SHELL.some(url => new URL(url, self.location.href).href === request.url)) return;
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(request)) || fetch(request)));
});

