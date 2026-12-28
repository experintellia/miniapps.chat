// The automatic checks for the Polished badge (criteria: site/polished.json, how to review: docs/POLISHED.md).
//
// Usage: node scripts/check-polished.mjs <app.xdc | app id> [...] [--write]
//        node scripts/check-polished.mjs --all
// An app id means site/apps/<id>.xdc, so run scripts/build_apps.py first. --write starts or refreshes the
// review record polished/<id>.json. --all lists how every built app does, to find candidates.
//
// A check answers "auto" (passed), "no" (failed) or null (a reviewer has to look). It opens the app in
// headless Chromium without network. It can't tell whether a feature works, so a reviewer still tests the app.
// Needs playwright and `unzip`.
import { STUB, serve } from "./xdc-page.mjs";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// require() so a globally installed playwright (NODE_PATH) works too
const { chromium } = createRequire(import.meta.url)("playwright");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CRITERIA = JSON.parse(fs.readFileSync(path.join(ROOT, "site", "polished.json"), "utf8"));
const LOCAL = "127.0.0.1";

export const launch = () => chromium.launch({
  // no other host resolves, which also covers what request interception doesn't see (WebSocket, workers).
  // A proxy from the environment would look names up itself, so it is off
  args: ["--no-proxy-server", `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${LOCAL}`, "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
});

function textFiles(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    // messengers replace webxdc.js with their own
    .filter((f) => f.isFile() && /\.(html?|m?js|css)$/i.test(f.name) && f.name !== "webxdc.js")
    .map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "utf8"));
}

/** Average brightness (0-255) and how much it varies. A blank screen doesn't vary. */
async function look(page, browser) {
  const png = await page.screenshot({ timeout: 10000, animations: "disabled" });
  const blank = await browser.newPage();
  try {
    return await blank.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: 90, height: 180 });
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0, c.width, c.height);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      const l = [];
      for (let i = 0; i < data.length; i += 4) l.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
      const mean = l.reduce((a, b) => a + b) / l.length;
      return { mean, spread: Math.sqrt(l.reduce((a, b) => a + (b - mean) ** 2, 0) / l.length) };
    }, `data:image/png;base64,${png.toString("base64")}`);
  } finally {
    await blank.close();
  }
}

/** Open the app at phone size in one colour scheme and note what happens. */
async function openApp(browser, url, colorScheme, wait) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 720 }, hasTouch: true, colorScheme, serviceWorkers: "block" });
  try {
    const outside = new Set(), errors = [];
    const seen = (u) => { const { protocol, hostname, host } = new URL(u); if (/^(https?|wss?):$/.test(protocol) && hostname !== LOCAL) outside.add(host); };
    await ctx.route("**/*", (r) => { seen(r.request().url()); return new URL(r.request().url()).hostname === LOCAL ? r.continue() : r.abort(); });
    await ctx.addInitScript(STUB);
    const page = await ctx.newPage();
    page.on("websocket", (ws) => seen(ws.url()));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    await page.goto(url, { timeout: 15000 }).catch((e) => errors.push(String(e.message).split("\n")[0]));
    await page.waitForTimeout(wait);
    let pixels = await look(page, browser);
    if (pixels.spread < 2) { // big apps can still be loading
      await page.waitForTimeout(wait * 2);
      pixels = await look(page, browser);
    }
    const measure = () => page.evaluate(() => {
      window.scrollTo(10000, 0);
      const sideways = Math.round(window.scrollX);
      window.scrollTo(0, 0);
      return { sideways, viewport: document.querySelector('meta[name="viewport" i]')?.content || "" };
    });
    // some apps reload themselves while starting, which interrupts the first try
    const layout = await measure().catch(() => page.waitForTimeout(wait).then(measure));
    return { outside: [...outside], errors, ...pixels, ...layout };
  } finally {
    await ctx.close();
  }
}

/** The name, link and icon of an unpacked app. */
function readManifest(dir) {
  const file = path.join(dir, "manifest.toml");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const value = (key) => text.match(new RegExp(`^\\s*${key}\\s*=\\s*["']+([^"'\\n]+)`, "m"))?.[1].trim();
  return { name: value("name"), source: value("source_code_url"), icon: ["icon.png", "icon.jpg"].some((f) => fs.existsSync(path.join(dir, f))) };
}

/**
 * Run the automatic checks on an unpacked app of `size` bytes.
 * Returns {id: {answer: "auto" | "no" | null, why}} plus hints for the reviewer.
 */
export async function checkApp(browser, dir, size, { wait = 3000 } = {}) {
  const srv = await serve(dir);
  let light, dark;
  try {
    const url = `http://${LOCAL}:${srv.address().port}/index.html`;
    [light, dark] = await Promise.all([openApp(browser, url, "light", wait), openApp(browser, url, "dark", wait)]);
  } finally {
    srv.close();
    srv.closeAllConnections();
  }
  const code = textFiles(dir).join("\n");
  const pass = (why) => ({ answer: "auto", why });
  const fail = (why) => ({ answer: "no", why });
  const ask = (why) => ({ answer: null, why });

  const outside = [...new Set([...light.outside, ...dark.outside])];
  const sends = /\bsendUpdate\s*\(/.test(code), listens = /\b(setUpdateListener|getAllUpdates)\s*\(/.test(code);
  const live = /\bjoinRealtimeChannel\s*\(/.test(code);
  const m = readManifest(dir);
  const lacks = [!m.name && "name", !/^https?:\/\//.test(m.source || "") && "source_code_url", !m.icon && "icon"].filter(Boolean);
  const mb = size / 1024 / 1024;

  const results = {
    offline: outside.length ? fail(`tries to load from ${outside.join(", ")}`)
      : light.spread < 2 ? ask("the first screen is blank; it may need a moment or a second player")
      : pass("opens without network and asks no other server"),
    state: sends && listens ? pass("sends updates and reads past ones")
      : sends ? ask("sends updates but never reads them, so others may see nothing; fine if it only posts messages")
      : live ? ask("only uses the realtime channel, so people who join later may miss what happened")
      : ask("shares nothing; skip this if that's fine for the app"),
    identity: /\bself(Name|Addr)\b/.test(code) ? pass("uses the messenger's name or address")
      : ask("never uses the messenger's name; skip this if the app doesn't show people"),
    dark: dark.spread < 2 ? ask("the first screen is blank") : dark.mean < 110 ? pass("the first screen is dark in dark mode")
      : /prefers-color-scheme|color-scheme/.test(code) ? ask("the code mentions a dark mode, but the first screen stays bright")
      : fail("the first screen stays bright in dark mode; skip this for a game, or look for a dark theme in the settings"),
    width: !/width\s*=\s*device-width/i.test(light.viewport) ? fail("no viewport meta tag with width=device-width")
      : light.sideways ? fail(`scrolls ${light.sideways} px sideways at 360 px`) : pass("no sideways scrolling at 360 px"),
    manifest: lacks.length ? fail(`missing: ${lacks.join(", ")}`) : pass("name, source link and icon are there"),
    size: mb <= CRITERIA.size_limit_mb ? pass(`${mb.toFixed(1)} MB`) : ask(`${mb.toFixed(1)} MB, over ${CRITERIA.size_limit_mb} MB: does the size make sense?`),
  };
  return { results, errors: [...new Set([...light.errors, ...dark.errors])] };
}

/** A "Before you start" note means the app needs special steps, so it counts as "no" until a reviewer makes an exception. */
export const noteResult = (app) => (app?.before_you_start
  ? { "right-away": { answer: "no", why: `has a "Before you start" note: ${app.before_you_start}` } } : {});

/**
 * The review record with fresh automatic answers. For the same file, everything a person filled in stays;
 * for a new version the review starts over. The record says which "Before you start" note the answer to
 * right-away is about: once the note is added, changed or removed, that answer is asked again.
 */
export function makeRecord(previous, { version, sha256, today, results, note = null }) {
  const kept = previous?.sha256 === sha256 ? { ...previous.checks } : {};
  if ((previous?.note ?? null) !== note) delete kept["right-away"];
  const checks = {};
  for (const s of CRITERIA.sections) for (const { id } of s.items) {
    const byPerson = ["reviewer", "skip"].includes(kept[id]) || (s.by !== "auto" && kept[id] != null);
    checks[id] = byPerson ? kept[id] : results[id]?.answer ?? null;
  }
  return { version, sha256, ...(note ? { note } : {}), reviewed: today, checks };
}

export async function checkFile(browser, file, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xdc-"));
  try {
    execFileSync("unzip", ["-q", "-o", path.resolve(file), "-d", dir]);
    return await checkApp(browser, dir, fs.statSync(file).size, options);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all"), write = args.includes("--write");
  const names = args.filter((a) => !a.startsWith("--"));
  const appsJson = path.join(ROOT, "site", "apps.json");
  const built = fs.existsSync(appsJson) ? JSON.parse(fs.readFileSync(appsJson, "utf8")).apps : [];
  if (all === names.length > 0 || (all && write)) {
    console.error("Usage: node scripts/check-polished.mjs <app.xdc | app id> [...] [--write]\n       node scripts/check-polished.mjs --all");
    process.exit(2);
  }
  const todo = (all ? built.map((a) => a.id) : names).map((n) => (n.endsWith(".xdc")
    ? { id: path.basename(n, ".xdc"), file: n } : { id: n, file: path.join(ROOT, "site", "apps", `${n}.xdc`) }));
  const browser = await launch();
  let failed = 0;
  const one = async ({ id, file }) => {
    try {
      const { results, errors } = await checkFile(browser, file);
      const app = built.find((a) => a.id === id);
      Object.assign(results, noteResult(app));
      const mark = { auto: "✓", no: "✗" };
      if (all) return console.log(`${Object.values(results).filter((r) => r.answer === "auto").length}/${Object.keys(results).length}  ${id}: ${
        Object.entries(results).filter(([, r]) => r.answer !== "auto").map(([k, r]) => `${mark[r.answer] || "?"} ${k} (${r.why})`).join(", ")}`);
      console.log(`\n${id}`);
      for (const [k, r] of Object.entries(results)) console.log(`  ${mark[r.answer] || "?"} ${k}: ${r.why}`);
      for (const e of errors.slice(0, 5)) console.log(`  ! error on the console: ${e}`);
      if (!write) return;
      const out = path.join(ROOT, "polished", `${id}.json`);
      const previous = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : null;
      const sha256 = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      const version = built.find((a) => a.id === id && a.sha256 === sha256)?.version ?? null;
      const record = makeRecord(previous, { version, sha256, today: new Date().toISOString().slice(0, 10), results,
        note: app?.before_you_start ?? null });
      fs.writeFileSync(out, JSON.stringify(record, null, 2) + "\n");
      console.log(`  wrote polished/${id}.json, open: ${Object.keys(record.checks).filter((k) => record.checks[k] === null).join(", ") || "nothing"}`);
    } catch (e) {
      failed++;
      console.error(`${id}: could not be checked, ${String(e.message || e).split("\n")[0]}`);
    }
  };
  await Promise.all(Array.from({ length: all ? 4 : 1 }, async () => { while (todo.length) await one(todo.shift()); }));
  await browser.close();
  if (failed) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main();
