// Runs an unpacked .xdc outside a messenger: a small stand-in for the webxdc API (one user, updates
// echo back to the app) and a local web server. Used by screenshots.mjs and check-polished.mjs.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export const STUB = `(() => {
  let listener = null, serial = 0;
  const updates = [];
  window.webxdc = {
    selfAddr: "preview@example.org",
    selfName: "Preview",
    sendUpdateInterval: 1000,
    sendUpdateMaxSize: 128000,
    setUpdateListener(cb, start = 0) {
      listener = cb;
      for (const u of updates) if (u.serial > start) cb(u);
      return Promise.resolve();
    },
    sendUpdate(update) {
      const u = { ...update, serial: ++serial, max_serial: serial };
      updates.push(u);
      setTimeout(() => listener && listener(u), 0);
    },
    getAllUpdates: () => Promise.resolve(updates),
    joinRealtimeChannel: () => ({ setListener() {}, send() {}, leave() {} }),
    sendToChat: () => Promise.resolve(),
    importFiles: () => Promise.resolve([]),
  };
})();`;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".webp": "image/webp", ".woff2": "font/woff2" };

/** Serve an unpacked .xdc on a free local port, with the stand-in as webxdc.js. */
export function serve(dir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p === "/webxdc.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(STUB); }
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(dir, p);
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    }).listen(0, "127.0.0.1", () => resolve(srv));
  });
}
