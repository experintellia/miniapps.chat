// Runs an unpacked webxdc app in headless Chromium: a local server for its files, a stand-in for the
// webxdc API (one user, updates echo back) and no network beyond the app itself, like in a messenger.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

export const STUB = `(() => {
  if (window.webxdc) return;
  let listener = null, serial = 0;
  const updates = [];
  window.webxdc = {
    selfAddr: "preview@example.org", selfName: "Preview",
    sendUpdateInterval: 1000, sendUpdateMaxSize: 128000,
    setUpdateListener(cb, start = 0) { listener = cb; for (const u of updates) if (u.serial > start) cb(u); return Promise.resolve(); },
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

const TYPES = { ".html": "text/html", ".htm": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".wasm": "application/wasm", ".webp": "image/webp", ".woff": "font/woff", ".woff2": "font/woff2",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav" };

export function serve(dir) {
  const root = path.resolve(dir);
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p === "/webxdc.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(STUB); }
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(root, p);
      if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    }).listen(0, "127.0.0.1", () => resolve(srv));
  });
}

/** A phone-sized page with the app loaded. Close the returned ctx and srv when done. */
export async function openApp(browser, dir) {
  const srv = await serve(dir);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).hostname === "127.0.0.1" ? r.continue() : r.abort()));
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  return { ctx, page, srv };
}

/** JPEG of the page; apps with busy main threads (game loops) get a raw CDP capture instead. */
export async function capture(ctx, page) {
  return page.screenshot({ type: "jpeg", quality: 80, timeout: 8000, animations: "disabled", caret: "hide" })
    .catch(async () => {
      const cdp = await ctx.newCDPSession(page);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
      return Buffer.from(data, "base64");
    });
}
