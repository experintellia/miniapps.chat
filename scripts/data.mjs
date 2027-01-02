// Where the store's app data is, the same rules as scripts/store_data.py: the folder in STORE_DATA, else
// data/ in this repository (a checkout of the data repository), else this repository itself.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function findData(root = ROOT, env = process.env) {
  if (env.STORE_DATA) return path.resolve(env.STORE_DATA);
  return fs.existsSync(path.join(root, "data", "store.json")) ? path.join(root, "data") : root;
}

export const DATA = findData();
