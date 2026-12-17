/* Service worker do Notas de Viagem: guarda o app e as bibliotecas no celular para abrir sem internet. */
const VERSAO = "nv-2.0.0";
const APP = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png"];
const LIBS = [
  "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  "https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js",
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
];
// hosts de bibliotecas e fontes que podem ser guardados conforme forem usados
const CACHEAVEIS = ["cdn.jsdelivr.net", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com", "tessdata.projectnaptha.com", "unpkg.com"];

self.addEventListener("install", ev => {
  ev.waitUntil((async () => {
    const c = await caches.open(VERSAO);
    await c.addAll(APP);
    await Promise.all(LIBS.map(u => c.add(new Request(u, { mode: "cors" })).catch(() => {})));
    self.skipWaiting();
  })());
});
self.addEventListener("activate", ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSAO) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", ev => {
  const req = ev.request;
  if (req.method !== "GET") return;               // POST ao Apps Script passa direto
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // página: tenta a rede (para pegar atualizações) e cai no cache sem internet
    if (req.mode === "navigate") {
      ev.respondWith((async () => {
        try { const r = await fetch(req); const c = await caches.open(VERSAO); c.put("./index.html", r.clone()); return r; }
        catch (e) { return (await caches.match("./index.html")) || (await caches.match("./")) || Response.error(); }
      })());
      return;
    }
    ev.respondWith(caches.match(req).then(r => r || fetch(req).then(resp => { if (resp.ok) caches.open(VERSAO).then(c => c.put(req, resp.clone())); return resp; })));
    return;
  }
  if (CACHEAVEIS.includes(url.hostname)) {
    ev.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const resp = await fetch(req);
      if (resp.ok || resp.type === "opaque") { const c = await caches.open(VERSAO); c.put(req, resp.clone()); }
      return resp;
    })());
  }
});
