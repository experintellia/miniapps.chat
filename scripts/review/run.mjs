#!/usr/bin/env node
// Submission pipeline, step 1 of 2: check every app a pull request adds or changes and write a review
// bundle that the reviewer UI (server/) shows: per app the unpacked files, report.json and screenshot
// candidates. No AI and no secrets here; step 2 (ai-run.mjs) adds the AI report and AI screenshots.
//
//   node scripts/review/run.mjs --out review-out catalog/my-app.json ...      # local files
//   node scripts/review/run.mjs --out review-out --pr 12 --repo owner/name     # a pull request (CI)
//   ... --pr 12 --repo owner/name --sha <commit>   # only if the pull request is still at that commit
//
// In PR mode only the submission files are read from the pull request, as data. No code from the pull
// request runs here, except the submitted app itself inside headless Chromium without network (harness.mjs).
// GITHUB_TOKEN avoids API rate limits. The repository can be on GitHub or on a Forgejo server (forge.mjs).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { checkSubmission, curatedIds, MAX_XDC, readCapped } from "./check.mjs";
import { listedApps, pinnedFile, storePage, takenOver } from "./listed.mjs";
import { baseShots } from "./shots.mjs";
import { changedFiles, pullRequest, readFile } from "./forge.mjs";
import { launchOptions } from "./harness.mjs";
import { checkApp, noteResult } from "../check-polished.mjs";
import { DATA } from "../data.mjs";

const CATALOG_FILE = /^catalog\/([^/]+)\.json$/;
const CATALOG_XDC = /^catalog\/([^/]+)\.xdc$/;

function args(argv) {
  const a = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") a.out = argv[++i];
    else if (argv[i] === "--pr") a.pr = Number(argv[++i]);
    else if (argv[i] === "--repo") a.repo = argv[++i];
    else if (argv[i] === "--sha") a.sha = argv[++i]; // the commit the event was about (CI)
    else if (argv[i] === "--no-shots") a.noShots = true;
    else if (argv[i] === "--xdc") a.xdc = argv[++i]; // local testing: use this file instead of downloading
    else if (argv[i] === "--previous") a.previous = argv[++i]; // local testing: the approved version's json (an .xdc beside it is used)
    else a.files.push(argv[i]);
  }
  if (!a.out) throw new Error("--out is required");
  return a;
}

/** A changed file's content. It has to be what the merge would add: for a link to another file, the API returns that file. */
async function readChanged(repo, f, ref) {
  const data = await readFile(repo, f.filename, ref);
  if (f.sha && crypto.createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex") !== f.sha) throw new Error(`${f.filename} is not a plain file`);
  return data;
}

/** [{id, sub, status, raw}] plus the other changed files, from a pull request. */
async function fromPr(repo, pr, sha) {
  const info = await pullRequest(repo, pr);
  // a run for one commit (an ai-review label covers the commit it was added at) must not check a later push
  if (sha && info.head.sha !== sha) throw new Error(`pull request #${pr} moved from ${sha} to ${info.head.sha} since this run was started; not checking it`);
  // the list of changes is relative to the base branch, so on any other one it isn't all that would be merged
  const store = info.base.repo.default_branch;
  if (info.base.ref !== store) throw new Error(`pull request #${pr} goes to the branch ${info.base.ref}; submissions go to ${store}`);
  const files = await changedFiles(repo, pr);
  const subs = [], other = [], removed = [];
  const uploads = new Set(files.filter((f) => CATALOG_XDC.test(f.filename) && f.status !== "removed").map((f) => f.filename.match(CATALOG_XDC)[1]));
  // a rename also takes the old file away, which the merge would do without anyone noticing
  for (const old of files.filter((f) => f.status === "renamed").map((f) => f.previous_filename)) {
    const m = old.match(CATALOG_FILE);
    if (m) removed.push(m[1]);
    else if (!CATALOG_XDC.test(old)) other.push(old);
  }
  for (const f of files) {
    if (CATALOG_XDC.test(f.filename) || f.filename === "catalog/README.md") continue;
    const m = f.filename.match(CATALOG_FILE);
    if (!m) { other.push(f.filename); continue; }
    if (f.status === "removed") { removed.push(m[1]); continue; }
    const raw = (await readChanged(repo, f, info.head.sha)).toString("utf8");
    // an uploaded app: the .xdc sits next to the file (changed in this PR, or already on the base branch)
    let xdc = null;
    if (/"upload"\s*:\s*true/.test(raw)) {
      try {
        const beside = `catalog/${m[1]}.xdc`;
        const data = await readChanged(repo, files.find((x) => x.filename === beside) || { filename: beside }, info.head.sha);
        xdc = { data, url: `catalog/${m[1]}.xdc${uploads.has(m[1]) ? "" : " (unchanged)"}` };
      } catch { /* reported as missing by the check */ }
    }
    // an update: the approved version on the base branch, to compare with
    let previous = null;
    if (f.status !== "added") {
      try {
        const old = JSON.parse((await readFile(repo, f.filename, info.base.sha)).toString("utf8"));
        previous = { sub: old, xdc: null };
        if (old.upload) {
          const data = await readFile(repo, `catalog/${m[1]}.xdc`, info.base.sha);
          previous.xdc = { data, url: `catalog/${m[1]}.xdc (approved)` };
        }
      } catch { /* not readable: reviewed like a new app */ }
    }
    const unused = !xdc && uploads.has(m[1]);
    subs.push({ id: m[1], raw, xdc, unused, isUpdate: f.status !== "added", previous });
  }
  // an .xdc taken away (or renamed) from an app that isn't part of this submission
  for (const f of files) {
    const gone = f.status === "removed" ? f.filename : f.status === "renamed" ? f.previous_filename : "";
    const m = gone.match(CATALOG_XDC);
    if (m && !subs.some((x) => x.id === m[1]) && !removed.includes(m[1])) other.push(`${gone} (removed)`);
  }
  // an .xdc changed without its .json is still a change to review
  for (const id of uploads) if (!subs.some((x) => x.id === id) && !removed.includes(id)) other.push(`catalog/${id}.xdc (without catalog/${id}.json)`);
  return { head_sha: info.head.sha, title: info.title, author: info.user.login, author_association: info.author_association,
    same_repo: info.head.repo?.full_name?.toLowerCase() === String(repo).toLowerCase(), head_ref: info.head.ref, subs, other, removed };
}

function fromFiles(files, prev) {
  return { subs: files.map((f) => {
    const id = path.basename(f, ".json");
    const beside = f.replace(/\.json$/, ".xdc");
    const xdc = fs.existsSync(beside) ? { data: fs.readFileSync(beside), url: path.basename(beside) } : null;
    return { id, raw: fs.readFileSync(f, "utf8"), xdc, isUpdate: Boolean(prev), previous: prev };
  }), other: [], removed: [] };
}

function previousFromFile(file) {
  if (!file) return null;
  const beside = file.replace(/\.json$/, ".xdc");
  return { sub: JSON.parse(fs.readFileSync(file, "utf8")),
    xdc: fs.existsSync(beside) ? { data: fs.readFileSync(beside), url: path.basename(beside) } : null };
}

const a = args(process.argv.slice(2));
const src = a.pr ? await fromPr(a.repo || process.env.GITHUB_REPOSITORY, a.pr, a.sha) : fromFiles(a.files, previousFromFile(a.previous));
fs.mkdirSync(a.out, { recursive: true });

let browser = null;
if (!a.noShots && src.subs.length) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  browser = await chromium.launch(launchOptions());
}
// the ids of the apps in catalog.json, from the base branch this runs on
const curated = curatedIds(JSON.parse(fs.readFileSync(path.join(DATA, "catalog.json"), "utf8")));
const pr = a.pr ? { head_ref: src.head_ref, same_repo: src.same_repo } : null;
const apps = [];
for (const s of src.subs) {
  let sub;
  try { sub = JSON.parse(s.raw); } catch (e) { sub = { _unparsable: s.raw.slice(0, 2000) }; }
  // a new version of an app in catalog.json: its store page is there, and the first time its version is in pins.json
  let listing = null;
  if (sub.listed === true) {
    const app = listedApps().find((x) => x.id === s.id);
    s.isUpdate = true;
    if (app) {
      listing = storePage(app);
      if (!s.previous && app.sub) s.previous = { sub: app.sub, xdc: await pinnedFile(app, download) };
    }
  }
  // the developer takes the page over from catalog.json: compared with what the store shows now
  if (sub.claimed === true && (!s.previous || s.previous.sub.listed === true)) {
    const app = listedApps().find((x) => x.id === s.id);
    const before = takenOver(app, s.previous?.sub);
    if (before) {
      const moved = before.sub.version !== app.pin.version;
      s.isUpdate = true;
      s.previous = { ...before, xdc: moved ? null : await pinnedFile(app, download) };
    }
  }
  const report = sub._unparsable !== undefined
    ? writeBroken(a.out, s.id)
    : await checkSubmission(s.id, sub, a.out, { isUpdate: s.isUpdate, otherChanges: src.other,
        xdc: a.xdc ? { data: fs.readFileSync(a.xdc), url: `file:${path.basename(a.xdc)}` } : s.xdc, previous: s.previous, pr, curated, listing });
  const dir = path.join(a.out, s.id);
  if (s.unused) {
    report.ok = false;
    report.findings.push({ level: "error", code: "xdc", text: `The pull request also has catalog/${s.id}.xdc, which the submission doesn't use or which can't be read. Remove it.` });
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  }
  const shots = browser && report.files ? await baseShots(browser, dir) : { shots: [], notes: ["no screenshots"] };
  if (browser && report.files) fs.writeFileSync(path.join(dir, "polished.json"), JSON.stringify(await polishedChecks(browser, dir, s.id, report), null, 2) + "\n");
  apps.push({ id: s.id, ok: report.ok, update: s.isUpdate, errors: report.findings.filter((f) => f.level === "error").length,
    warnings: report.findings.filter((f) => f.level === "warn").length, ai_risk: null, screenshots: shots.shots.length,
    sha256: report.sha256 || null, version: report.version || null, update_from: report.update?.from || null });
  console.log(`${s.id}: ${report.ok ? "ok" : "problems"}, ${apps.at(-1).warnings} warnings, ${shots.shots.length} screenshots`);
}
await browser?.close();

const index = { pr: a.pr || null, head_sha: src.head_sha || null, title: src.title || null, author: src.author || null,
  author_association: src.author_association || null, same_repo: src.same_repo ?? null,
  created_at: new Date().toISOString(), apps, removed: src.removed, other_changes: src.other, ai: null };
fs.writeFileSync(path.join(a.out, "index.json"), JSON.stringify(index, null, 2) + "\n");
fs.writeFileSync(path.join(a.out, "summary.md"), summary(index));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(index));
if (!src.subs.length && !src.removed.length) console.log("no submission files in this change");
// a failed check is a result for the reviewer, not a crash: exit non-zero so the PR shows it
process.exitCode = apps.every((x) => x.ok) ? 0 : 1;

async function download(url) {
  const res = await fetch(url, { headers: { "user-agent": "xdc-store-review" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return readCapped(res, MAX_XDC);
}

/**
 * For the Polished tab of the review UI: the automatic checks of the badge, the record of an earlier review
 * (polished/<id>.json) and the app's result in reviews.json. Only a help for the reviewer, so it never fails the
 * submission; an app that hangs is given up on.
 */
async function polishedChecks(browser, dir, id, report) {
  const read = (file) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8")); } catch { return null; } };
  const out = { results: {}, errors: [], previous: read(`polished/${id}.json`), listed: read("reviews.json")?.apps?.[id]?.result ?? null };
  let timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("the app took too long")), 90_000); });
    Object.assign(out, await Promise.race([checkApp(browser, path.join(dir, "files"), report.size), late]));
  } catch (e) {
    out.problem = String(e.message || e).split("\n")[0];
  } finally {
    clearTimeout(timer);
  }
  Object.assign(out.results, noteResult({ ...report.listing, ...report.submission }));
  return out;
}

function writeBroken(out, id) {
  const dir = path.join(out, id);
  fs.mkdirSync(dir, { recursive: true });
  const report = { id, ok: false, findings: [{ level: "error", code: "json", text: `catalog/${id}.json is not valid JSON.` }], submission: {} };
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

function summary(ix) {
  const lines = ["## Submission checks", ""];
  if (!ix.apps.length) lines.push("No app submissions (catalog/*.json) in this change.");
  for (const x of ix.apps) {
    lines.push(`- **${x.id}**${x.update ? ` (update${x.update_from?.version ? ` from ${x.update_from.version}` : ""})` : ""}: ${x.ok ? "✅ checks passed" : `❌ ${x.errors} problem(s)`}, ${x.warnings} warning(s), ${x.screenshots} screenshot candidate(s)`);
  }
  for (const id of ix.removed) lines.push(`- **${id}**: ⚠️ removed from the catalog (can't be approved in the review UI)`);
  if (ix.other_changes.length) lines.push("", `⚠️ Also changes: ${ix.other_changes.join(", ")}`);
  lines.push("", "A reviewer opens this pull request in the store's review UI to test the app and approve it.", "");
  return lines.join("\n");
}
