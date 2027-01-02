#!/usr/bin/env node
// xdcget import: the apps in the official webxdc collection (webxdc.org/apps, built with xdcget) come into
// the store one by one, through the same pull requests and review as any submission. Nothing is taken over
// blindly: each app gets its own pull request with a store page prefilled from what xdcget knows (name,
// its one-line description, the source repo, README screenshots) and from our own earlier picks in
// catalog.json, and the reviewer rewrites the store page in the review UI before approving it.
//
//   node scripts/review/import-xdcget.mjs --repo owner/name [--max-open 2] [--apps id,id] [--lock file|url] [--dry-run]
//   node scripts/review/import-xdcget.mjs --licence-todo todo.md [--lock file|url]     (locally, see below)
//
// Only a few import pull requests are open at a time (--max-open), so the next one opens when one is
// merged or closed. Closing an import pull request without merging skips that app for good; name it in
// --apps to import it again. Apps without a licence file at the top of their source repository, or whose
// licence the forge doesn't recognise, are not imported: the store may only pass on what its developer
// licensed, and the checks would fail; --apps imports them anyway. They are a to-do list (ask the developers
// for a licence), but this repository is public, so CI only counts them. --licence-todo writes the list to a
// file, run it on your own computer. Apps the store's editors left out are never imported, not even with
// --apps: their ids go into the repository variable XDCGET_SKIP (comma-separated, kept out of the code and
// out of the logs on purpose). Needs GITHUB_TOKEN with contents, pull-requests and actions write.
import fs from "node:fs";
import path from "node:path";
import { CATEGORIES, TOPICS, BEHAVIOURS, LIMITS, ID_RE, LICENSE_RE, validate, toFile } from "../../site/submit/schema.js";
import { IMPORT_BRANCH, licenseFilesInRepo } from "./check.mjs";
import { DATA, forgejoServers } from "../data.mjs";

export const LOCK = "https://apps.testrun.org/xdcget-lock.json";
export const BRANCH = IMPORT_BRANCH;
export const LABEL = "xdcget-import";
const UA = { "user-agent": "xdc-store-xdcget-import" };

/** The official collection: a list of xdcget-lock.json entries, from a URL or a file. */
export async function readLock(src = LOCK) {
  if (/^https:\/\//.test(src)) {
    const res = await fetch(src, { headers: UA });
    if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(fs.readFileSync(src, "utf8"));
}

/** Where the releases live: {repo, forge?} for GitHub and the store's Forgejo servers, else null. */
export function sourceOf(url, servers = forgejoServers()) {
  const m = /^https:\/\/([a-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?(?:[#?].*)?$/.exec(url || "");
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (!["github.com", ...servers].includes(host)) return null; // other hosts: by direct link
  return { repo: `${m[2]}/${m[3]}`, ...(host === "github.com" ? {} : { forge: host }), owner: m[2], host };
}

/** xdcget descriptions: the first line is the short one, the rest (if any) the long one. */
export function splitDescription(text) {
  const [first, ...rest] = String(text || "").trim().split("\n");
  return { short: first.trim(), long: rest.join("\n").trim() };
}

function clip(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).replace(/[\s,.;:-]+$/, "")}…`;
}

/**
 * The prefilled catalog file for one xdcget entry. `pick` is our earlier hand-written entry for it in
 * catalog.json (subtitle, category, tags, behaviour), if there is one. Returns {id, sub, notes}: notes
 * say what still needs a human, for the pull request description.
 */
export function draft(entry, pick = null, screenshots = [], license = null) {
  const id = String(entry.app_id || "").toLowerCase();
  const { short, long } = splitDescription(entry.description);
  const src = sourceOf(entry.source_code_url);
  const sub = {};
  if (src) {
    sub.repo = src.repo;
    if (src.forge) sub.forge = src.forge;
  } else {
    sub.xdc_url = entry.url;
  }
  if (entry.source_code_url) sub.source_code_url = entry.source_code_url;
  // the release the official collection ships, so the review looks at the same file people get there
  if (src && entry.tag_name) sub.version = String(entry.tag_name);
  sub.name = clip(String(entry.name || id), LIMITS.name);
  if (src) {
    sub.author = src.owner;
    sub.author_url = `https://${src.host}/${src.owner}`;
  }
  sub.subtitle = clip(pick?.subtitle || short || sub.name, LIMITS.subtitle);
  sub.description = clip(long || short || sub.subtitle, LIMITS.description);
  // our picks used a few topic ids as categories (finance, wellbeing): keep them as tags
  const cat = pick?.category;
  sub.category = CATEGORIES[cat] ? cat : entry.category === "game" ? "game" : "tool";
  const tags = [...(cat && !CATEGORIES[cat] && TOPICS.includes(cat) ? [cat] : []), ...(pick?.tags || [])]
    .filter((t) => (TOPICS.includes(t) || (CATEGORIES[t] && t !== sub.category)));
  if (tags.length) sub.tags = [...new Set(tags)].slice(0, LIMITS.tags);
  const behaviour = (pick?.behaviour || []).filter((b) => b in BEHAVIOURS);
  if (behaviour.length) sub.behaviour = behaviour;
  // the licence as the forge or our pin recorded it; the reviewer checks it against the licence file
  if (license && license !== "NOASSERTION" && LICENSE_RE.test(license)) sub.license = license;
  if (screenshots.length) sub.screenshot_urls = screenshots.slice(0, LIMITS.screenshots);
  sub.imported = "xdcget";

  const notes = [];
  if (!pick?.subtitle) notes.push("The subtitle is xdcget's one-line description; write one that says what it's for.");
  if (!long) notes.push("xdcget has no long description; write one (what it does, who it's for, how it works in a chat).");
  if (!pick?.category) notes.push(`The category is a guess from xdcget's "${entry.category || "tool"}".`);
  if (!behaviour.length) notes.push("No chat behaviours yet: check them in the Test tab and pick them on the Store page.");
  if (!screenshots.length) notes.push("No README screenshots found: pick from the automatic ones.");
  if (!src) notes.push("Not on GitHub or Codeberg, so it is imported by direct link and won't update by itself.");
  if (!sub.license) notes.push("The licence couldn't be read from the repository: set its SPDX id on the Store page.");
  else notes.push(`The licence "${sub.license}" comes from the repository: check it against its licence file.`);
  const errs = validate(sub, id, forgejoServers());
  if (!ID_RE.test(id)) throw new Error(`"${id}" is not a valid app id`);
  return { id, sub, notes, errs };
}

const IMG_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img[^>]*?src=["']([^"']+)["']/gi;
const SKIP_IMG = /icon|logo|badge|banner|shields\.io|avatar|qr|button|sponsor|donate|liberapay|ko-fi|\.svg(\?|$)/i;

/** The screenshots the author shows in the README, as https links (the same rules as build_apps.py). */
export function readmeImages(text, base) {
  const out = [];
  for (const m of String(text).matchAll(IMG_RE)) {
    const src = m[1] || m[2];
    if (SKIP_IMG.test(src) || src.startsWith("data:")) continue;
    let url;
    try { url = new URL(src.replace(/^\.\//, ""), base).href; } catch { continue; }
    if (!url.startsWith("https://") || !/\.(png|jpe?g|webp|gif)$/i.test(url.split("?")[0])) continue;
    // GitHub's page links show HTML; the raw file is what the checks can fetch
    url = url.replace(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\//, "https://raw.githubusercontent.com/$1/$2/");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

async function readmeScreenshots(src) {
  if (!src) return [];
  const [owner, name] = src.repo.split("/");
  const bases = src.host === "github.com" ? [`https://raw.githubusercontent.com/${owner}/${name}/HEAD/`]
    : ["main", "master"].map((b) => `https://${src.host}/${owner}/${name}/raw/branch/${b}/`);
  for (const base of bases)
    for (const file of ["README.md", "Readme.md", "readme.md"]) {
      try {
        const res = await fetch(base + file, { headers: UA });
        if (res.ok) return readmeImages(await res.text(), base);
      } catch { /* try the next one */ }
    }
  return [];
}

/** The SPDX id that a licence file's text names, for the common licences; null when unsure. The reviewer
 * checks it on the Store page ("licence checked"), so a guess here is only a starting point. */
export function licenseFromText(text) {
  const t = String(text || "").replace(/\s+/g, " ").slice(0, 4000);
  const has = (re) => re.test(t);
  if (has(/GNU AFFERO GENERAL PUBLIC LICENSE/i) && has(/Version 3/i)) return "AGPL-3.0-or-later";
  if (has(/GNU LESSER GENERAL PUBLIC LICENSE/i)) return has(/Version 3/i) ? "LGPL-3.0-or-later" : has(/Version 2\.1/i) ? "LGPL-2.1-or-later" : null;
  if (has(/GNU GENERAL PUBLIC LICENSE/i)) return has(/Version 3/i) ? "GPL-3.0-or-later" : has(/Version 2/i) ? "GPL-2.0-or-later" : null;
  if (has(/Mozilla Public License,? (Version|v\.?) ?2\.0/i)) return "MPL-2.0";
  if (has(/Apache License,? Version 2\.0/i)) return "Apache-2.0";
  if (has(/Permission is hereby granted, free of charge/i)) return "MIT";
  if (has(/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i))
    return has(/copyright notice and this permission notice appear in all copies/i) ? "ISC" : "0BSD";
  if (has(/Redistribution and use in source and binary forms/i)) return has(/(endorse|promote) products derived/i) ? "BSD-3-Clause" : "BSD-2-Clause";
  if (has(/This is free and unencumbered software released into the public domain/i)) return "Unlicense";
  if (has(/CC0 1\.0 Universal/i)) return "CC0-1.0";
  if (has(/Attribution-ShareAlike 4\.0 International/i)) return "CC-BY-SA-4.0";
  if (has(/Attribution 4\.0 International/i)) return "CC-BY-4.0";
  return null;
}

/** The licence of a GitHub or Forgejo/Gitea repository: {license (SPDX id or null), files (licence files at the top)}. */
export async function licenseOf(src, pinned = null, root = DATA, id = null) {
  // already checked when the app was pinned (scripts/pin_apps.py --licenses): licence id and its text
  if (pinned && LICENSE_RE.test(pinned) && id && fs.existsSync(path.join(root, "licenses", `${id}.txt`))) return { license: pinned, files: [`licenses/${id}.txt`] };
  const forge = src.forge || "github.com";
  const files = await licenseFilesInRepo({ forge, repo: src.repo });
  let license = pinned && LICENSE_RE.test(pinned) ? pinned : null;
  if (!license) {
    const api = forge === "github.com" ? `https://api.github.com/repos/${src.repo}` : `https://${forge}/api/v1/repos/${src.repo}`;
    try {
      const res = await fetch(api, { headers: { ...UA, accept: "application/json",
        ...(forge === "github.com" && process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) } });
      const info = res.ok ? await res.json() : {};
      // GitHub: license.spdx_id ("NOASSERTION" when it can't tell); Forgejo: a list of SPDX ids
      const ids = [info.license?.spdx_id, ...(Array.isArray(info.licenses) ? info.licenses : [])].filter((x) => x && x !== "NOASSERTION");
      if (ids.length === 1 && LICENSE_RE.test(ids[0])) license = ids[0];
    } catch { /* the reviewer sets it */ }
  }
  if (!license && files.length) {
    // the forge didn't name it (Forgejo often doesn't, nor GitHub for several files): read the files themselves,
    // e.g. LICENSE-CODE.txt + LICENSE-ASSETS.txt gives "MIT AND CC-BY-4.0"
    const [owner, name] = src.repo.split("/");
    const found = [];
    for (const file of files.slice(0, 4)) {
      const url = forge === "github.com" ? `https://raw.githubusercontent.com/${owner}/${name}/HEAD/${file}`
        : `https://${forge}/api/v1/repos/${owner}/${name}/raw/${encodeURIComponent(file)}`; // default branch
      try {
        const res = await fetch(url, { headers: UA });
        const id = res.ok ? licenseFromText(await res.text()) : null;
        if (id && !found.includes(id)) found.push(id);
      } catch { /* the reviewer sets it */ }
    }
    if (found.length) license = found.join(" AND ");
  }
  return { license, files };
}

/** What the store already has: ids in catalog/, and source repos of reviewed apps and hand-picked ones. */
export function existing(root = DATA) {
  const ids = new Set(), repos = new Set();
  const dir = path.join(root, "catalog");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".json")) : []) {
    let sub = null;
    try { sub = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { /* a broken file is the checks' business */ }
    if (sub?.listed === true) continue; // only a newer version of a hand-picked app: its store page still can be imported
    ids.add(f.slice(0, -5));
    try {
      if (sub.repo) repos.add(`${sub.forge || "github.com"}/${sub.repo}`.toLowerCase());
    } catch { /* a broken file is the checks' business */ }
  }
  const picks = new Map();
  let pins = {};
  try { pins = JSON.parse(fs.readFileSync(path.join(root, "pins.json"), "utf8")); } catch { /* no pins yet */ }
  const old = JSON.parse(fs.readFileSync(path.join(root, "catalog.json"), "utf8")).apps || [];
  for (const a of old) {
    if (a.xdcget) picks.set(String(a.xdcget).toLowerCase(), a); // hand-picked from the collection: imported again, prefilled from the pick
    else if (a.repo) repos.add(`${a.forge || "github.com"}/${a.repo}`.toLowerCase());
  }
  return { ids, repos, picks, pins };
}

/**
 * Which entries to import next, newest first: not in the store yet and never imported before (an open,
 * merged or closed import pull request), except those named in `force`.
 */
export function candidates(lock, { ids, repos }, branches = new Set(), force = [], skip = new Set()) {
  const out = [];
  for (const e of [...lock].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))) {
    const id = String(e.app_id || "").toLowerCase();
    if (!ID_RE.test(id) || skip.has(id)) continue;
    if (force.length) { if (force.includes(id)) out.push(e); continue; }
    const src = sourceOf(e.source_code_url);
    if (ids.has(id) || branches.has(BRANCH + id)) continue;
    if (src && repos.has(`${src.forge || "github.com"}/${src.repo}`.toLowerCase())) continue;
    out.push(e);
  }
  return out;
}

/** Import pull requests: an import/xdcget/<id> branch of this repository (a fork's branch of that name isn't one). */
export function importPulls(pulls, repo) {
  const own = String(repo || "").toLowerCase();
  return pulls.filter((p) => p.head?.ref?.startsWith(BRANCH) && String(p.head.repo?.full_name || "").toLowerCase() === own);
}

/** The ids in XDCGET_SKIP: apps the store's editors left out. */
export const parseSkip = (text) => new Set(String(text || "").split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean));

/** The licence to-do list as Markdown, for asking developers. Not for the public repository or its logs. */
export function todoMarkdown(unlicensed, { picks = new Map(), repos = new Set() } = {}) {
  // in the store: hand-picked from the collection, or listed under its own repo (catalog.json or catalog/)
  const listed = (e) => {
    const src = sourceOf(e.source_code_url);
    return picks.has(String(e.app_id).toLowerCase()) || (src && repos.has(`${src.forge || "github.com"}/${src.repo}`.toLowerCase()));
  };
  const inStore = unlicensed.filter(listed);
  const line = (e) => `- [ ] **${e.name}** (\`${e.app_id}\`): ${e.why}. ${e.source_code_url}`;
  return ["# Apps without a licence the store can rely on", "",
    `${unlicensed.length} apps of the official collection. Ask their developers to add a licence file; then the import picks them up.`, "",
    `## Already in the store (${inStore.length})`, "", ...inStore.map(line), "",
    `## Not in the store (${unlicensed.length - inStore.length})`, "", ...unlicensed.filter((e) => !inStore.includes(e)).map(line), ""].join("\n");
}

export function prBody(entry, d) {
  const lines = [
    `**${d.sub.name}** from the official webxdc collection ([webxdc.org/apps](https://webxdc.org/apps/), built with xdcget), `
      + `release \`${entry.tag_name || "?"}\`${entry.source_code_url ? ` of ${entry.source_code_url}` : ""}.`,
    "",
    "Opened by the xdcget import. The developer didn't write this store page: it is prefilled from xdcget "
      + "and our earlier picks, so it needs a real review. In the review UI, the **Store page** tab shows what "
      + "is missing and has the AI's draft; your edits land with the approval.",
    "",
    "What still needs a human:",
    ...d.notes.map((n) => `- [ ] ${n}`),
    "- [ ] Test it with two members and check the behaviours.",
    "",
    "Close this pull request without merging to leave the app out; the import then skips it.",
  ];
  return lines.join("\n");
}

async function main() {
  const arg = (k, def) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : def);
  const repo = arg("--repo", process.env.GITHUB_REPOSITORY);
  const dry = process.argv.includes("--dry-run");
  const maxOpen = Number(arg("--max-open", "2"));
  const force = (arg("--apps", "") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const token = process.env.GITHUB_TOKEN;
  const gh = async (method, url, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${url}`, { method, headers: { accept: "application/vnd.github+json",
      ...UA, authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  };
  const allPulls = async (state) => {
    const out = [];
    for (let page = 1; ; page++) {
      const list = await gh("GET", `pulls?state=${state}&per_page=100&page=${page}`);
      out.push(...list);
      if (list.length < 100) return out;
    }
  };

  const lock = await readLock(arg("--lock", process.env.XDCGET_LOCK || LOCK));
  const have = existing();
  const skip = parseSkip(process.env.XDCGET_SKIP);
  const todoFile = arg("--licence-todo", null);
  if (todoFile) {
    // every app of the collection the store could import, checked for a licence; written to a local file only
    const unlicensed = [];
    for (const entry of candidates(lock, { ids: new Set(), repos: new Set() }, new Set(), [], skip)) {
      const src = sourceOf(entry.source_code_url);
      if (!src) continue;
      try {
        const lic = await licenseOf(src, have.pins[entry.app_id]?.license, DATA, entry.app_id);
        const why = !lic.files.length ? "no licence file at the top of the repository" : !lic.license ? `the forge doesn't recognise the licence in ${lic.files.join(", ")}` : null;
        if (why) unlicensed.push({ ...entry, why });
      } catch (e) {
        unlicensed.push({ ...entry, why: `couldn't be checked (${e.message})` });
      }
    }
    fs.writeFileSync(todoFile, todoMarkdown(unlicensed, have));
    console.log(`${unlicensed.length} apps without a usable licence, written to ${todoFile}`);
    if (unlicensed.some((e) => /HTTP (401|403|429)/.test(e.why)))
      console.log(`Some lookups were refused (rate limit).${process.env.GITHUB_TOKEN ? " Try again later." : " Run again with a token: GITHUB_TOKEN=$(gh auth token) node …"}`);
    return;
  }
  const pulls = dry || !token ? [] : await allPulls("all");
  const imports = importPulls(pulls, repo);
  const open = imports.filter((p) => p.state === "open");
  const todo = candidates(lock, have, new Set(imports.map((p) => p.head.ref)), force, skip);
  const room = force.length ? force.length : Math.max(0, maxOpen - open.length);
  console.log(`${lock.length} apps in the collection, ${todo.length} to import, ${open.length} import(s) open, opening up to ${room}`);
  if (!room) return;
  const base = dry ? "main" : (await gh("GET", "")).default_branch;
  if (!dry) await gh("POST", "labels", { name: LABEL, color: "5319e7", description: "An app from the official webxdc collection, imported for review" }).catch(() => {});

  const unlicensed = [];
  let opened = 0;
  for (const entry of todo) {
    if (opened >= room) break;
    const src = sourceOf(entry.source_code_url);
    let lic = { license: null, files: [] };
    if (src) {
      try {
        lic = await licenseOf(src, have.pins[entry.app_id]?.license, DATA, entry.app_id);
      } catch (e) {
        console.warn(`${entry.app_id}: the repository couldn't be read (${e.message}); the checks will look again`);
        lic.files = ["?"];
      }
    }
    const why = !lic.files.length ? "no licence file at the top of the repository"
      : !lic.license && lic.files[0] !== "?" ? `the licence in ${lic.files.join(", ")} isn't recognised by the forge` : null;
    if (why && !force.includes(String(entry.app_id).toLowerCase())) {
      unlicensed.push({ ...entry, why }); // not logged by name: the logs of a public repository are public
      continue;
    }
    opened++;
    const d = draft(entry, have.picks.get(String(entry.app_id || "").toLowerCase()), await readmeScreenshots(src), lic.license);
    if (d.errs.length) console.warn(`${d.id}: the prefilled file has problems the reviewer must fix: ${d.errs.join(" ")}`);
    const title = `Import ${d.sub.name} from the webxdc collection`;
    if (dry) { console.log(`${d.id}: would open "${title}"\n${toFile(d.sub)}`); continue; }
    const branch = BRANCH + d.id;
    const stale = open.find((p) => p.head.ref === branch);
    if (stale) { console.log(`${d.id}: already open as #${stale.number}`); continue; }
    const head = await gh("GET", `git/ref/heads/${base}`);
    const commit = await gh("GET", `git/commits/${head.object.sha}`);
    const tree = await gh("POST", "git/trees", { base_tree: commit.tree.sha,
      tree: [{ path: `catalog/${d.id}.json`, mode: "100644", type: "blob", content: toFile(d.sub) }] });
    const next = await gh("POST", "git/commits", { message: title, tree: tree.sha, parents: [head.object.sha] });
    // a forced re-import reuses the branch name of the closed pull request
    await gh("POST", "git/refs", { ref: `refs/heads/${branch}`, sha: next.sha })
      .catch(() => gh("PATCH", `git/refs/heads/${branch}`, { sha: next.sha, force: true }));
    const pr = await gh("POST", "pulls", { title, head: branch, base, body: prBody(entry, d) });
    await gh("POST", `issues/${pr.number}/labels`, { labels: [LABEL] }).catch((e) => console.warn(`label: ${e.message}`));
    // pull requests opened with the workflow token don't start workflows by themselves
    await gh("POST", "actions/workflows/submission.yml/dispatches", { ref: base, inputs: { pr: String(pr.number) } });
    console.log(`${d.id}: opened #${pr.number}`);
  }
  if (unlicensed.length) {
    const msg = `${unlicensed.length} app(s) skipped this run: no licence file or no recognised licence. `
      + "For the list, run locally: node scripts/review/import-xdcget.mjs --licence-todo licence-todo.md";
    console.log(msg);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${msg}\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
