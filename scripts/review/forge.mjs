#!/usr/bin/env node
// The forge the data repository is on, as the submission checks see it: GitHub, or a Forgejo server. Both
// name their API in GITHUB_API_URL when a workflow runs; anywhere else it is GitHub.
//
// GitHub's workflow uses the gh tool for its last steps. Forgejo's (docs/forgejo/submission.yml) calls this file:
//
//   node scripts/review/forge.mjs previous --pr 12 --out review-prev     # the last AI bundle, to reuse
//   node scripts/review/forge.mjs comment --pr 12 --file ai-comment.md   # post or update the AI report
//
// with GITHUB_TOKEN and GITHUB_REPOSITORY set.
import fs from "node:fs";
import path from "node:path";
import { readZip } from "./zip.mjs";

const UA = "xdc-store-review";
const GITHUB = "https://api.github.com";
const api = (env = process.env) => (env.GITHUB_API_URL || GITHUB).replace(/\/+$/, "");

/** Is the data repository on a Forgejo server? (GitHub Enterprise ends in /api/v3.) */
export const onForgejo = (env = process.env) => api(env).endsWith("/api/v1");

/**
 * The token for reading apps' releases and repositories on github.com. In a workflow on Forgejo, GITHUB_TOKEN is the
 * token of that server, which GitHub must never get, so there it is none (60 requests an hour).
 */
export const githubToken = (env = process.env) => (api(env) === GITHUB && env.GITHUB_TOKEN) || "";

async function request(repo, p, { method = "GET", accept = "application/json", body } = {}) {
  const url = `${api()}/repos/${repo}${p && `/${p}`}`;
  const res = await fetch(url, { method, body: body && JSON.stringify(body), headers: { accept, "user-agent": UA,
    ...(body ? { "content-type": "application/json" } : {}),
    ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) } });
  if (!res.ok) throw new Error(`${onForgejo() ? "Forgejo" : "GitHub"} ${method} ${p}: HTTP ${res.status}`);
  return res;
}

/** A file of the repository at a commit, as a Buffer. */
export async function readFile(repo, file, ref) {
  const p = file.split("/").map(encodeURIComponent).join("/");
  const res = onForgejo() ? await request(repo, `raw/${p}?ref=${ref}`) : await request(repo, `contents/${p}?ref=${ref}`, { accept: "application/vnd.github.raw" });
  return Buffer.from(await res.arrayBuffer());
}

/** Every entry of a Forgejo list. A server can allow fewer than 50 per page, so this reads on until it has them all. */
async function forgejoList(repo, p) {
  const out = [];
  for (let page = 1; page <= 200; page++) {
    const res = await request(repo, `${p}${p.includes("?") ? "&" : "?"}limit=50&page=${page}`);
    const total = res.headers.get("x-total-count");
    const batch = (await res.json()) || []; // null past the end
    out.push(...batch);
    if (!batch.length || (total !== null && out.length >= Number(total))) {
      if (out.length < Number(total || 0)) break;
      return out;
    }
  }
  throw new Error(`Forgejo ${p}: the list is incomplete`);
}

/** A pull request, in GitHub's shape. */
export async function pullRequest(repo, pr) {
  const info = await (await request(repo, `pulls/${pr}`, { accept: "application/vnd.github+json" })).json();
  return onForgejo() ? fromForgejo(info) : info;
}

/**
 * Anyone who can read a Forgejo repository can push a pull request to refs/for/<branch> ("AGit"). It then seems to
 * come from the repository itself, which the checks would take for someone with write access.
 */
export function fromForgejo(info) {
  const branch = info.flow === 0 && !String(info.head?.ref).startsWith("refs/");
  return branch ? info : { ...info, head: { ...info.head, repo: null } };
}

/** The files a pull request changes, in GitHub's shape: [{filename, status, previous_filename}]. */
export async function changedFiles(repo, pr) {
  if (onForgejo()) {
    const names = { deleted: "removed", changed: "modified" };
    return (await forgejoList(repo, `pulls/${pr}/files`)).map((f) => ({ ...f, status: names[f.status] || f.status }));
  }
  const files = [];
  for (let page = 1; ; page++) {
    const batch = await (await request(repo, `pulls/${pr}/files?per_page=100&page=${page}`, { accept: "application/vnd.github+json" })).json();
    files.push(...batch);
    if (batch.length < 100) return files;
  }
}

/** May the checks trust artifacts of this Forgejo run? The same rule as in server/src/forge/forgejo.rs. */
export function trustedForgejoRun(run, repo, defaultBranch) {
  if (run?.workflow_id !== "submission.yml" || run.repository?.full_name?.toLowerCase() !== repo.toLowerCase()) return false;
  if (run.trigger_event === "workflow_dispatch") return run.prettyref === defaultBranch;
  if (run.trigger_event !== "pull_request_target") return false;
  try { return JSON.parse(run.event_payload).pull_request.base.ref === defaultBranch; } catch { return false; }
}

/** The newest AI bundle of a pull request on Forgejo that a submission.yml run made, or null. */
async function lastAiBundle(repo, pr) {
  const store = (await (await request(repo, "")).json()).default_branch;
  const found = (await forgejoList(repo, "actions/artifacts"))
    .filter((a) => !a.expired && a.name.startsWith(`review-pr-${pr}-`) && a.name.endsWith("-ai")).sort((a, b) => b.id - a.id);
  for (const a of found) {
    if (trustedForgejoRun(await (await request(repo, `actions/runs/${a.run_id}`)).json(), repo, store)) return a;
    console.warn(`ignoring ${a.name}: not from a submission.yml run`);
  }
  return null;
}

async function main([cmd, ...rest]) {
  const arg = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const repo = process.env.GITHUB_REPOSITORY, pr = Number(arg("--pr"));
  if (!onForgejo()) throw new Error("only for workflows on a Forgejo server");
  if (!repo || !pr) throw new Error("GITHUB_REPOSITORY and --pr are required");
  if (cmd === "previous") {
    const out = arg("--out");
    fs.mkdirSync(out, { recursive: true });
    const a = await lastAiBundle(repo, pr);
    if (!a) return console.log("no earlier AI bundle");
    for (const f of readZip(Buffer.from(await (await request(repo, `actions/artifacts/${a.id}/zip`)).arrayBuffer()))) {
      const to = path.join(out, f.name);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, f.data);
    }
    console.log(`reusing what didn't change since ${a.name}`);
  } else if (cmd === "comment") {
    const body = fs.readFileSync(arg("--file"), "utf8");
    const mark = body.split("\n")[0];
    // not paged on Forgejo. Only a comment of the workflow's own user: anyone can write one that starts like it
    const own = (await (await request(repo, `issues/${pr}/comments`)).json()).find((c) => c.user?.login === "forgejo-actions" && c.body.startsWith(mark));
    if (own) await request(repo, `issues/comments/${own.id}`, { method: "PATCH", body: { body } });
    else await request(repo, `issues/${pr}/comments`, { method: "POST", body: { body } });
  } else throw new Error("previous or comment?");
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2));
