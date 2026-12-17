// The format of a store submission: one file per app, catalog/<id>.json in the repo.
// Shared by the submit page (in the browser) and the submission checks in CI (Node),
// so both agree on what a valid submission is. No dependencies.

export const CATEGORIES = {
  game: "Games", organisation: "Lists & Tasks", calendar: "Calendar & Time", office: "Docs & Notes",
  poll: "Polls & Decisions", tool: "Utilities", media: "Music & Creative", retro: "Emulators & Retro",
  dev: "Developer Tools",
};

// Topic tags that are not categories; any category id also works as a tag (an app shows in up to 3 categories).
export const TOPICS = ["finance", "education", "wellbeing", "reading", "social", "family", "travel", "game:puzzle",
  "game:arcade", "game:board", "game:card", "game:word", "game:strategy"];

// How the app behaves in the chat: the same behaviour tags, labels and explanations the store shows on
// app pages (site/app.js BEHAVIOUR), so developers pick exactly what visitors will see. The developer
// claims them, CI checks the claims against the webxdc APIs the code calls, a reviewer confirms them in
// the two-person emulator.
export const BEHAVIOURS = {
  collaborative: ["Shared with everyone", "Everyone in the chat sees and edits the same thing. Works offline too, changes arrive later."],
  realtime: ["Live", "While it's open, you see the others' changes the moment they happen."],
  multiplayer: ["Play together", "Several people from the chat play in the same game."],
  "game:turn-based": ["Take turns", "Make your move whenever you like. The others go on when they open it."],
  "game:realtime": ["Play live", "Everyone plays at the same time."],
  highscore: ["Shared high scores", "One leaderboard for everyone in the chat."],
  solo: ["Just for you", "Everyone in the chat gets their own copy. Nothing is shared."],
  "this-device-only": ["Stays on this device", "Your data isn't synced to your other devices."],
  "live-only": ["Needs others online", "Only works while the others have it open at the same time."],
};
// which webxdc API a behaviour needs, for the check and as a hint on the submit page
export const NEEDS_UPDATES = ["collaborative", "highscore", "game:turn-based"];
export const NEEDS_REALTIME = ["realtime", "game:realtime", "live-only"];
export const SHARES_NOTHING = ["solo", "this-device-only"];

export const LIMITS = { subtitle: 60, description: 1500, tags: 5, screenshots: 5, name: 40 };
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const https = (u) => { try { return new URL(u).protocol === "https:"; } catch { return false; } };

/** Check a submission. Returns a list of problems (empty = valid). `id` is the file name without .json. */
export function validate(sub, id) {
  const errs = [];
  if (!sub || typeof sub !== "object" || Array.isArray(sub)) return ["The file must contain one JSON object."];
  const known = new Set(FIELD_ORDER);
  for (const k of Object.keys(sub)) if (!known.has(k)) errs.push(`Unknown field "${k}".`);
  if (id !== undefined && !ID_RE.test(id)) errs.push(`The file name must be the app id: 3 to 50 lowercase letters, digits or dashes (got "${id}").`);

  const hasRepo = typeof sub.repo === "string", hasUrl = typeof sub.xdc_url === "string", hasUpload = sub.upload === true;
  if (hasRepo + hasUrl + hasUpload !== 1)
    errs.push('Give exactly one of "repo" (a GitHub repo with .xdc releases), "xdc_url" (a direct https link to the .xdc) or "upload": true (the .xdc is catalog/<id>.xdc next to this file).');
  if (sub.upload !== undefined && sub.upload !== true) errs.push('"upload" can only be true.');
  if (sub.author !== undefined && (typeof sub.author !== "string" || !sub.author.trim() || sub.author.length > 60)) errs.push('"author" is the developer\'s name, up to 60 characters.');
  // Set by the reviewer when the app is approved: the store then serves exactly the reviewed file.
  // A new version is a new pull request that changes them, so updates are reviewed again.
  if (sub.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sub.sha256)) errs.push('"sha256" must be 64 lowercase hex digits.');
  if (sub.version !== undefined && (typeof sub.version !== "string" || !sub.version || sub.version.length > 60)) errs.push('"version" is the release tag, up to 60 characters.');
  if (hasRepo && !REPO_RE.test(sub.repo)) errs.push('"repo" must look like "owner/name".');
  if (sub.asset !== undefined && (!hasRepo || typeof sub.asset !== "string" || !sub.asset.endsWith(".xdc")))
    errs.push('"asset" is the release file name (ending in .xdc) and only goes with "repo".');
  if (hasUrl && !https(sub.xdc_url)) errs.push('"xdc_url" must be an https link.');
  if (hasUrl && !https(sub.source_code_url)) errs.push('With "xdc_url", "source_code_url" (https link to the source code) is required.');
  if (sub.source_code_url !== undefined && !https(sub.source_code_url)) errs.push('"source_code_url" must be an https link.');

  const str = (k, max, required) => {
    const v = sub[k];
    if (v === undefined) { if (required) errs.push(`"${k}" is required.`); return; }
    if (typeof v !== "string" || !v.trim()) errs.push(`"${k}" must be a non-empty text.`);
    else if (v.length > max) errs.push(`"${k}" is ${v.length} characters, at most ${max}.`);
  };
  str("name", LIMITS.name, false);
  str("subtitle", LIMITS.subtitle, true);
  str("description", LIMITS.description, true);
  str("license", 40, false);
  str("contact_note", 300, false);

  if (!CATEGORIES[sub.category]) errs.push(`"category" must be one of: ${Object.keys(CATEGORIES).join(", ")}.`);
  const list = (k, ok, max) => {
    const v = sub[k];
    if (v === undefined) return;
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return errs.push(`"${k}" must be a list of texts.`);
    if (v.length > max) errs.push(`"${k}" has ${v.length} entries, at most ${max}.`);
    for (const x of v) if (!ok(x)) errs.push(`"${k}": "${x}" is not allowed.`);
    if (new Set(v).size !== v.length) errs.push(`"${k}" lists something twice.`);
  };
  list("tags", (t) => TOPICS.includes(t) || (CATEGORIES[t] && t !== sub.category), LIMITS.tags);
  list("behaviour", (b) => b in BEHAVIOURS, 6);
  list("screenshot_urls", https, LIMITS.screenshots);
  if (sub.donate !== undefined && !https(sub.donate)) errs.push('"donate" must be an https link.');
  const b = new Set(sub.behaviour || []);
  if (b.has("solo") && [...b].some((x) => !SHARES_NOTHING.includes(x)))
    errs.push('"solo" means nothing is shared, so it can\'t go with shared or live behaviours.');
  return errs;
}

/** Field order for the file the submit page writes, so diffs stay readable. */
export const FIELD_ORDER = ["repo", "asset", "xdc_url", "upload", "source_code_url", "version", "sha256", "name", "author",
  "subtitle", "description", "category", "tags", "behaviour", "license", "screenshot_urls", "donate", "contact_note"];

export function toFile(sub) {
  const out = {};
  for (const k of FIELD_ORDER) {
    const v = sub[k];
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    out[k] = v;
  }
  return JSON.stringify(out, null, 2) + "\n";
}
