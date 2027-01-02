#!/usr/bin/env node
// Release watcher: apps that come from releases on GitHub or one of the store's Forgejo servers update by themselves. For every app in
// the store that is pinned to a release, look for a newer one with an .xdc. For each, open a pull request that
// moves the app to the new tag and start the submission checks on it, so it reaches the store through the usual
// (quick) update review.
//
//   node scripts/review/watch-releases.mjs --repo owner/name [--max-new 5] [--dry-run]
//
// Two kinds of apps: approved submissions in catalog/ (`repo` + `version`), and the hand-picked apps in catalog.json.
// For those the pull request adds catalog/<id>.json with only the new version ("listed": true, see listed.mjs).
//
// Apps from a direct link or an upload can't be watched; their developers send updates themselves.
// One update pull request per app at a time: while one is open, newer releases wait for the next run
// after it is merged or closed. Closing one without merging skips that version for good. At most --max-new are
// opened per run, the longest waiting releases first. Exits with an error if apps couldn't be checked, so a broken watcher
// gets noticed, but only after everything else is done. Needs GITHUB_TOKEN with contents, pull-requests and actions write.
import fs from "node:fs";
import path from "node:path";
import { releasesOf, pickRelease, shapeOf, UPDATE_BRANCH } from "./check.mjs";
import { appIdOf, listedApps } from "./listed.mjs";
import { LISTED_FIELDS } from "../../site/submit/schema.js";
import { plain } from "./ai-comment.mjs";
import { DATA } from "../data.mjs";

/** The approved submissions to check: release-based ones in catalog/. */
export function watched(dir = path.join(DATA, "catalog")) {
  const out = [];
  let picks = [];
  try { picks = JSON.parse(fs.readFileSync(path.join(dir, "../catalog.json"), "utf8")).apps || []; } catch { /* none */ }
  const byName = new Set(picks.filter((i) => i.asset).map((i) => appIdOf(i).toLowerCase()));
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    let sub;
    try { sub = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    if (sub?.listed === true) continue; // the version of an app in catalog.json, see watchedListed
    if (typeof sub?.repo === "string" && typeof sub.version === "string") out.push({ id: f.slice(0, -5), name: sub.name, sub, exact: byName.has(f.slice(0, -5)) });
  }
  return out;
}

/** The hand-picked apps to check. `exact`: only a file of exactly this name is this app (several apps in one release). */
export const watchedListed = (root = DATA) => listedApps(root).filter((a) => a.sub)
  .map(({ id, name, sub, item }) => ({ id, name, sub, exact: Boolean(item.asset) }));

const time = (t) => Date.parse(t || "") || 0;
// for forges where the developer didn't tick "pre-release"
const isPre = (r) => Boolean(r.prerelease) || /[-_.\d](alpha|beta|rc|dev|nightly|preview)[-_.]?\d*$/i.test(r.tag);

/** The .xdc of a release that belongs to a listed app: the only one, or the one named like the current one apart from the version. */
export function assetLike(rel, current, exact = false) {
  const xdcs = rel.assets.filter((a) => a.name.endsWith(".xdc"));
  const same = xdcs.find((a) => a.name === current);
  if (same || exact) return same || null;
  if (xdcs.length === 1) return xdcs[0];
  const alike = xdcs.filter((a) => shapeOf(a.name) === shapeOf(current));
  return alike.length === 1 ? alike[0] : null;
}

/**
 * The newest release an app could move to, or null: {rel, asset}. Newer means published later than the current
 * one, so a re-published or older tag is never offered. Pre-releases only count for apps that are on one.
 */
export function newerRelease({ sub, exact }, releases) {
  const current = releases.find((r) => r.tag === sub.version);
  const since = time(current?.published_at || sub.released_at);
  const onPre = current ? isPre(current) : isPre({ tag: sub.version });
  const usable = releases.filter((r) => !r.draft && (onPre || !isPre(r)))
    .sort((a, b) => time(b.published_at) - time(a.published_at)); // stable: keeps the forge's order without dates
  for (const rel of usable) {
    if (rel.tag === sub.version) return null; // nothing usable is newer
    if (since && time(rel.published_at) <= since) return null;
    const asset = sub.listed || (sub.claimed && sub.asset) ? assetLike(rel, sub.asset, exact) : pickRelease({ asset: sub.asset }, [rel])?.asset;
    if (asset) return { rel, asset };
    if (rel.assets.some((a) => a.name.endsWith(".xdc"))) console.warn(`${sub.repo}: none of the .xdc files of ${rel.tag} looks like ${sub.asset}; update this app by hand`);
  }
  return null;
}

/** Which apps have a newer release than the one they are pinned to: {found: [{id, name, sub, tag, asset, released_at}], failed: [id]}. */
export async function findUpdates(apps, releases = releasesOf) {
  const found = [], failed = [];
  const todo = [...apps];
  const worker = async () => {
    for (let app; (app = todo.shift());) {
      try {
        const newest = newerRelease(app, await releases(app.sub));
        if (newest) found.push({ id: app.id, name: app.name || app.id, sub: app.sub, tag: newest.rel.tag, asset: newest.asset.name, released_at: newest.rel.published_at || null });
      } catch (e) {
        failed.push(app.id);
        console.warn(`${app.id}: ${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker)); // a few at a time, to be gentle with the forges
  found.sort((a, b) => time(a.released_at) - time(b.released_at) || a.id.localeCompare(b.id)); // who waits longest goes first
  return { found, failed };
}

/** The catalog file with the new tag. The old sha256 stays until the review approves the new file, which also writes its date down. */
export function bumped({ sub, tag, asset, released_at }) {
  if (!sub.listed) {
    const { released_at: old, ...rest } = sub;
    return JSON.stringify({ ...rest, version: tag, ...(sub.claimed && sub.asset ? { asset } : {}) }, null, 2) + "\n";
  }
  const next = { ...sub, version: tag, asset, released_at };
  return JSON.stringify(Object.fromEntries(LISTED_FIELDS.filter((k) => next[k]).map((k) => [k, next[k]])), null, 2) + "\n";
}

const slug = (tag) => tag.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "release";
/** The branch of an update: one per app and version, so a closed pull request tells that this version was turned down. */
export const branchOf = (u) => `${UPDATE_BRANCH}${u.id}/${slug(u.tag)}`;

/** What to open now. `pulls` are all pull requests of this repository, `room` how many may be opened. */
export function plan(updates, pulls, repo, room) {
  const own = pulls.filter((p) => p.head?.repo?.full_name?.toLowerCase() === String(repo).toLowerCase());
  const open = [], notes = [];
  for (const u of updates) {
    const busy = own.find((p) => p.state === "open" && (p.head.ref.startsWith(`${UPDATE_BRANCH}${u.id}/`) || p.head.ref === `import/xdcget/${u.id}`
      || new RegExp(`^submission/(claim/)?${u.id}-[0-9a-f]+$`).test(p.head.ref)));
    const before = own.find((p) => p.state !== "open" && p.head.ref === branchOf(u));
    if (busy) notes.push(`${u.id}: ${u.tag} waits, #${busy.number} is open`);
    else if (before) notes.push(`${u.id}: ${u.tag} skipped, #${before.number} was closed`);
    else if (open.length >= room) notes.push(`${u.id}: ${u.tag} waits for the next run`);
    else open.push(u);
  }
  return { open, notes };
}

async function main() {
  const arg = (k, def) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : def);
  const repo = arg("--repo", process.env.GITHUB_REPOSITORY);
  const room = Number(arg("--max-new", "") || 5);
  const dry = process.argv.includes("--dry-run");
  const token = process.env.GITHUB_TOKEN;
  const gh = async (method, url, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${url && `/${url}`}`, { method, headers: { accept: "application/vnd.github+json",
      "user-agent": "xdc-store-release-watch", authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  };

  const apps = [...watched(), ...watchedListed()];
  const { found, failed } = await findUpdates(apps);
  console.log(`${apps.length} apps checked, ${found.length} with a newer release, ${failed.length} could not be checked`);
  const pulls = [];
  for (let page = 1; !dry && found.length; page++) {
    const list = await gh("GET", `pulls?state=all&per_page=100&page=${page}`);
    pulls.push(...list);
    if (list.length < 100) break;
  }
  const { open, notes } = plan(found, pulls, repo, room);
  for (const n of notes) console.log(n);
  const base = dry || !open.length ? null : (await gh("GET", "")).default_branch;
  const broken = [];
  for (const u of open) {
    const title = `Update ${u.name} to ${u.tag}`;
    if (dry) { console.log(`${u.id}: would open "${title}" (now ${u.sub.version})\n${bumped(u)}`); continue; }
    try {
      const head = await gh("GET", `git/ref/heads/${base}`);
      const commit = await gh("GET", `git/commits/${head.object.sha}`);
      const tree = await gh("POST", "git/trees", { base_tree: commit.tree.sha,
        tree: [{ path: `catalog/${u.id}.json`, mode: "100644", type: "blob", content: bumped(u) }] });
      const next = await gh("POST", "git/commits", { message: title, tree: tree.sha, parents: [head.object.sha] });
      const branch = branchOf(u);
      // the branch is there already if an earlier run stopped halfway; no pull request uses it (plan)
      await gh("POST", "git/refs", { ref: `refs/heads/${branch}`, sha: next.sha })
        .catch(() => gh("PATCH", `git/refs/heads/${branch}`, { sha: next.sha, force: true }));
      const pr = await gh("POST", "pulls", { title, head: branch, base,
        // the tag and the rest come from the app's repository and catalog file: plain text only (no mentions, links, HTML)
        body: `A new release of ${plain(u.sub.repo, 100)}${u.sub.forge ? ` on ${plain(u.sub.forge, 100)}` : ""}: **${plain(u.tag, 100)}** (the store has ${plain(u.sub.version, 100)}).\n\n` +
          "Opened by the release watcher. The checks compare it with the approved version; approving it in the review UI pins the new file. " +
          "Close this pull request without merging to skip this version." });
      // pull requests opened with the workflow token don't start workflows by themselves
      await gh("POST", "actions/workflows/submission.yml/dispatches", { ref: base, inputs: { pr: String(pr.number) } });
      console.log(`${u.id}: opened #${pr.number} for ${u.tag}`);
    } catch (e) {
      broken.push(u.id);
      console.warn(`::error::${u.id}: the update to ${plain(u.tag, 60)} could not be opened completely: ${e.message}`);
    }
  }
  if (failed.length) console.warn(`::warning::could not be checked: ${failed.join(", ")}`);
  // a few unreachable repositories are normal; many mean that the watcher itself is broken
  if (broken.length || failed.length > Math.max(5, apps.length / 10)) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
