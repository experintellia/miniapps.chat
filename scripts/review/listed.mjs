// The hand-picked apps in catalog.json, for the release watcher and the checks. Their store page stays in
// catalog.json and their version in pins.json. A newer version comes as catalog/<id>.json with "listed": true, which
// holds only the version (see docs/SUBMISSIONS.md, "Updates"); scripts/store_data.py load_pins reads it in the build.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA, forgejoServers } from "../data.mjs";
import { CATEGORIES, TOPICS } from "../../site/submit/schema.js";

// the same as RELEASE in scripts/store_data.py
const RELEASE = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)/;

/** The app id of a catalog.json entry, as in pins.json (the same rules as scripts/build_apps.py `app_id_of`). */
export const appIdOf = (a) => a.xdcget || (a.asset ? a.asset.replace(/\.xdc$/, "") : a.repo.split("/")[1].toLowerCase());

/** A pin as the content of a "listed" file, or null if the app wasn't released on GitHub or one of the store's Forgejo servers. */
export function versionOf(pin, servers = forgejoServers()) {
  const m = (pin.urls || []).map((u) => RELEASE.exec(u)).find((x) => x && ["github.com", ...servers].includes(x[1]));
  if (!m) return null;
  return { repo: m[2], ...(m[1] === "github.com" ? {} : { forge: m[1] }), asset: decodeURIComponent(m[4]),
    version: decodeURIComponent(m[3]), sha256: pin.sha256, ...(pin.released_at ? { released_at: pin.released_at } : {}), listed: true };
}

/**
 * The apps of catalog.json that have no store page of their own in catalog/:
 * [{id, name, item, pin, sub}]. `id` is the lowercase id that files in catalog/ use, `sub` the version in the store
 * as a "listed" file (null if it can't be watched).
 */
export function listedApps(root = DATA) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
  let pins = {};
  try { pins = read("pins.json"); } catch { /* a new store has none */ }
  const out = [];
  for (const item of read("catalog.json").apps || []) {
    const appId = appIdOf(item), id = appId.toLowerCase(), pin = pins[appId];
    if (!pin) continue;
    let sub = versionOf(pin, forgejoServers(root));
    const file = path.join("catalog", `${id}.json`);
    if (fs.existsSync(path.join(root, file))) {
      let own;
      try { own = read(file); } catch { continue; }
      if (own?.listed !== true) continue; // imported or taken over by its developer: it has its own store page
      sub = own;
    }
    out.push({ id, appId, name: item.name || pin.name || appId, item, pin, sub });
  }
  return out;
}

/** The store page of a listed app, in the words of a submission, for the checks and the AI report. */
export function storePage({ item, pin, name }) {
  const page = { name, subtitle: item.subtitle, description: item.description || pin.description, before_you_start: item.before_you_start,
    category: item.category, tags: item.tags, behaviour: item.behaviour, license: item.license || pin.license, source_code_url: pin.source_code_url };
  return Object.fromEntries(Object.entries(page).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

const SUBMITTED_TAGS = new Set([...TOPICS, ...Object.keys(CATEGORIES)]);

/**
 * What an app from catalog.json has now, as the approved version to compare with when its developer takes the page
 * over ("claimed": true, the first time): {sub}, or null if it isn't one. `inCatalog` is its file in catalog/ on
 * the base branch, if an update put one there.
 */
export function takenOver(app, inCatalog = null) {
  if (!app?.sub) return null;
  const { source_code_url, tags, ...page } = storePage(app);
  const { listed, released_at, ...version } = inCatalog?.listed === true ? inCatalog : app.sub;
  // the store keeps its own tags, such as the ones developers can't pick (scripts/build_apps.py replace_picks)
  const own = (tags || []).filter((t) => SUBMITTED_TAGS.has(t));
  return { sub: { ...version, ...page, ...(own.length ? { tags: own } : {}) } };
}

/**
 * The exact .xdc of the version in pins.json, as {data, version, url}: from pinned/ or the first download link
 * that still has it. Null if none does. `get(url)` returns the bytes.
 */
export async function pinnedFile({ appId, pin }, get, root = DATA) {
  const right = (data) => crypto.createHash("sha256").update(data).digest("hex") === pin.sha256;
  const kept = path.join(root, "pinned", `${appId}.xdc`);
  if (fs.existsSync(kept)) {
    const data = fs.readFileSync(kept);
    if (right(data)) return { data, version: pin.version, url: `pinned/${appId}.xdc` };
  }
  for (const url of pin.urls || []) {
    try {
      const data = await get(url);
      if (right(data)) return { data, version: pin.version, url };
    } catch { /* the next link */ }
  }
  return null;
}
