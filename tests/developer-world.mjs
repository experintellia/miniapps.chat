// The world around the developer pages for tests: a store with a few made-up apps, stand-ins for the public
// APIs of GitHub and two Forgejo servers, the store's data on the local forge, and the service.
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startService } from "./service.mjs";

const svg = (bg, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>${body}</svg>`;
const ICONS = {
  "plant-diary": svg("#d8f0d0", '<path d="M20 42h24l-3 13H23z" fill="#b5653a"/><path d="M32 42V22" stroke="#2f7d3b" stroke-width="3"/><path d="M32 30c-12 1-15-6-15-12 9 0 15 3 15 12zM32 25c0-9 6-13 15-13 0 9-5 14-15 13z" fill="#3f9d4c"/>'),
  "tile-tangle": svg("#2b2d6e", '<rect x="12" y="12" width="18" height="18" rx="4" fill="#ffb53d"/><rect x="34" y="12" width="18" height="18" rx="4" fill="#ff6f61"/><rect x="12" y="34" width="18" height="18" rx="4" fill="#5ec8c0"/><rect x="36" y="37" width="18" height="18" rx="4" fill="#f4f4fb" transform="rotate(14 45 46)"/>'),
  "bell-box": svg("#fde3d3", '<path d="M32 14a13 13 0 0 1 13 13v10l4 6H15l4-6V27a13 13 0 0 1 13-13zm-5 32h10a5 5 0 0 1-10 0z" fill="#d1495b"/>'),
  "far-away": svg("#123a4a", '<circle cx="46" cy="18" r="5" fill="#ffe08a"/><path d="M6 52l16-24 10 14 7-9 19 19z" fill="#7fc4b8"/>'),
  "star-chart": svg("#1c1f4a", '<path d="M14 46l14-26 12 16 10-18" stroke="#ffe08a" stroke-width="3" fill="none"/>'),
  "moon-phase": svg("#22304f", '<circle cx="32" cy="32" r="16" fill="#f4e9c1"/>'),
  "old-garden": svg("#efe6c8", '<path d="M16 54V24h32v30z" fill="#8a9a5b"/><path d="M26 54V38h12v16z" fill="#efe6c8"/>'),
};
export const SHA = "ab".repeat(32);
const app = (id, name, source, over = {}) => ({ id, name, subtitle: `${name} for your chat`, description: `${name}, together with everyone in the chat.`, category: "organisation",
  tags: ["family", "not-a-topic"], behaviour: ["collaborative"], license: "MIT", version: "v1.4.2", released_at: "2026-11-12T10:00:00Z", source_code_url: source, sha256: SHA, size: 4096, icon: `icons/${id}.svg`, xdc: `apps/${id}.xdc`, polished: null, ...over });
const APPS = [
  app("plant-diary", "Plant Diary", "https://github.com/example/plant-diary"),
  app("tile-tangle", "Tile Tangle", "https://github.com/example/tile-tangle", { version: "2.0.1", category: "game" }),
  app("old-garden", "Old Garden", "https://github.com/example/old-garden", { released_at: "2019-01-01T00:00:00Z" }), // older than the account
  app("bell-box", "Bell Box", "https://codeberg.org/example-org/bell-box"),
  app("star-chart", "Star Chart", "https://forge.example/nils/star-chart"),
  app("moon-phase", "Moon Phase", "https://forge.example/nils/moon-phase"),
  app("far-away", "Far Away", "https://git.example/someone/far-away"),
];
const REVIEWS = { checked: "2026-12-31", apps: { "plant-diary": { name: "Plant Diary", result: "not-yet", version: "v1.4.1", source: "x", summary: "Calm and clear. The calendar is hard to use in the dark.",
  big: { dark: "The calendar stays white in dark mode.", touch: "The arrows of the calendar are 24 px high, should be 44 px." }, small: { manifest: "manifest.toml has no source_code_url." },
  details: { dark: "The colours in calendar.css are fixed." }, ideas: ["Photos in the entries"] } } };

/** `xdcs`: the files the store really has, by app id. The other apps only have a made-up checksum. */
export async function startWorld({ port, side, mockPorts, env = {}, xdcs = {} }) {
  const apps = APPS.map((a) => (xdcs[a.id] ? { ...a, sha256: crypto.createHash("sha256").update(xdcs[a.id]).digest("hex") } : a));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-dev-"));
  const main = path.join(dir, "forge", "main");
  fs.mkdirSync(main, { recursive: true });
  const put = (file, data) => { const p = path.join(dir, "forge", file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(data)); };
  put("main/catalog.json", { apps: [{ repo: "example/plant-diary", featured: true }, { xdcget: "tile-tangle" }, { repo: "example/old-garden" }, { xdcget: "bell-box" }, { xdcget: "star-chart" }, { xdcget: "moon-phase" }, { xdcget: "far-away" }] });
  put("main/pins.json", Object.fromEntries(apps.map((a) => [a.id, { version: a.version, sha256: a.sha256, released_at: a.released_at, source_code_url: a.source_code_url, urls: [`${a.source_code_url}/releases/download/${a.version}/${a.id}.xdc`] }])));

  // what the hosts say; tests change it
  const hosts = {
    bio: { "github.com/example": "I make small apps.", "codeberg.org/example-org": "", "forge.example/nils": "" },
    made: "2020-05-01T00:00:00Z",
    files: {}, // "github.com/example/plant-diary" -> text of xdc-claim.txt
    released: "2026-11-12T10:00:00Z",
    assets: {}, // what differs in the release's .xdc: { digest, size, created_at }
    repos: {}, // "github.com/example/plant-diary" -> what differs: { full_name, created_at }
    asked: [],
    /** Releases of repositories that aren't in the store: "github.com/example/soup-poll" -> [{ tag, file }], newest first. */
    releases: {},
    xdc: fs.readFileSync("tests/fixtures/shared-list.xdc"),
    links: {}, // "files.example/a.png" -> a Buffer
  };
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const send = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    let m;
    if (p === "/apps.json") return send(200, { apps, forgejo_servers: ["codeberg.org", "forge.example"] });
    if ((m = p.match(/^\/apps\/(.+)\.xdc$/)) && xdcs[m[1]]) return send(200, xdcs[m[1]], "application/octet-stream");
    if (p === "/reviews.json") return send(200, REVIEWS);
    if ((m = p.match(/^\/icons\/(.+)\.svg$/)) && ICONS[m[1]]) return send(200, ICONS[m[1]], "image/svg+xml");
    if ((m = p.match(/^\/api\/(.+)$/)) && hosts.links[m[1]]) return send(200, hosts.links[m[1]], "application/octet-stream");
    if ((m = p.match(/^\/api\/(github\.com|codeberg\.org|forge\.example)\/repos\/([^/]+\/[^/]+)\/releases(?:\/assets\/(\d+))?$/))) {
      const all = hosts.releases[`${m[1]}/${m[2]}`] || [{ tag: "v0.9.0", file: hosts.xdc }];
      if (m[3]) return send(200, all[m[3]].file, "application/octet-stream");
      const name = `${m[2].split("/")[1]}.xdc`;
      return send(200, all.map((r, i) => ({ tag_name: r.tag, assets: [{ name, url: `https://api.github.com/repos/${m[2]}/releases/assets/${i}`, browser_download_url: `https://${m[1]}/repos/${m[2]}/releases/assets/${i}` }] })));
    }
    if ((m = p.match(/^\/api\/(github\.com|codeberg\.org|forge\.example)\/(.+)$/))) {
      const [, host, rest] = m;
      hosts.asked.push(`${host}/${rest}`);
      const s = rest.split("/"), org = s[1]?.endsWith("-org"), bio = hosts.bio[`${host}/${s[1]}`];
      if (s[0] === "users" && s.length === 2 && bio !== undefined) return send(200, host === "github.com" ? { type: org ? "Organization" : "User", bio: org ? null : bio, created_at: hosts.made } : { description: org ? "" : bio, created: hosts.made });
      if (s[0] === "orgs" && bio !== undefined) return send(200, { description: bio });
      const repo = (src) => { const [owner, name] = src.split("/").slice(-2); return { full_name: `${owner}/${name}`, created_at: "2018-06-01T00:00:00Z", ...hosts.repos[src] }; };
      if (s[0] === "users" && s[2] === "repos") {
        const all = APPS.map((a) => a.source_code_url.replace("https://", "")).filter((u) => u.startsWith(`${host}/${s[1]}/`)).map(repo);
        const list = all.filter((r) => r.full_name.startsWith(`${s[1]}/`));
        const page = +new URL(req.url, "http://x").searchParams.get("page");
        // a small server that sends fewer than asked for
        return send(200, host === "forge.example" ? list.slice(page - 1, page) : page > 1 ? [] : list);
      }
      if (s[0] === "repos" && s.length === 3) return send(200, repo(`${host}/${s[1]}/${s[2]}`));
      if (s[0] === "repos" && s[3] === "releases") return hosts.released ? send(200, { tag_name: s[5], published_at: hosts.released,
        assets: [{ name: `${s[2]}.xdc`, size: 4096, created_at: "2018-07-01T00:00:00Z", ...(host === "github.com" ? { digest: `sha256:${apps.find((a) => a.source_code_url === `https://${host}/${s[1]}/${s[2]}`)?.sha256 || SHA}` } : {}), ...hosts.assets[`${host}/${s[1]}/${s[2]}`] }] }) : send(404, {});
      const file = s.at(-1) === "xdc-claim.txt" && hosts.files[`${host}/${s[1]}/${s[2]}`];
      if (file) return send(200, file, "text/plain");
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(side, "127.0.0.1", r));
  const store = `http://127.0.0.1:${side}`;
  const svc = await startService({ port, dir, mockPorts, env: { XDCSTORE_APPS: `${store}/apps.json`, XDCSTORE_STORE_ORIGINS: store, XDCSTORE_SUBMIT: "1", XDCSTORE_TRUST_PROXY: "1",
    XDCSTORE_TEST_CLAIM_API: `${store}/api`, XDCSTORE_REVIEWERS: `fedi:@rita@127.0.0.1:${mockPorts.mastodon}`, ...env } });
  const pr = (n, file) => path.join(dir, "forge", String(n), file);
  return {
    ...svc, hosts, store,
    /** The file a pull request has now: as last committed, else as opened. */
    file: (n, file) => {
      const { branch } = JSON.parse(fs.readFileSync(pr(n, "opened.json"), "utf8"));
      const later = path.join(dir, "forge", "branches", branch, file);
      return { branch, data: fs.readFileSync(fs.existsSync(later) ? later : pr(n, `pr-files/${file}`)) };
    },
    opened: (n) => JSON.parse(fs.readFileSync(pr(n, "opened.json"), "utf8")),
    /** What the checks found. */
    report: (n, app, report) => { fs.mkdirSync(pr(n, app), { recursive: true }); fs.writeFileSync(pr(n, `${app}/report.json`), JSON.stringify(report)); },
    /** The forge takes this long to list and to open pull requests. */
    slow: (ms) => fs.writeFileSync(path.join(dir, "forge", "slow"), String(ms)),
    /** A pull request that somebody else opened. */
    foreign: (n, index) => { fs.mkdirSync(pr(n, "."), { recursive: true }); fs.writeFileSync(pr(n, "index.json"), JSON.stringify(index)); },
    index: (n) => JSON.parse(fs.readFileSync(pr(n, "index.json"), "utf8")),
    fetched: () => { try { return fs.readdirSync(path.join(dir, "data", "fetched")); } catch { return []; } },
    waiting: () => { try { return fs.readdirSync(path.join(dir, "data", "waiting")).filter((f) => !f.includes(".")); } catch { return []; } },
    did: (action) => fs.appendFileSync(path.join(dir, "forge", "actions.jsonl"), `${JSON.stringify(action)}\n`),
    actions: () => (fs.existsSync(path.join(dir, "forge", "actions.jsonl")) ? fs.readFileSync(path.join(dir, "forge", "actions.jsonl"), "utf8") : "").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    stop: async () => { await svc.stop(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
