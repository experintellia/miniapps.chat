// Where the store's app data is, the same rule as scripts/store_data.py: the folder in STORE_DATA, or else
// data/ in this repository (a checkout of the data repository).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DATA = path.resolve(process.env.STORE_DATA || path.join(ROOT, "data"));

/**
 * The Forgejo (or Gitea) servers whose releases this store reads, besides GitHub: "forgejo_servers" in store.json,
 * the same as in scripts/store_data.py. Only whoever runs the store extends it.
 */
export function forgejoServers(root = DATA) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "store.json"), "utf8")).forgejo_servers ?? ["codeberg.org"];
  } catch { return ["codeberg.org"]; }
}
