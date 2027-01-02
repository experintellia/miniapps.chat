// Where the store's app data is, the same rule as scripts/store_data.py: the folder in STORE_DATA, or else
// data/ in this repository (a checkout of the data repository).
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DATA = path.resolve(process.env.STORE_DATA || path.join(ROOT, "data"));
