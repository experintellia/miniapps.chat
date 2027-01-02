// Automatic checks for one submitted app: fetch the .xdc, unpack it safely, validate it and look at
// what the code does. The result is a report for the reviewer, not a verdict: "error" findings block
// the submission, "warn" and "info" are things a human should look at.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { githubToken } from "./forge.mjs";
import { forgejoServers } from "../data.mjs";
import { readZip } from "./zip.mjs";
import { validate, FIELD_ORDER, BEHAVIOURS, NEEDS_UPDATES, NEEDS_REALTIME, SHARES_NOTHING } from "../../site/submit/schema.js";

/** Branch prefix of the xdcget import's pull requests (scripts/review/import-xdcget.mjs BRANCH). */
export const IMPORT_BRANCH = "import/xdcget/";

/**
 * Branch prefix for an app whose proven developer takes its store page over from catalog.json. Only the store's
 * service makes these (server/src/submit.rs CLAIM_BRANCH).
 */
export const CLAIM_BRANCH = "submission/claim/";

/** Branch prefix of the release watcher's pull requests: update/<id>/<tag> (scripts/review/watch-releases.mjs). */
export const UPDATE_BRANCH = "update/";

export const MAX_XDC = 50 * 1024 * 1024;
const BIG_XDC = 10 * 1024 * 1024;

async function get(url, accept) {
  const headers = { accept, "user-agent": "xdc-store-review" };
  if (githubToken() && url.startsWith("https://api.github.com/")) headers.authorization = `Bearer ${githubToken()}`;
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_XDC) throw new Error(`${url}: ${len} bytes, at most ${MAX_XDC}`);
  return res;
}

/** The forge a `repo` lives on: github.com (default) or one of the store's Forgejo servers, such as codeberg.org. */
export const forgeOf = (sub) => (sub.forge || "github.com").toLowerCase();

/**
 * Releases of a submission's `repo`, newest first, the same shape for every forge:
 * [{tag, published_at, draft, assets: [{name, size, url}]}]. With `tag`, only that release.
 */
export async function releasesOf(sub, tag = null) {
  const forge = forgeOf(sub);
  const t = tag && encodeURIComponent(tag);
  if (forge === "github.com") {
    const list = tag
      ? [await (await get(`https://api.github.com/repos/${sub.repo}/releases/tags/${t}`, "application/json")).json()]
      : await (await get(`https://api.github.com/repos/${sub.repo}/releases?per_page=20`, "application/json")).json();
    return list.map((r) => ({ tag: r.tag_name, published_at: r.published_at, draft: r.draft, prerelease: r.prerelease,
      assets: r.assets.map((a) => ({ name: a.name, size: a.size, url: a.url, browser_url: a.browser_download_url, github: true })) }));
  }
  // Forgejo and Gitea (Codeberg and self-hosted): /api/v1, assets download from browser_download_url. A release
  // there can also have links to files elsewhere; those don't count, only what the server itself has.
  if (!forgejoServers().includes(forge)) throw new Error(`${forge} is not one of the store's Forgejo servers ("forgejo_servers" in store.json)`);
  const api = `https://${forge}/api/v1/repos/${sub.repo}`;
  const list = tag
    ? [await (await get(`${api}/releases/tags/${t}`, "application/json")).json()]
    : await (await get(`${api}/releases?limit=20`, "application/json")).json();
  return list.map((r) => ({ tag: r.tag_name, published_at: r.published_at, draft: r.draft, prerelease: r.prerelease,
    assets: (r.assets || []).filter((a) => a.browser_download_url?.startsWith(`https://${forge}/`)).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url, browser_url: a.browser_download_url })) }));
}

/** The release and .xdc asset a submission means: the pinned `version`, or the newest release with one .xdc. */
export function pickRelease(sub, releases) {
  for (const rel of releases) { // newest first; pre-releases count, drafts don't
    if (rel.draft) continue;
    let xdcs = rel.assets.filter((a) => a.name.endsWith(".xdc"));
    if (sub.asset) xdcs = xdcs.filter((a) => a.name === sub.asset);
    if (xdcs.length === 1) return { rel, asset: xdcs[0] };
  }
  return null;
}

/** A file name without its version: the same for "list-1.2.xdc" and "list-1.10.xdc". */
export const shapeOf = (name) => String(name ?? "").replace(/\d+(\.\d+)*/g, "0").toLowerCase();

/** Download the .xdc a submission points at. Returns {data, version, released_at, url}. */
export async function fetchXdc(sub) {
  if (sub.upload) throw new Error("the uploaded .xdc (catalog/<id>.xdc) is missing from the pull request");
  if (sub.xdc_url) {
    const res = await get(sub.xdc_url, "application/octet-stream");
    return { data: await readCapped(res), version: null, released_at: null, url: sub.xdc_url };
  }
  // a pinned version means exactly that release; otherwise the newest one
  const found = pickRelease(sub, await releasesOf(sub, sub.version || null));
  if (!found) throw new Error(sub.asset ? `no release of ${sub.repo} has ${sub.asset}` : `no release of ${sub.repo} has exactly one .xdc file`);
  const { rel, asset } = found;
  if (asset.size > MAX_XDC) throw new Error(`${asset.name}: ${asset.size} bytes, at most ${MAX_XDC}`);
  const res = await get(asset.url, "application/octet-stream");
  return { data: await readCapped(res), version: rel.tag, released_at: rel.published_at, url: asset.browser_url };
}

/** The response body, at most MAX_XDC bytes even when the server sends no (or a wrong) content-length. */
export async function readCapped(res, max = MAX_XDC) {
  const parts = [];
  let total = 0;
  for await (const chunk of res.body ?? []) {
    total += chunk.length;
    if (total > max) {
      await res.body.cancel?.().catch(() => {});
      throw new Error(`${res.url || "download"}: more than ${max} bytes`);
    }
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/** The top-level keys of manifest.toml. webxdc manifests are flat key = "value" files. */
export function parseManifest(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break; // tables are not part of the spec
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([0-9]+))\s*(#.*)?$/);
    if (m) out[m[1]] = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : m[3] ?? Number(m[4]);
  }
  return out;
}

/**
 * Lines of manifest.toml that parseManifest skips or reads differently than a full TOML parser would
 * (quoted keys, multi-line texts, \u escapes). The reviewer has to know: what is shown may not be all.
 */
export function oddManifestLines(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break;
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (!/^\s*[A-Za-z0-9_-]+\s*=\s*("([^"\\]|\\["\\])*"|'[^']*'|[0-9]+|true|false)\s*(#.*)?$/.test(line)) out.push(line.trim().slice(0, 120));
  }
  return out;
}

/** An https link (nothing else ever becomes a link in the store), or null. */
export function httpsUrl(u) {
  try { return typeof u === "string" && !/[\s\x00-\x1f]/.test(u) && new URL(u).protocol === "https:" ? u : null; } catch { return null; }
}

/**
 * Ids of the apps listed in catalog.json, lowercase like the names of submission files. They follow
 * the same rules as scripts/build_apps.py `curated_id`. Submissions can't use them: they would replace the app.
 * Each id maps to whether the entry comes from the official xdcget collection: only that one can be imported.
 */
export function curatedIds(catalog) {
  return new Map((catalog.apps || []).map((a) => [
    String(a.id || a.xdcget || (a.asset ? a.asset.replace(/\.xdc$/, "") : (a.repo || "").split("/")[1]) || "").toLowerCase(),
    Boolean(a.xdcget)]).filter(([id]) => id));
}

// webxdc API usage. Matched in the bundled code, so libraries that wrap the API are covered too.
const APIS = {
  sendUpdate: /\bsendUpdate\s*\(/, setUpdateListener: /\bsetUpdateListener\s*\(/, joinRealtimeChannel: /\bjoinRealtimeChannel\s*\(/,
  sendToChat: /\bsendToChat\s*\(/, importFiles: /\bimportFiles\s*\(/, getAllUpdates: /\bgetAllUpdates\s*\(/,
  notify: /\bnotify\s*:/, // field of the update object, needs a newer messenger
};
// Things a reviewer should look at. Network access is blocked by messengers anyway, but an app that
// tries it is either broken offline or up to something.
const FLAGS = [
  ["network", "warn", "Tries to reach the network (blocked inside messengers)", /\b(fetch\s*\(|XMLHttpRequest|new\s+WebSocket|EventSource\s*\(|sendBeacon\s*\(|RTCPeerConnection)/],
  ["eval", "warn", "Runs code from strings (eval / new Function)", /\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*["'`]/],
  ["obfuscated", "warn", "Looks obfuscated (hex identifiers or long escape runs)", /_0x[0-9a-f]{4,}|(\\x[0-9a-f]{2}){12,}/i],
  ["external-url", "info", "Loads or links external URLs", /(src|href)\s*=\s*["']https?:\/\/(?!localhost)/i],
  ["service-worker", "info", "Registers a service worker", /serviceWorker\s*\.\s*register/],
  ["popup", "info", "Opens windows or links", /\bwindow\.open\s*\(/],
  ["cookies", "info", "Uses document.cookie", /document\.cookie/],
  ["inner-html", "info", "Writes HTML with innerHTML (check that peer data is escaped)", /\.innerHTML\s*[+]?=/],
];
// dev shims and test doubles bundled by mistake shouldn't count as the app's own API usage
const SHIM = /(^|\/)(webxdc(\.d)?\.js|[^/]*(shim|stub|mock)[^/]*\.js)$/i;
// messengers replace this one file with their own, so what it holds never runs
const REPLACED = "webxdc.js";
// Files that can't run or that are read as documents. Everything else that is text is searched like code,
// whatever it is called: <script src="data.txt"> works too.
const NOT_CODE = /\.(css|toml|md|markdown|json|map|csv|po|glsl|vert|frag|wgsl)$|(^|\/)(license|licence|copying|notice|readme|changelog)[^/]*$/i;
/** Licence files, as forges and licence tools name them: LICENSE, LICENCE.md, COPYING, UNLICENSE, LICENSE-MIT … */
export const LICENSE_FILE = /^(un)?licen[cs]e([-._][\w.-]*)?$|^copying([-._][\w.-]*)?$/i;
/** The licence files at the top of the unpacked .xdc. */
export const licenseFilesIn = (files) => files.map((f) => f.name).filter((n) => !n.includes("/") && LICENSE_FILE.test(n));

/** The repository a submission's source lives in, as {forge, repo}, or null: `repo`, else a GitHub or Forgejo link in `source_code_url`. */
export function sourceRepo(sub) {
  if (sub.repo) return { forge: forgeOf(sub), repo: sub.repo };
  try {
    const u = new URL(sub.source_code_url);
    const [owner, name] = u.pathname.split("/").filter(Boolean);
    if (u.protocol === "https:" && owner && name) return { forge: u.hostname.toLowerCase(), repo: `${owner}/${name.replace(/\.git$/, "")}` };
  } catch { /* no link */ }
  return null;
}

/** The licence files at the top of the source repository's default branch (GitHub or Forgejo/Gitea). */
export const licenseFilesInRepo = async (src) => (await licenseEntries(src)).map((e) => e.name);

/** The same with each file's git hash, at the tag `ref` or on the default branch: [{name, sha}]. */
async function licenseEntries({ forge, repo }, ref = null) {
  const url = (forge === "github.com" ? `https://api.github.com/repos/${repo}/contents/` : `https://${forge}/api/v1/repos/${repo}/contents`)
    + (ref ? `?ref=${encodeURIComponent(ref)}` : "");
  const list = await (await get(url, "application/json")).json();
  if (!Array.isArray(list)) throw new Error(`${url}: not a directory listing`);
  return list.filter((e) => e.type === "file" && LICENSE_FILE.test(e.name)).map((e) => ({ name: e.name, sha: e.sha }));
}

/**
 * For an update from releases: did the licence file change, in the .xdc or in the repository between the two tags?
 * The store may pass the app on only under its licence, so a change needs a look.
 */
async function checkLicenseChange(before, after, oldSub, sub) {
  const inXdc = (files) => files.filter((f) => !f.name.includes("/") && LICENSE_FILE.test(f.name)).map((f) => `${f.name} ${sha(f.data)}`).sort().join("\n");
  const changed = (where) => ({ level: "warn", code: "license-changed", text: `The licence file ${where} changed since the approved version. Compare the two: the store may only pass the app on if the new licence allows it.` });
  if (inXdc(before) !== inXdc(after)) return changed("in the .xdc");
  if (!sub.repo || !oldSub.version || !sub.version || oldSub.repo !== sub.repo || oldSub.version === sub.version) return null;
  const src = { forge: forgeOf(sub), repo: sub.repo };
  try {
    const [a, b] = (await Promise.all([oldSub.version, sub.version].map((tag) => licenseEntries(src, tag))))
      .map((list) => list.map((e) => `${e.name} ${e.sha}`).sort().join("\n"));
    return a === b ? { level: "info", code: "license-same", text: "The licence files are the same as in the approved version." } : changed(`in ${src.forge}/${src.repo}`);
  } catch (e) {
    return { level: "warn", code: "license-changed", text: `The licence files of the two versions couldn't be compared (${e.message}). Check by hand that the licence is still the same.` };
  }
}

/** Error, warning or nothing about the licence file: it must be in the .xdc or at the top of the source repository. */
async function checkLicenseFile(sub, files) {
  const inXdc = licenseFilesIn(files);
  if (inXdc.length) return { level: "info", code: "license-file", text: `Licence file in the .xdc: ${inXdc.join(", ")}. Check that it matches "${sub.license}".` };
  const src = sourceRepo(sub);
  if (src) {
    try {
      const inRepo = await licenseFilesInRepo(src);
      if (inRepo.length) return { level: "info", code: "license-file", text: `Licence file in ${src.forge}/${src.repo}: ${inRepo.join(", ")}. Check that it matches "${sub.license}".` };
    } catch (e) {
      return { level: "warn", code: "license-file", text: `There is no licence file in the .xdc, and the source repository couldn't be read (${e.message}). Check by hand that it has one.` };
    }
  }
  return { level: "error", code: "license-file", text: `There is no licence file (LICENSE, LICENCE or COPYING) in the .xdc${src ? ` or at the top of ${src.forge}/${src.repo}` : ", and no source repository to look in"}. Add the full text of the "${sub.license}" licence, with your copyright line.` };
}

const isText = (data) => !data.includes(0);

/** Inspect unpacked files against the submission. Returns {findings, apis, detected, manifest, files}. */
export function inspect(files, sub, { size = 0, isUpdate = false } = {}) {
  const findings = [];
  const add = (level, code, text, where) => findings.push({ level, code, text, ...(where ? { where } : {}) });
  const byName = new Map(files.map((f) => [f.name, f]));

  if (size > BIG_XDC) add("warn", "size", `The .xdc is ${(size / 1024 / 1024).toFixed(1)} MB. Apps are sent in chats, so smaller is better.`);
  if (!byName.has("index.html")) add("error", "no-index", "There is no index.html at the top of the .xdc.");
  let manifest = {};
  if (byName.has("manifest.toml")) {
    manifest = parseManifest(byName.get("manifest.toml").data.toString("utf8"));
    const odd = oddManifestLines(byName.get("manifest.toml").data.toString("utf8"));
    if (odd.length) add("warn", "manifest-odd", `manifest.toml has lines the checks can't read reliably, so other software may see other values: ${odd.slice(0, 5).join(" ⏎ ")}`);
    if (manifest.source_code_url && !httpsUrl(manifest.source_code_url)) {
      const web = /^http:\/\//i.test(manifest.source_code_url);
      add(web ? "warn" : "error", "manifest-link", `source_code_url in manifest.toml is not an https link${web ? " and is ignored" : ""}: ${String(manifest.source_code_url).slice(0, 200)}`);
    }
    if (!manifest.name) add("warn", "manifest-name", "manifest.toml has no name; messengers will show the file name.");
  } else add("warn", "no-manifest", "There is no manifest.toml, so messengers show the file name as the app name.");
  const icon = ["icon.png", "icon.jpg"].find((n) => byName.has(n));
  if (!icon) add("warn", "no-icon", "There is no icon.png or icon.jpg.");
  if (manifest.source_code_url && sub.source_code_url && norm(manifest.source_code_url) !== norm(sub.source_code_url))
    add("info", "source-mismatch", `manifest.toml says the source is ${manifest.source_code_url}, the submission says ${sub.source_code_url}.`);
  if (sub.repo && manifest.source_code_url && !norm(manifest.source_code_url).includes(sub.repo.toLowerCase()))
    add("info", "source-mismatch", `manifest.toml says the source is ${manifest.source_code_url}, not ${forgeOf(sub)}/${sub.repo}.`);

  const apis = Object.fromEntries(Object.keys(APIS).map((k) => [k, []]));
  const flagged = new Map();
  const unread = [], shims = [];
  for (const f of files) {
    if (f.name === REPLACED || !isText(f.data)) continue;
    if (NOT_CODE.test(f.name)) { if (referencedAsScript(f.name, files)) unread.push(f.name); else continue; }
    const text = f.data.toString("utf8");
    if (SHIM.test(f.name)) shims.push(f.name);
    else for (const [api, re] of Object.entries(APIS)) if (re.test(text)) apis[api].push(f.name);
    for (const [code, level, label, re] of FLAGS) {
      const m = re.exec(text);
      if (!m) continue;
      const line = text.slice(0, m.index).split("\n").length;
      if (!flagged.has(code)) flagged.set(code, { level, label, where: [] });
      flagged.get(code).where.push(`${f.name}:${line}`);
    }
  }
  if (unread.length) add("warn", "odd-script", "Loads files as scripts that don't look like code by their name.", unread.slice(0, 10));
  if (shims.length) add("info", "shim-names", "Named like a development stand-in (shim, stub, mock), so its webxdc calls don't count as the app's own. The other checks do read these files.", shims.slice(0, 10));
  for (const [code, { level, label, where }] of flagged) add(level, code, label, where.slice(0, 10));
  if (apis.notify.length && !apis.sendUpdate.length) apis.notify = []; // "notify:" without updates is something else

  // what the code does, as behaviour tags, compared to what the developer claims
  const shares = apis.sendUpdate.length > 0, live = apis.joinRealtimeChannel.length > 0;
  const detected = [...(shares ? ["shared-state"] : []), ...(live ? ["realtime"] : [])];
  const claims = new Set(sub.behaviour || []);
  const needShare = NEEDS_UPDATES.filter((b) => claims.has(b));
  const needLive = NEEDS_REALTIME.filter((b) => claims.has(b));
  if (needShare.length && !shares) add("warn", "claim-share", `Claims ${needShare.join(", ")}, but the code never calls webxdc.sendUpdate.`);
  if (needLive.length && !live) add("warn", "claim-live", `Claims ${needLive.join(", ")}, but the code never calls webxdc.joinRealtimeChannel.`);
  if (SHARES_NOTHING.some((b) => claims.has(b)) && shares) add("warn", "claim-solo", "Claims to share nothing, but the code calls webxdc.sendUpdate.");
  if (shares && !needShare.length && !claims.has("multiplayer")) add("info", "unclaimed-share", "The code sends updates, but no shared behaviour is claimed.");
  if (live && !needLive.length) add("info", "unclaimed-live", "The code joins a realtime channel, but no live behaviour is claimed.");
  if (!claims.size) add("info", "no-claims", "No integration level is claimed.");
  if (apis.sendToChat.length) add("info", "sends-to-chat", "Can send files or text to the chat (review-only signal).", apis.sendToChat.slice(0, 5));
  if (apis.importFiles.length) add("info", "imports-files", "Asks the user to pick files (review-only signal).", apis.importFiles.slice(0, 5));
  if (apis.notify.length) add("info", "notifies", "Sends notifications with updates (review-only signal).", apis.notify.slice(0, 5));
  if (isUpdate) add("info", "update", "This changes an app that is already in the store.");

  return {
    findings, apis, detected, manifest, icon: icon || null,
    files: files.map((f) => ({ name: f.name, size: f.size })).sort((a, b) => a.name.localeCompare(b.name)),
    claimed: [...claims].filter((b) => b in BEHAVIOURS),
  };
}

/** Is this file the src of a <script>, or imported, somewhere in the app? */
function referencedAsScript(name, files) {
  const base = name.split("/").at(-1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<script[^>]*\\bsrc\\s*=\\s*["']?[^"'\\s>]*${base}|\\b(import|importScripts|Worker)\\b[^;\\n]{0,200}${base}["'\`]`, "i");
  return files.some((f) => /\.(html?|xhtml|svg|m?js)$/i.test(f.name) && re.test(f.data.toString("utf8")));
}

/** The listing fields an update changes, for the reviewer: [{field, before, after}]. */
export function listingChanges(before, after) {
  if (before.listed === true && after.listed === true) // file names often have the version in them
    return ["repo", "forge"].filter((k) => before[k] !== after[k]).map((field) => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return [...new Set([...FIELD_ORDER, ...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !["sha256", "version", "released_at", "claimed", "rights_confirmed"].includes(k) && !same(before[k], after[k]))
    // the release watcher moves it on with the version
    .filter((k) => !(k === "asset" && after.claimed === true && before.asset && after.asset && shapeOf(before.asset) === shapeOf(after.asset)))
    .map((field) => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
}
// who made the app, where it comes from and where money goes: an update that changes these may be a takeover
const IDENTITY = ["repo", "forge", "asset", "xdc_url", "upload", "source_code_url", "name", "author", "author_url", "donate"];

const norm = (u) => String(u).toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");

const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");

/** Minified or generated code: a diff of it says little, but that the file changed still does. */
function looksMinified(data) {
  if (data.includes(0)) return false;
  const lines = data.toString("utf8").split("\n");
  return data.length > 2000 && data.length / lines.length > 300;
}

/** Compare the files of the approved version with the new one. */
export function diffFiles(before, after) {
  const old = new Map(before.map((f) => [f.name, f]));
  const out = { added: [], removed: [], changed: [], unchanged: 0 };
  for (const f of after) {
    const o = old.get(f.name);
    old.delete(f.name);
    const info = { name: f.name, size: f.size, binary: f.data.includes(0), minified: looksMinified(f.data) };
    if (!o) out.added.push(info);
    else if (sha(o.data) !== sha(f.data)) out.changed.push({ ...info, before_size: o.size });
    else out.unchanged++;
  }
  for (const o of old.values()) out.removed.push({ name: o.name, size: o.size });
  return out;
}

/** For an update: unpack the approved version into <dir>/previous/ and write changes.json. */
async function compareWithApproved(dir, previous, files, report) {
  const add = (level, code, text) => report.findings.push({ level, code, text });
  let got;
  try {
    got = previous.xdc || await fetchXdc(previous.sub);
  } catch (e) {
    add("warn", "update-base", `The approved version could not be fetched to compare (${e.message}). Review it like a new app.`);
    return null;
  }
  const oldSha = sha(got.data);
  if (previous.sub.sha256 && previous.sub.sha256 !== oldSha) {
    add("warn", "update-base", "The approved version's file has changed since it was approved, so there is nothing trustworthy to compare with. Review it like a new app.");
    return null;
  }
  const before = readZip(got.data);
  for (const f of before) {
    const p = path.join(dir, "previous", f.name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.data);
  }
  const changes = { from: { version: got.version || previous.sub.version || null, sha256: oldSha, pinned: Boolean(previous.sub.sha256) },
    to: { version: report.version, sha256: report.sha256 }, ...diffFiles(before, files) };
  if (oldSha === report.sha256) add("info", "update", report.listing_changes.length
    ? `The .xdc is the same as the approved version; the store listing changed: ${report.listing_changes.map((c) => c.field).join(", ")}.`
    : "The .xdc and the store listing are the same as the approved version.");
  else add("info", "update", `Update from ${changes.from.version || oldSha.slice(0, 12)}: ${changes.changed.length} changed, ${changes.added.length} added, ${changes.removed.length} removed, ${changes.unchanged} unchanged file(s).`);
  fs.writeFileSync(path.join(dir, "changes.json"), JSON.stringify(changes, null, 2) + "\n");
  const licence = await checkLicenseChange(before, files, previous.sub, report.submission);
  if (licence) report.findings.push(licence);
  return changes;
}

/**
 * Where a submission comes from. The "imported": "xdcget" marker (store page not written by the developer,
 * replaces the hand-picked official listing on approval) is only trusted on the import's own pull requests:
 * an import/xdcget/<id> branch of this repository, or an update of a file that was imported before.
 * `pr` is {head_ref, same_repo} (null when checking local files), `curated` the ids
 * from curatedIds(). An app in catalog.json that isn't from the collection can't be replaced by an import either.
 * "claimed": true (the app's developer takes the page over) is trusted in the same way, on the service's own
 * submission/claim/<id>-… branches, and replaces any listing from catalog.json; the build checks that the source stays the same.
 * "listed": true (a new version of an app in catalog.json) is trusted only on the release watcher's update/<id>/<tag>
 * branches of this repository, for an app that is in catalog.json, and from the same source as before.
 */
export function provenance(id, sub, { pr = null, curated = new Map(), previous = null } = {}) {
  const findings = [];
  const fromImport = Boolean(pr && pr.same_repo && pr.head_ref === IMPORT_BRANCH + id);
  const wasImported = previous?.sub?.imported === "xdcget";
  const imported = sub.imported === "xdcget";
  if (imported && !fromImport && !wasImported)
    findings.push(pr
      ? { level: "error", code: "imported", text: `"imported": "xdcget" is set only by the xdcget import, on an ${IMPORT_BRANCH}${id} branch of this repository. Remove it.` }
      : { level: "warn", code: "imported", text: `"imported": "xdcget" can't be verified outside a pull request from the xdcget import.` });
  if (sub.listed === true) {
    if (!pr) findings.push({ level: "warn", code: "listed", text: '"listed" can\'t be verified outside a pull request from the release watcher.' });
    else if (!pr.same_repo || !pr.head_ref.startsWith(`${UPDATE_BRANCH}${id}/`))
      findings.push({ level: "error", code: "listed", text: `"listed" is set only by the release watcher, on an ${UPDATE_BRANCH}${id}/… branch of this repository. Remove it.` });
    if (!curated.has(id)) findings.push({ level: "error", code: "listed", text: `"${id}" is not an app in catalog.json, so there is no store page for this version.` });
    const old = previous?.sub;
    if (!old) findings.push({ level: "error", code: "listed", text: "The version in the store can't be read, so it isn't known where this app comes from." });
    else if (String(old.repo).toLowerCase() !== String(sub.repo).toLowerCase() || forgeOf(old) !== forgeOf(sub))
      findings.push({ level: "error", code: "listed", text: `This version comes from ${forgeOf(sub)}/${sub.repo}, the one in the store from ${forgeOf(old)}/${old.repo}.` });
    return findings;
  }
  const fromClaim = Boolean(pr && pr.same_repo && new RegExp(`^${CLAIM_BRANCH}${id}-[0-9a-f]+$`).test(pr.head_ref));
  const wasClaimed = previous?.sub?.claimed === true;
  const claimed = sub.claimed === true;
  if (claimed && !fromClaim && !wasClaimed)
    findings.push(pr
      ? { level: "error", code: "claimed", text: '"claimed" is set only by the store\'s developer pages, for people who showed there that the app is theirs. Remove it.' }
      : { level: "warn", code: "claimed", text: '"claimed" can\'t be verified outside a pull request from the store\'s developer pages.' });
  const old = previous?.sub;
  if (claimed && curated.has(id) && old?.repo && (String(old.repo).toLowerCase() !== String(sub.repo).toLowerCase() || forgeOf(old) !== forgeOf(sub)))
    findings.push({ level: "error", code: "claimed", text: `This comes from ${forgeOf(sub)}/${sub.repo}, the app in the store from ${forgeOf(old)}/${old.repo}. The store would go back to its version in catalog.json; change the source there first.` });
  if (curated.has(id) && !(claimed && (fromClaim || wasClaimed)) && !(curated.get(id) && imported && (fromImport || wasImported)))
    findings.push({ level: "error", code: "curated-id", text: `"${id}" is the id of an app listed in catalog.json. A submission would replace that app; pick another id. If the app is yours, claim it on the store's developer pages and change it there.` });
  return findings;
}

/**
 * Full check of one submission file into outDir/<id>/: submission.json, app.xdc, files/, report.json.
 * For an update, `previous` is the approved version ({sub, xdc?}) and the bundle also gets previous/ and
 * changes.json, so the reviewer sees what changed. `listing` is the store page of an app whose file holds only the
 * version ("listed"); the checks compare the app with it.
 */
export async function checkSubmission(id, sub, outDir, { isUpdate = false, otherChanges = [], xdc = null, previous = null, pr = null, curated = new Map(), listing = null } = {}) {
  const dir = path.join(outDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "submission.json"), JSON.stringify(sub, null, 2) + "\n");
  const report = { id, checked_at: new Date().toISOString(), ok: false, findings: [], submission: sub, ...(listing ? { listing } : {}) };
  const page = { ...listing, ...sub };
  const fail = (code, text) => { report.findings.push({ level: "error", code, text }); };
  for (const e of validate(sub, id, forgejoServers())) fail("format", e);
  report.findings.push(...provenance(id, sub, { pr, curated, previous }));
  if (previous?.sub) {
    report.listing_changes = listingChanges(previous.sub, sub);
    const who = report.listing_changes.filter((c) => IDENTITY.includes(c.field)).map((c) => c.field);
    if (who.length) report.findings.push({ level: "warn", code: "update-identity", text: `This update changes who the app is from or where it leads: ${who.join(", ")}. Make sure it really comes from the app's developer.` });
  } else if (isUpdate) report.findings.push({ level: "warn", code: "update-base", text: "The approved listing could not be read, so nothing is compared. Review it like a new app." });
  for (const f of otherChanges) report.findings.push({ level: "warn", code: "other-files", text: `The pull request also changes ${f}. Submissions should only add or change catalog/<id>.json.` });

  if (!report.findings.some((f) => f.level === "error")) {
    try {
      const got = xdc || await fetchXdc(sub);
      const sha256 = sha(got.data);
      // what the reviewer sees is pinned by this hash when the app is approved
      Object.assign(report, { xdc_url: got.url, version: got.version || sub.version || null, released_at: got.released_at, size: got.data.length, sha256 });
      // an update may keep the old pin; approving it pins the new file
      const keptOldPin = previous?.sub?.sha256 && sub.sha256 === previous.sub.sha256;
      // a reviewer had a look at the pinned file before this became public; nobody has seen the other one, so it isn't kept
      if (sub.sha256 && sub.sha256 !== sha256 && !keptOldPin)
        throw Object.assign(new Error("sha256"), { finding: { level: "error", code: "sha256", text: `The .xdc doesn't match the pinned sha256 (${sub.sha256.slice(0, 12)}…, got ${sha256.slice(0, 12)}…). A new version needs a new sha256 and a new review.` } });
      fs.writeFileSync(path.join(dir, "app.xdc"), got.data);
      const files = readZip(got.data);
      for (const f of files) {
        const p = path.join(dir, "files", f.name);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, f.data);
      }
      const r = inspect(files, page, { size: got.data.length, isUpdate });
      report.findings.push(...r.findings);
      if (sub.license) report.findings.push(await checkLicenseFile(sub, files));
      Object.assign(report, { apis: r.apis, detected: r.detected, claimed: r.claimed, manifest: r.manifest, icon: r.icon, files: r.files });
      if (previous) {
        const c = await compareWithApproved(dir, previous, files, report);
        if (c) report.update = { from: c.from, changed: c.changed.length, added: c.added.length, removed: c.removed.length, unchanged: c.unchanged };
      }
    } catch (e) {
      if (e.finding) report.findings.push(e.finding);
      else fail("xdc", `Could not read the app: ${e.message}`);
    }
  }
  report.ok = !report.findings.some((f) => f.level === "error");
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}
