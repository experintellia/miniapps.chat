// Serves site/ for the end-to-end tests, with tests/fixtures/apps.json as the catalog,
// so the tests never depend on a build or the network.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.join(here, "..", "site");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".webmanifest": "application/manifest+json", ".xdc": "application/octet-stream" };
const port = Number(process.env.PORT || 4173);

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  // the catalog, app files and screenshots come from tests/fixtures, everything else from site/
  const fixtures = path.join(here, "fixtures");
  if (p === "/xdcget-lock.json") { // the build writes it
    const { apps } = JSON.parse(fs.readFileSync(path.join(fixtures, "apps.json"), "utf8"));
    res.writeHead(200, { "content-type": TYPES[".json"], "access-control-allow-origin": "*" });
    return res.end(JSON.stringify(apps.map((a) => ({ app_id: a.id, name: a.name, date: "2026-01-02T03:04:05Z", description: a.subtitle || a.name }))));
  }
  const file = /^\/(apps\.json$|apps\/|screenshots\/)/.test(p) ? path.join(fixtures, p) : path.join(site, p);
  if (!file.startsWith(site) && !file.startsWith(fixtures)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "access-control-allow-origin": "*" } /* like GitHub Pages */);
  // XDCSTORE_SERVICE: the store talks to that service for signing in, rating and reviewing, for everyone
  // unless XDCSTORE_BETA=on (then only with ?beta=1)
  if (process.env.XDCSTORE_SERVICE && [path.join(site, "index.html"), path.join(site, "list", "index.html")].includes(file))
    return res.end(fs.readFileSync(file, "utf8")
      .replace('<meta name="xdcstore-service" content="">', `<meta name="xdcstore-service" content="${process.env.XDCSTORE_SERVICE}">`)
      .replace('<meta name="xdcstore-beta" content="on">', `<meta name="xdcstore-beta" content="${process.env.XDCSTORE_BETA || ""}">`));
  fs.createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`test server on http://127.0.0.1:${port}`));
