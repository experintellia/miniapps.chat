// temporary: try the watcher on real releases
import fs from "node:fs"; import path from "node:path"; import { createHash } from "node:crypto"; import { execFileSync } from "node:child_process";
import { findUpdates, watched, watchedListed, bumped } from "../scripts/review/watch-releases.mjs";
import { releasesOf } from "../scripts/review/check.mjs";
const D = process.env.STORE_DATA, P = path.join(D, "pins.json");
const pins = JSON.parse(fs.readFileSync(P));
const apps = watchedListed(D);
const old = apps.map((a) => ({ ...a, sub: { ...a.sub, released_at: "2000-01-01T00:00:00Z", version: "none" } }));
const r = await findUpdates(old);
console.log(`ALL: ${old.length} apps, ${r.found.length} found, ${r.failed.length} failed`);
const got = new Map(r.found.map((u) => [u.id, u]));
for (const a of old) if (!got.has(a.id)) console.log("MISSING", a.id, JSON.stringify(r.failed.includes(a.id) ? "failed" : ""));
console.log("codeberg found", r.found.filter((u) => u.sub.forge).length);
for (const u of r.found) { const a = apps.find((x) => x.id === u.id); if (u.tag !== a.sub.version) console.log("NEWEST DIFFERS", u.id, a.sub.version, "->", u.tag); }
for (const id of ["arcanecircle-tic80", "o-mu"]) { const a = apps.find((x) => x.id === id); console.log(id, JSON.stringify((await releasesOf(a.sub)).slice(0, 4))); }
for (const id of process.argv.slice(2)) {
  const a = apps.find((x) => x.id === id); const rels = (await releasesOf(a.sub)).filter((x) => x.assets.some((s) => s.name.endsWith(".xdc")));
  const prev = rels.find((x) => x.tag !== a.sub.version && Date.parse(x.published_at ?? x.released_at ?? 0) < Date.parse(a.sub.released_at));
  if (!prev) { console.log("no older release", id, JSON.stringify(rels.slice(0,2)).slice(0, 600)); continue; }
  const s = prev.assets.find((x) => x.name.endsWith(".xdc")); const url = s.browser_url ?? s.url;
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  pins[id] = { ...pins[id], version: prev.tag, released_at: prev.published_at ?? prev.released_at, urls: [url], sha256: createHash("sha256").update(buf).digest("hex") };
  fs.writeFileSync(P, JSON.stringify(pins)); for (const f of [`pinned/${id}.xdc`]) fs.rmSync(path.join(D, f), { force: true });
  const u = (await findUpdates(watchedListed(D).filter((x) => x.id === id))).found[0];
  console.log("PICKED", id, prev.tag, "->", u?.tag); if (!u) continue;
  fs.mkdirSync("sub/catalog", { recursive: true }); const f = `sub/catalog/${id}.json`; fs.writeFileSync(f, typeof bumped(u) === "string" ? bumped(u) : JSON.stringify(bumped(u))); console.log(fs.readFileSync(f, "utf8"));
  try { console.log(execFileSync("node", ["scripts/review/run.mjs", "--out", `out-${id}`, "--repo", "experintellia/miniapps.chat-data", f], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); } catch (e) { console.log("RUN FAILED", e.stdout, e.stderr); }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const rf of walk(`out-${id}`).filter((x) => x.endsWith("report.json"))) { const j = JSON.parse(fs.readFileSync(rf)); console.log("KEYS", Object.keys(j).join(" ")); console.log("CHECKS", JSON.stringify((j.checks ?? j.findings ?? []).map((c) => [c.level, c.id ?? c.code, c.message ?? c.text]))); }
  const sum = `out-${id}/summary.md`; if (fs.existsSync(sum)) console.log(fs.readFileSync(sum, "utf8"));
}
