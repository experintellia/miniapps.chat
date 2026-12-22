// A small, strict reader for .xdc (zip) files. Submissions are untrusted, so this reads the central
// directory itself, refuses unsafe paths and stops at size limits instead of trusting an unzip tool.
import zlib from "node:zlib";

export const MAX_FILES = 5000;
export const MAX_UNPACKED = 200 * 1024 * 1024; // all files together

/** List and extract every file. Returns [{name, size, data}] (directories left out). Throws on a broken or unsafe archive. */
export function readZip(buf) {
  // end of central directory: last 22..65557 bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  // Zip readers disagree on archives with anything unusual around the directory, so the store build or a
  // messenger could see other files than the reviewer did. Only the plain form, which all read the same.
  if (eocd + 22 + buf.readUInt16LE(eocd + 20) !== buf.length) throw new Error("data after the end of the zip archive");
  for (const sig of ["PK\x05\x06", "PK\x06\x06", "PK\x06\x07"])
    if (buf.indexOf(sig, eocd + 4, "latin1") >= 0) throw new Error("second zip directory in the comment");
  if (buf.readUInt32LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 8) !== count) throw new Error("zip archive in several parts");
  if (count === 0xffff || cdSize === 0xffffffff || p === 0xffffffff || (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50))
    throw new Error("zip64 archives are not supported");
  if (p + cdSize !== eocd) throw new Error("extra data in the zip archive (before it, or around its directory)");
  if (count > 0 && buf.readUInt32LE(0) !== 0x04034b50) throw new Error("data before the start of the zip archive");
  if (count > MAX_FILES) throw new Error(`${count} files, at most ${MAX_FILES}`);
  const out = [];
  const seen = new Set();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("broken central directory");
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nlen), name = rawName.toString("utf8");
    if (hasExtra(buf.subarray(p + 46 + nlen, p + 46 + nlen + xlen), 0x7075)) throw new Error(`two names for one file: ${JSON.stringify(name)}`);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith("/")) continue;
    if (!safeName(name)) throw new Error(`unsafe path in archive: ${JSON.stringify(name)}`);
    if (seen.has(name)) throw new Error(`file twice in archive: ${name}`);
    seen.add(name);
    if (flags & 1) throw new Error(`encrypted file: ${name}`);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new Error("zip64 archives are not supported");
    total += usize;
    if (total > MAX_UNPACKED) throw new Error(`more than ${MAX_UNPACKED / 1024 / 1024} MB unpacked`);
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`broken entry: ${name}`);
    if (!buf.subarray(local + 30, local + 30 + buf.readUInt16LE(local + 26)).equals(rawName)) throw new Error(`two names for one file: ${JSON.stringify(name)}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) });
    else throw new Error(`unsupported compression ${method} for ${name}`);
    if (data.length !== usize) throw new Error(`size mismatch for ${name}`);
    out.push({ name, size: usize, data });
  }
  if (p !== eocd) throw new Error("broken central directory");
  return out;
}

/** Does a zip extra field hold a record of this type? (0x7075 is a second, "Unicode" name some readers prefer.) */
function hasExtra(extra, type) {
  for (let i = 0; i + 4 <= extra.length; i += 4 + extra.readUInt16LE(i + 2)) if (extra.readUInt16LE(i) === type) return true;
  return false;
}

export function safeName(name) {
  if (!name || name.length > 300 || name.startsWith("/") || name.includes("\\") || name.includes("\0")) return false;
  return name.split("/").every((seg) => seg && seg !== "." && seg !== "..");
}
