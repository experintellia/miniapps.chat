#!/usr/bin/env node
// Submission pipeline, step 2 of 2: the AI suspiciousness report and AI screenshots for a review bundle
// that run.mjs made. Writes ai-report.json per app, adds AI screenshots, updates index.json and writes
// ai-comment.md, the report as a pull request comment (the report is public, like the pull request).
//
//   node scripts/review/ai-run.mjs --bundle review-out
//
// Reads the bundle as data: the AI reads the app's files as text, and the app itself only runs in the
// driver process (driver.mjs), which is started without the AI token. AI settings: see ai.mjs.
import fs from "node:fs";
import path from "node:path";
import { aiConfig } from "./ai.mjs";
import { aiReport } from "./ai-report.mjs";
import { aiShots } from "./shots.mjs";
import { comment } from "./ai-comment.mjs";

const at = process.argv.indexOf("--bundle");
if (at < 0) throw new Error("--bundle is required");
const bundle = process.argv[at + 1];
const cfg = aiConfig();
console.log(`AI: ${cfg.enabled ? `${cfg.provider} / ${cfg.model}` : "off (no token)"}`);

const indexPath = path.join(bundle, "index.json");
const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
const reports = [];
for (const app of index.apps) {
  if (!/^[a-z0-9-]{3,50}$/.test(app.id)) continue;
  const dir = path.join(bundle, app.id);
  const ai = await aiReport(cfg, dir);
  const shots = await aiShots(cfg, dir);
  app.ai_risk = ai.risk || null;
  app.screenshots = shots.shots.length;
  reports.push({ id: app.id, ai });
  console.log(`${app.id}: AI risk ${ai.risk || "-"}${ai.skipped ? ` (${ai.skipped})` : ""}, ${shots.shots.length} screenshots`);
}
index.ai = cfg.enabled ? { provider: cfg.provider, model: cfg.model } : null;
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + "\n");
fs.writeFileSync(path.join(bundle, "ai-comment.md"), comment(reports));
