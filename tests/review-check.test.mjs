// Unit tests for the submission checks (node --test tests/review-check.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { readZip, safeName } from "../scripts/review/zip.mjs";
import { inspect, parseManifest, checkSubmission, diffFiles, provenance, curatedIds, listingChanges, oddManifestLines } from "../scripts/review/check.mjs";
import { forgejoServers } from "../scripts/data.mjs";
import { versionOf } from "../scripts/review/listed.mjs";
import { validate } from "../site/submit/schema.js";
import { parseJson, aiConfig, refreshIdentityToken, FEDERATION_AUDIENCE } from "../scripts/review/ai.mjs";
import { comment, plain } from "../scripts/review/ai-comment.mjs";
import { driverEnv, pictureType } from "../scripts/review/shots.mjs";
import { collectCode } from "../scripts/review/ai-report.mjs";

const FIXTURE = new URL("fixtures/shared-list.xdc", import.meta.url).pathname;
const file = (name, text) => ({ name, size: Buffer.byteLength(text), data: Buffer.from(text) });

// a minimal stored (uncompressed) zip with arbitrary names, to test what a hostile archive can do
function zipOf(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name), d = Buffer.from(text);
    const crc = zlib.crc32(d);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt32LE(crc, 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, d); centrals.push(c, n);
    offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, e]);
}

test("reads a real .xdc", () => {
  const files = readZip(fs.readFileSync(FIXTURE));
  assert.deepEqual(files.map((f) => f.name).sort(), ["LICENSE", "icon.png", "index.html", "manifest.toml"]);
});

test("refuses paths that leave the folder", () => {
  assert.throws(() => readZip(zipOf([["../evil.js", "x"]])), /unsafe path/);
  assert.throws(() => readZip(zipOf([["/etc/x", "x"]])), /unsafe path/);
  assert.throws(() => readZip(zipOf([["a.js", "1"], ["a.js", "2"]])), /twice/);
  assert.equal(safeName("a/b/c.js"), true);
  assert.equal(safeName("a/./b"), false);
});

test("refuses archives that other zip readers may read differently", () => {
  const good = zipOf([["index.html", "good"]]), evil = zipOf([["index.html", "evil"]]);
  assert.equal(readZip(good).length, 1);
  const withComment = (zip, c) => { const b = Buffer.concat([zip, c]); b.writeUInt16LE(c.length, zip.length - 2); return b; };
  assert.equal(readZip(withComment(good, Buffer.from("made by a zip tool"))).length, 1);
  assert.throws(() => readZip(withComment(good, evil)), /extra data|second zip directory/);
  assert.throws(() => readZip(withComment(good, Buffer.from("PK\x05\x06"))), /second zip directory/);
  assert.throws(() => readZip(Buffer.concat([good, Buffer.from("x")])), /after the end/);
  assert.throws(() => readZip(Buffer.concat([Buffer.from("junk"), good])), /extra data/);
  assert.throws(() => readZip(Buffer.concat([evil, good])), /extra data/);
  const eocd = good.length - 22;
  const zip64 = Buffer.concat([good.subarray(0, eocd), Buffer.from("PK\x06\x07"), Buffer.alloc(16), good.subarray(eocd)]);
  assert.throws(() => readZip(zip64), /zip64/);
  // the entry itself is called something else than the directory says
  const renamed = Buffer.from(good);
  renamed.write("other.html", 30);
  assert.throws(() => readZip(renamed), /two names/);
});

test("links in the manifest: https only, and odd lines are reported", () => {
  const codes = (toml) => Object.fromEntries(inspect([file("index.html", "<p>"), file("manifest.toml", toml)], {}).findings.map((f) => [f.code, f.level]));
  assert.equal(codes('name="x"\nsource_code_url="https://github.com/a/b"')["manifest-link"], undefined);
  assert.equal(codes('name="x"\nsource_code_url="http://a.example"')["manifest-link"], "warn");
  assert.equal(codes('name="x"\nsource_code_url="javascript://github.com/a/%0aalert(1)"')["manifest-link"], "error");
  assert.equal(codes('name="x"\n"source_code_url"="https://a.example"')["manifest-odd"], "warn");
  assert.deepEqual(oddManifestLines('name = "a \\"b\\""\n# c\nmin_api = 3\n\n[x]\n"odd" = 1'), []);
  assert.equal(oddManifestLines('name = "\\u0041"\ndescription = """\n').length, 2);
});

test("apps in catalog.json keep their ids", async () => {
  const curated = curatedIds({ apps: [{ repo: "experintellia/md-docs" }, { repo: "experintellia/Halvsies" }, { repo: "ada/shop", asset: "shop-hq.xdc" }, { xdcget: "Ada-List" }] });
  for (const id of ["md-docs", "halvsies", "shop-hq", "ada-list"]) assert.ok(curated.has(id), id);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rk-"));
  const r = await checkSubmission("md-docs", { upload: true, subtitle: "s", description: "d", category: "office" }, out, { curated, xdc: { data: fs.readFileSync(FIXTURE), url: "x" } });
  assert.equal(r.ok, false);
  assert.ok(r.findings.some((f) => f.code === "curated-id"));
});

test("updates list every changed listing field and warn about a new owner", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rl-"));
  const data = fs.readFileSync(FIXTURE);
  const old = { upload: true, subtitle: "A list", description: "Lists.", category: "organisation", donate: "https://pay.example/ada" };
  const next = { ...old, subtitle: "Lists", donate: "https://pay.example/mallory" };
  assert.deepEqual(listingChanges(old, next).map((c) => c.field), ["subtitle", "donate"]);
  const r = await checkSubmission("shared-list", next, out, { isUpdate: true, xdc: { data, url: "x" }, previous: { sub: old, xdc: { data, url: "approved" } } });
  assert.deepEqual(r.listing_changes[1], { field: "donate", before: "https://pay.example/ada", after: "https://pay.example/mallory" });
  assert.match(r.findings.find((f) => f.code === "update-identity").text, /donate/);
  const text = await checkSubmission("shared-list", { ...old, subtitle: "Lists" }, out, { isUpdate: true, xdc: { data, url: "x" }, previous: { sub: old, xdc: { data, url: "approved" } } });
  assert.ok(!text.findings.some((f) => f.code === "update-identity"));
});

test("a renamed or deleted app in a pull request is reported", () => {
  // run.mjs against a stand-in for the GitHub API
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rr-"));
  const mock = path.join(out, "mock.mjs");
  const head = "a".repeat(40), sub = { upload: true, subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  fs.writeFileSync(mock, `import fs from "node:fs";
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (/pulls\\/5$/.test(u)) return Response.json({ title: "t", user: { login: "eve" }, author_association: "NONE", head: { sha: "${head}", repo: null }, base: { sha: "b", ref: process.env.BASE, repo: { default_branch: "main" } } });
      if (/pulls\\/5\\/files/.test(u)) return Response.json([
        { filename: "catalog/good-app.json", status: "added" }, { filename: "catalog/good-app.xdc", status: "added" },
        { filename: "catalog/extra-app.json", status: "added" }, { filename: "catalog/extra-app.xdc", status: "added" },
        { filename: "catalog/new-name.json", previous_filename: "catalog/victim-app.json", status: "renamed" },
        { filename: "catalog/other-app.json", status: "removed" }, { filename: "catalog/lonely.xdc", status: "removed" }]);
      if (/extra-app\\.json/.test(u)) return new Response(${JSON.stringify(JSON.stringify({ ...sub, upload: undefined, repo: "ada/list" }))});
      if (/\\.xdc\\?/.test(u)) return new Response(fs.readFileSync(${JSON.stringify(FIXTURE)}));
      if (/\\.json\\?ref=b/.test(u)) return new Response("", { status: 404 });
      return new Response(${JSON.stringify(JSON.stringify(sub))});
    };`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "rd-"));
  fs.writeFileSync(path.join(data, "catalog.json"), '{"apps":[]}');
  const check = (to, base) => spawnSync(process.execPath, ["--import", mock, "scripts/review/run.mjs", "--out", path.join(out, to), "--pr", "5", "--repo", "store/catalog", "--no-shots"],
    { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, BASE: base, STORE_DATA: data } });
  check("b", "main");
  const ix = JSON.parse(fs.readFileSync(path.join(out, "b", "index.json"), "utf8"));
  assert.deepEqual(ix.removed.sort(), ["other-app", "victim-app"]);
  assert.deepEqual(ix.other_changes, ["catalog/lonely.xdc (removed)"]);
  // a file beside an app that doesn't use it
  const report = (id) => JSON.parse(fs.readFileSync(path.join(out, "b", id, "report.json"), "utf8"));
  assert.ok(report("extra-app").findings.some((f) => f.level === "error" && /extra-app\.xdc/.test(f.text)));
  assert.ok(!report("good-app").findings.some((f) => /good-app\.xdc, which/.test(f.text)));
  // to any other branch, the list of changes isn't everything that would be merged: no bundle at all
  const other = check("c", "submission/other-1a2b3c4d");
  assert.match(String(other.stderr), /goes to the branch submission\/other-1a2b3c4d/);
  assert.ok(!fs.existsSync(path.join(out, "c", "index.json")));
});

test("code under another name is checked too", () => {
  const r = inspect([file("index.html", '<script src="data.txt"></script><script src="LICENSE"></script>'), file("data.txt", "fetch('https://x')"),
    file("LICENSE", "eval(x)"), file("README.md", "call fetch(url)"), file("webxdc-mock.js", "new WebSocket(u); webxdc.sendUpdate({})")], {});
  const flags = Object.fromEntries(r.findings.map((f) => [f.code, f.where]));
  assert.deepEqual(flags.network, ["data.txt:1", "webxdc-mock.js:1"]);
  assert.deepEqual(flags.eval, ["LICENSE:1"]);
  assert.deepEqual(flags["odd-script"], ["LICENSE"]);
  assert.deepEqual(flags["shim-names"], ["webxdc-mock.js"]);
  assert.deepEqual(r.apis.sendUpdate, []);
});

test("pictures are known by their content", () => {
  assert.equal(pictureType(Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1")), "png");
  assert.equal(pictureType(Buffer.from("RIFF1234WEBP")), "webp");
  for (const no of ["BM123456", "<html>", ""]) assert.equal(pictureType(Buffer.from(no)), null);
});

test("the AI report names the files it didn't read", () => {
  const { skipped } = collectCode(os.tmpdir(), ["logic.dat", "LICENSE", "icon.png"].map((name) => ({ name, size: 1 })));
  assert.deepEqual(skipped, ["logic.dat", "LICENSE"]);
});

test("parses flat manifests", () => {
  assert.deepEqual(parseManifest('name = "My \\"App\\""\nsource_code_url = \'https://x\' # c\nmin_api = 3\n[x]\nname = "no"'),
    { name: 'My "App"', source_code_url: "https://x", min_api: 3 });
});

test("compares claimed behaviour with the code", () => {
  const html = file("index.html", "<script>webxdc.setUpdateListener(()=>{})</script>");
  const r = inspect([html, file("manifest.toml", 'name="x"'), file("icon.png", "x")], { behaviour: ["collaborative", "realtime"] });
  const codes = r.findings.map((f) => f.code);
  assert.ok(codes.includes("claim-share"));
  assert.ok(codes.includes("claim-live"));
  const solo = inspect([file("index.html", "webxdc.sendUpdate({payload:1})"), file("icon.png", "")], { behaviour: ["solo"] });
  assert.ok(solo.findings.some((f) => f.code === "claim-solo"));
});

test("flags network, eval and obfuscation, but not in dev shims", () => {
  const r = inspect([file("index.html", "<p>"), file("app.js", "fetch('https://x');\neval(s); var _0xab12=1"), file("webxdc.js", "fetch('/x')")], {});
  const flags = Object.fromEntries(r.findings.map((f) => [f.code, f]));
  assert.deepEqual(flags.network.where, ["app.js:1"]);
  assert.ok(flags.eval && flags.obfuscated);
});

test("a whole submission: valid, unpacked, reported", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rv-"));
  const sub = { xdc_url: "https://example.org/a.xdc", source_code_url: "https://github.com/experintellia/potential-octo-parakeet",
    subtitle: "Shared list", description: "Add items.", category: "organisation", license: "MIT", rights_confirmed: true, behaviour: ["collaborative", "realtime"] };
  const r = await checkSubmission("shared-list", sub, out, { xdc: { data: fs.readFileSync(FIXTURE), url: "x" } });
  assert.equal(r.ok, true, JSON.stringify(r.findings));
  assert.deepEqual(r.detected, ["shared-state", "realtime"]);
  assert.ok(fs.existsSync(path.join(out, "shared-list", "files", "index.html")));
  const bad = await checkSubmission("x", { repo: "nope" }, out, {});
  assert.equal(bad.ok, false);
});

test("a licence file is needed in the .xdc or at the top of the source repository", async () => {
  const { LICENSE_FILE, sourceRepo } = await import("../scripts/review/check.mjs");
  for (const n of ["LICENSE", "LICENCE.md", "license.txt", "COPYING", "UNLICENSE", "LICENSE-MIT"]) assert.ok(LICENSE_FILE.test(n), n);
  for (const n of ["licenses.js", "README.md", "unlicensed.txt"]) assert.ok(!LICENSE_FILE.test(n), n);
  assert.deepEqual(sourceRepo({ xdc_url: "x", source_code_url: "https://codeberg.org/ada/app.git" }), { forge: "codeberg.org", repo: "ada/app" });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rl-"));
  const sub = { upload: true, subtitle: "s", description: "d", category: "office", license: "MIT", rights_confirmed: true };
  const bare = zipOf([["index.html", "<p>hi"]]);
  const none = await checkSubmission("no-licence", sub, out, { xdc: { data: bare, url: "upload" } });
  assert.ok(none.findings.some((f) => f.level === "error" && f.code === "license-file"), JSON.stringify(none.findings));
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url) => { seen.push(url); return new Response(JSON.stringify([{ type: "file", name: "COPYING" }, { type: "dir", name: "LICENSES" }]), { status: 200 }); };
  try {
    const inRepo = await checkSubmission("no-licence", { ...sub, source_code_url: "https://github.com/ada/app" }, out, { xdc: { data: bare, url: "upload" } });
    assert.equal(seen[0], "https://api.github.com/repos/ada/app/contents/");
    assert.ok(inRepo.ok, JSON.stringify(inRepo.findings));
    assert.match(inRepo.findings.find((f) => f.code === "license-file").text, /COPYING/);
  } finally { globalThis.fetch = real; }
  assert.match(validate({ ...sub, license: "my own" }, "abc").join(), /SPDX/);
  assert.match(validate({ ...sub, rights_confirmed: undefined }, "abc").join(), /rights_confirmed/);
});

test("schema rules", () => {
  const ok = { repo: "a/b", subtitle: "s", description: "d", category: "game", license: "MIT", rights_confirmed: true };
  assert.deepEqual(validate(ok, "abc"), []);
  assert.match(validate({ ...ok, xdc_url: "https://x" }, "abc").join(), /exactly one/);
  assert.match(validate({ ...ok, tags: ["game"] }, "abc").join(), /not allowed/);
  assert.deepEqual(validate({ ...ok, before_you_start: "Do this first." }, "abc"), []);
  assert.match(validate({ ...ok, before_you_start: "x".repeat(161) }, "abc").join(), /at most 160/);
  assert.match(validate({ ...ok, extra: 1 }, "abc").join(), /Unknown field/);
});

test("AI config and replies", () => {
  assert.equal(aiConfig({}).enabled, false);
  assert.equal(aiConfig({ AI_API_KEY: "k" }).model, "claude-opus-5-5");
  assert.throws(() => aiConfig({ AI_PROVIDER: "openai", AI_API_KEY: "k" }), /AI_MODEL/);
  assert.equal(aiConfig({ AI_PROVIDER: "openai", AI_API_KEY: "k", AI_MODEL: "m", AI_BASE_URL: "https://h/v1" }).baseURL, "https://h/v1");
  // Anthropic without a key: Workload Identity Federation, when its IDs and an identity token source are set
  const fed = { ANTHROPIC_FEDERATION_RULE_ID: "fdrl_x", ANTHROPIC_ORGANIZATION_ID: "00000000-0000-0000-0000-000000000000", ANTHROPIC_IDENTITY_TOKEN_FILE: "/tmp/jwt" };
  assert.deepEqual([aiConfig(fed).enabled, aiConfig(fed).auth], [true, "federation"]);
  assert.equal(aiConfig({ ...fed, AI_API_KEY: "k" }).auth, "key");
  assert.equal(aiConfig({ ...fed, AI_PROVIDER: "openai", AI_MODEL: "m" }).enabled, false);
  assert.equal(aiConfig({ ANTHROPIC_FEDERATION_RULE_ID: "fdrl_x" }).enabled, false);
  assert.throws(() => aiConfig({ ...fed, ANTHROPIC_IDENTITY_TOKEN_FILE: "" }), /IDENTITY_TOKEN/);
  assert.deepEqual(parseJson('Sure:\n```json\n{"a": "}", "b": {"c": 1}}\n```'), { a: "}", b: { c: 1 } });
});

test("a pinned sha256 that doesn't match is an error; uploads need the file", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "rc-"));
  const sub = { upload: true, subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  const data = fs.readFileSync(FIXTURE);
  const ok = await checkSubmission("shared-list", sub, out, { xdc: { data, url: "upload" } });
  assert.equal(ok.sha256.length, 64);
  assert.ok(!ok.findings.some((f) => f.code === "sha256"));
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "rc-"));
  const pinned = await checkSubmission("shared-list", { ...sub, sha256: "0".repeat(64) }, fresh, { xdc: { data, url: "upload" } });
  assert.ok(pinned.findings.some((f) => f.level === "error" && f.code === "sha256"));
  assert.equal(pinned.ok, false);
  assert.deepEqual(fs.readdirSync(path.join(fresh, "shared-list")).sort(), ["report.json", "submission.json"], "a file that nobody has seen isn't published");
  const missing = await checkSubmission("shared-list", sub, out, {});
  assert.equal(missing.ok, false);
});

test("schema: the date of a release", () => {
  const base = { repo: "ada/list", subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  assert.deepEqual(validate({ ...base, released_at: "2027-01-02T07:00:00Z" }, "my-list"), []);
  for (const bad of ["yesterday", 7, null]) assert.equal(validate({ ...base, released_at: bad }, "my-list").length, 1);
});

test("schema: checksums of screenshots", () => {
  const base = { upload: true, subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true, screenshot_urls: ["https://files.example/a.png"] };
  assert.deepEqual(validate({ ...base, screenshot_sha256: ["a".repeat(64)] }, "my-list"), []);
  for (const bad of [[], ["x"], "a".repeat(64), ["a".repeat(64), "b".repeat(64)]]) assert.equal(validate({ ...base, screenshot_sha256: bad }, "my-list").length, 1);
});

test("schema: exactly one source; upload, sha256 and author", () => {
  const base = { subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  assert.deepEqual(validate({ ...base, upload: true, author: "Ada", sha256: "a".repeat(64) }, "my-list"), []);
  assert.ok(validate({ ...base, upload: true, repo: "a/b" }, "my-list").length);
  assert.ok(validate(base, "my-list").length);
  assert.ok(validate({ ...base, repo: "a/b", sha256: "XYZ" }, "my-list").length);
});

test("AI comment is plain text: no mentions, links, images or HTML", () => {
  const evil = "@admin see [here](https://evil.example) ![x](https://evil.example/p.png) <img src=x> | `code`";
  const md = comment([{ id: "shared-list", ai: { risk: "low", summary: evil, findings: [{ severity: "high", file: "a.js", what: evil }], provider: "p", model: "m" } }]);
  assert.ok(md.startsWith("<!-- xdcstore-ai-report -->"));
  const body = md.split("\n").slice(1).join("\n");
  assert.ok(!/@admin/.test(body));
  assert.ok(!/\]\(/.test(body));
  assert.ok(!/<img/.test(body));
  assert.ok(!/https:\/\//.test(body));
  assert.equal(plain("a\nb"), "a b");
  // taking one link apart must not leave another one behind
  assert.doesNotMatch(plain("[[x](a)](//evil.example)"), /(?<!\\)\]\(/);
  assert.doesNotMatch(plain("see www.evil.example"), /www\./);
  assert.equal(plain("a\\|b"), "a\\\\\\|b");
});

test("in GitHub Actions a fresh identity token for Anthropic is written before each request", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jwt-")), "t");
  const env = { ANTHROPIC_IDENTITY_TOKEN_FILE: file, ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.example/x?api-version=2.0", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "rt" };
  let asked;
  const ok = await refreshIdentityToken(env, async (url, init) => { asked = { url: String(url), auth: init.headers.authorization }; return { ok: true, json: async () => ({ value: "jwt-1" }) }; });
  assert.equal(ok, true);
  assert.equal(fs.readFileSync(file, "utf8"), "jwt-1");
  assert.equal(new URL(asked.url).searchParams.get("audience"), FEDERATION_AUDIENCE);
  assert.equal(new URL(asked.url).searchParams.get("api-version"), "2.0");
  assert.equal(asked.auth, "Bearer rt");
  await assert.rejects(refreshIdentityToken(env, async () => ({ ok: false, status: 403 })), /id-token: write/);
  // outside Actions nothing is fetched
  assert.equal(await refreshIdentityToken({ ANTHROPIC_IDENTITY_TOKEN_FILE: file }, () => assert.fail("fetched")), false);
});

test("the app's driver process gets no secrets", () => {
  const env = driverEnv({ PATH: "/bin", HOME: "/h", AI_API_KEY: "sk", GITHUB_TOKEN: "t", ACTIONS_RUNTIME_TOKEN: "r",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.actions.example/x", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "rt", ANTHROPIC_FEDERATION_RULE_ID: "fdrl_x", ANTHROPIC_IDENTITY_TOKEN_FILE: "/tmp/jwt" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h" });
});

// Forgejo's jobs run as root and have a token in every step's environment, which the same user can read from /proc.
test("as root, the driver runs as another user that can't read this process's secrets", { skip: process.getuid?.() !== 0 && "not root" }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drv-")), files = path.join(tmp, "files"), probe = path.join(tmp, "probe.mjs");
  fs.mkdirSync(files);
  fs.writeFileSync(path.join(files, "index.html"), "hi");
  fs.writeFileSync(probe, `import fs from "node:fs";
    const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { return e.code; } };
    process.stdin.once("data", () => { console.log(JSON.stringify({ uid: process.getuid(), groups: process.getgroups(), parent: read("/proc/" + process.ppid + "/environ"),
      app: read(process.env.HOME + "/files/index.html"), home: process.env.HOME })); process.exit(); });`);
  const run = (asRoot) => JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e", asRoot
    ? `import { spawnSync } from "node:child_process"; process.stdout.write(spawnSync(process.execPath, [${JSON.stringify(probe)}], { input: "{}" }).stdout);`
    : `import { startDriver } from ${JSON.stringify(new URL("../scripts/review/shots.mjs", import.meta.url).href)};
       const d = startDriver(${JSON.stringify(files)}, ${JSON.stringify(probe)}); console.log(JSON.stringify(await d.call({})));`],
  { env: { PATH: process.env.PATH, AI_API_KEY: "sk-secret" }, encoding: "utf8" }).stdout);
  fs.chmodSync(tmp, 0o755); // for the probe itself
  assert.match(run(true).parent, /sk-secret/); // the same user can
  const got = run(false);
  assert.deepEqual([got.uid, got.groups, got.parent, got.app], [65534, [65534], "EACCES", "hi"]);
  assert.ok(!fs.existsSync(got.home)); // removed afterwards
  fs.rmSync(tmp, { recursive: true });
});

test("updates: diff against the approved version; keeping the old pin is fine", async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "ru-"));
  const v1 = fs.readFileSync(FIXTURE), v2 = fs.readFileSync(new URL("fixtures/shared-list-v2.xdc", import.meta.url).pathname);
  const base = { upload: true, subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  const oldPin = crypto.createHash("sha256").update(v1).digest("hex");
  const r = await checkSubmission("shared-list", { ...base, sha256: oldPin }, out, { isUpdate: true, xdc: { data: v2, url: "upload" },
    previous: { sub: { ...base, sha256: oldPin }, xdc: { data: v1, url: "approved" } } });
  assert.equal(r.ok, true, JSON.stringify(r.findings));
  assert.deepEqual([r.update.changed, r.update.added, r.update.removed, r.update.unchanged], [1, 1, 0, 3]);
  const changes = JSON.parse(fs.readFileSync(path.join(out, "shared-list", "changes.json"), "utf8"));
  assert.equal(changes.changed[0].name, "index.html");
  assert.ok(fs.existsSync(path.join(out, "shared-list", "previous", "index.html")));
  // an approved file that changed behind its pin can't be compared with
  const moved = await checkSubmission("shared-list", base, out, { isUpdate: true, xdc: { data: v2, url: "upload" },
    previous: { sub: { ...base, sha256: "0".repeat(64) }, xdc: { data: v1, url: "approved" } } });
  assert.ok(moved.findings.some((f) => f.code === "update-base"));
  assert.equal(moved.update, undefined);
});

test("diffFiles", () => {
  const f = (name, text) => ({ name, size: text.length, data: Buffer.from(text) });
  const d = diffFiles([f("a", "1"), f("b", "2"), f("c", "3")], [f("a", "1"), f("b", "22"), f("d", "4")]);
  assert.deepEqual([d.unchanged, d.changed.map((x) => x.name), d.added.map((x) => x.name), d.removed.map((x) => x.name)], [1, ["b"], ["d"], ["c"]]);
});

test("release watcher: a newer release with an .xdc becomes an update", async () => {
  const { findUpdates, bumped } = await import("../scripts/review/watch-releases.mjs");
  const rel = (tag, names, draft = false) => ({ tag, draft, assets: names.map((name) => ({ name, size: 1, url: "u" })) });
  const releases = async (sub) => ({
    "a/new": [rel("v2", ["a.xdc"]), rel("v1", ["a.xdc"])],
    "a/same": [rel("v1", ["a.xdc"])],
    "a/draft": [rel("v2", ["a.xdc"], true), rel("v1", ["a.xdc"])],
    "a/noxdc": [rel("v2", ["a.zip"]), rel("v1", ["a.xdc"])],
  })[sub.repo];
  const apps = ["new", "same", "draft", "noxdc"].map((n) => ({ id: n, sub: { repo: `a/${n}`, version: "v1", sha256: "f".repeat(64) } }));
  const { found, failed } = await findUpdates([...apps, { id: "gone", sub: { repo: "a/gone", version: "v1" } }], releases);
  assert.deepEqual(found.map((f) => [f.id, f.tag]), [["new", "v2"]]);
  assert.deepEqual(failed, ["gone"]); // one broken repository doesn't stop the others
  assert.deepEqual(JSON.parse(bumped({ ...found[0], sub: { ...found[0].sub, released_at: "2026-12-01T00:00:00Z" } })),
    { repo: "a/new", version: "v2", sha256: "f".repeat(64) }, "the review writes the new date down");
});

test("release watcher: only later releases count, and betas only for apps that are on one", async () => {
  const { newerRelease } = await import("../scripts/review/watch-releases.mjs");
  const rel = (tag, day, extra = {}) => ({ tag, published_at: `2026-12-${day}T00:00:00Z`, assets: [{ name: "a.xdc" }], ...extra });
  const tag = (version, releases, more = {}) => newerRelease({ sub: { version, ...more } }, releases)?.rel.tag ?? null;
  assert.equal(tag("v2", [rel("v1.9.1", "20"), rel("v2", "10")]), "v1.9.1"); // published later: a human decides
  assert.equal(tag("v2", [rel("v1", "20", { published_at: "2026-01-01T00:00:00Z" }), rel("v2", "10")]), null);
  assert.equal(tag("v1", [rel("v2", "20", { prerelease: true }), rel("v1", "10")]), null);
  assert.equal(tag("v1", [rel("v2-beta1", "20"), rel("v1", "10")]), null);
  assert.equal(tag("v2-beta1", [rel("v2-beta2", "20"), rel("v2-beta1", "10")]), "v2-beta2");
  // the current release is gone: its date in the store still says what is newer
  assert.equal(tag("v1", [rel("v0.9", "01")], { released_at: "2026-12-05T00:00:00Z" }), null);
  assert.equal(tag("v1", [rel("v2", "09")], { released_at: "2026-12-05T00:00:00Z" }), "v2");
});

test("release watcher: the right file for a listed app", async () => {
  const { assetLike } = await import("../scripts/review/watch-releases.mjs");
  const rel = (...names) => ({ assets: names.map((name) => ({ name })) });
  assert.equal(assetLike(rel("list-1.3.xdc", "list.zip"), "list-1.2.xdc")?.name, "list-1.3.xdc");
  assert.equal(assetLike(rel("list-1.3.xdc", "list-1.3-debug.xdc"), "list-1.2.xdc")?.name, "list-1.3.xdc");
  assert.equal(assetLike(rel("one.xdc", "two.xdc"), "list.xdc"), null);
  assert.equal(assetLike(rel("game-hq.xdc"), "game-casual.xdc", true), null); // never another app of the same release
});

test("release watcher: what it opens", async () => {
  const { plan, branchOf } = await import("../scripts/review/watch-releases.mjs");
  const u = (id, tag = "v2") => ({ id, tag });
  const pull = (number, ref, state = "open", full_name = "Store/data") => ({ number, state, head: { ref, repo: { full_name } } });
  assert.equal(branchOf(u("list", "v1.2/../x y")), "update/list/v1-2-x-y");
  const pulls = [pull(1, "update/busy/v1"), pull(2, branchOf(u("declined")), "closed"), pull(3, "import/xdcget/importing"), pull(4, branchOf(u("free")), "open", "mallory/data"),
    pull(5, "submission/claim/taken-1a2b"), pull(6, "update/free-too/v2")];
  const ids = ["busy", "declined", "importing", "taken", "free", "second", "third"];
  const { open, notes } = plan(ids.map((i) => u(i)), pulls, "store/data", 2);
  assert.deepEqual(open.map((x) => x.id), ["free", "second"]);
  assert.deepEqual(notes.length, 5);
  assert.deepEqual(plan([u("declined", "v3")], pulls, "store/data", 2).open.length, 1); // the version after it is offered again
});

/** App data with one hand-picked app, Shared List, as it is before its first update. */
function listedData(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "listed-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const data = fs.readFileSync(FIXTURE);
  const write = (f, x) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), Buffer.isBuffer(x) ? x : JSON.stringify(x)); };
  write("catalog.json", { apps: [{ xdcget: "Shared-List", subtitle: "A list", category: "finance", tags: ["household"], behaviour: ["collaborative"] }, { repo: "ada/own", subtitle: "Own", category: "tool" }] });
  write("pins.json", { "Shared-List": { version: "v1", released_at: "2026-12-01T00:00:00Z", sha256: crypto.createHash("sha256").update(data).digest("hex"), name: "Shared List",
    description: "Lists.", source_code_url: "https://codeberg.org/ada/list", urls: ["https://codeberg.org/ada/list/releases/download/v1/list-1.xdc", "https://copy.example/list.xdc"] },
    own: { version: "1", sha256: "0".repeat(64), urls: ["https://github.com/ada/own/releases/download/1/own.xdc"] } });
  write("pinned/Shared-List.xdc", data);
  write("catalog/own.json", { repo: "ada/own", version: "2", imported: "xdcget" });
  return { root, write };
}

test("hand-picked apps are watched too, and their update holds only the version", async (t) => {
  const { watched, watchedListed, bumped } = await import("../scripts/review/watch-releases.mjs");
  const { root, write } = listedData(t);
  const [app, ...more] = watchedListed(root);
  assert.deepEqual(more, []); // "own" has its own store page in catalog/, so it's watched as a submission
  assert.deepEqual(watched(path.join(root, "catalog")).map((x) => x.id), ["own"]);
  assert.deepEqual([app.id, app.name, app.sub.repo, app.sub.forge, app.sub.asset, app.sub.version], ["shared-list", "Shared List", "ada/list", "codeberg.org", "list-1.xdc", "v1"]);
  const file = JSON.parse(bumped({ ...app, tag: "v2", asset: "list-2.xdc", released_at: "2026-12-20T00:00:00Z" }));
  assert.deepEqual(validate(file, "shared-list"), []);
  assert.deepEqual(file, { repo: "ada/list", forge: "codeberg.org", asset: "list-2.xdc", version: "v2", sha256: app.sub.sha256, released_at: "2026-12-20T00:00:00Z", listed: true });
  assert.match(validate({ ...file, subtitle: "Mine now" }, "shared-list")[0], /subtitle/);
  write("catalog/shared-list.json", { ...file, sha256: "1".repeat(64) }); // approved: the next update starts from there
  assert.equal(watchedListed(root)[0].sub.version, "v2");
  assert.deepEqual(watched(path.join(root, "catalog")).map((x) => x.id), ["own"]);
});

test("a listed update is compared with the version in the store and with its store page", async (t) => {
  const { listedApps, pinnedFile, storePage } = await import("../scripts/review/listed.mjs");
  const { root } = listedData(t);
  const out = path.join(root, "out");
  const [app] = listedApps(root);
  const old = await pinnedFile(app, () => assert.fail("pinned/ has it"), root);
  fs.rmSync(path.join(root, "pinned"), { recursive: true });
  const asked = [];
  const copy = await pinnedFile(app, async (u) => { asked.push(u); return u.includes("copy.example") ? old.data : Buffer.from("swapped"); }, root);
  assert.ok(copy.data.equals(old.data));
  assert.equal(asked.length, 2); // a file with another checksum is never the approved one
  const sub = { ...app.sub, version: "v2", asset: "list-2.xdc" };
  const v2 = fs.readFileSync(new URL("fixtures/shared-list-v2.xdc", import.meta.url).pathname);
  const real = globalThis.fetch;
  const check = async (licences, over = {}, pr = { head_ref: "update/shared-list/v2", same_repo: true }) => {
    globalThis.fetch = async (url) => {
      const ref = new URL(url).searchParams.get("ref");
      return licences[ref] ? new Response(JSON.stringify([{ type: "file", name: "LICENSE", sha: licences[ref] }])) : new Response("", { status: 500 });
    };
    try {
      return await checkSubmission("shared-list", { ...sub, ...over }, out, { isUpdate: true, xdc: { data: v2, url: "x", version: "v2" }, previous: { sub: app.sub, xdc: old },
        pr, curated: new Map([["shared-list", true]]), listing: storePage(app) });
    } finally { globalThis.fetch = real; }
  };
  const codes = (r, level) => r.findings.filter((f) => f.level === level).map((f) => f.code);
  const same = await check({ v1: "a", v2: "a" });
  assert.equal(same.ok, true, JSON.stringify(same.findings));
  assert.equal(same.update.from.version, "v1");
  assert.deepEqual([same.update.changed, same.update.added], [1, 1]);
  assert.deepEqual(same.listing_changes, []);
  assert.deepEqual(same.claimed, ["collaborative"]); // from catalog.json
  assert.equal(same.submission.subtitle, undefined); // what gets merged is still only the version
  assert.ok(!codes(same, "warn").some((c) => ["update-identity", "license-changed"].includes(c)));
  assert.ok(codes(await check({ v1: "a", v2: "b" }), "warn").includes("license-changed"));
  assert.ok(codes(await check({}), "warn").includes("license-changed")); // not comparable isn't "the same"
  // from somewhere else, or not from the watcher
  assert.deepEqual(codes(await check({}, { repo: "mallory/list" }), "error"), ["listed"]);
  assert.deepEqual(codes(await check({}, {}, { head_ref: "update/shared-list/v2", same_repo: false }), "error"), ["listed"]);
  assert.deepEqual(codes(await check({}, {}, { head_ref: "submission/shared-list-1a2b", same_repo: true }), "error"), ["listed"]);
});

test("an app that its developer takes over is compared with its page in catalog.json", async (t) => {
  const { root, write } = listedData(t);
  const claim = { repo: "ada/list", forge: "codeberg.org", asset: "list-1.xdc", version: "v1", sha256: JSON.parse(fs.readFileSync(path.join(root, "pins.json"), "utf8"))["Shared-List"].sha256,
    name: "Shared List", author: "Ada", subtitle: "Who brings what", description: "Lists.", category: "organisation", behaviour: ["collaborative"], license: "MIT", rights_confirmed: true, claimed: true };
  const mock = path.join(root, "mock.mjs"), repo = { full_name: "store/catalog", default_branch: "main" };
  fs.writeFileSync(mock, `globalThis.fetch = async (url) => {
    const u = String(url);
    if (/pulls\\/5$/.test(u)) return Response.json(${JSON.stringify({ title: "t", user: { login: "store" }, head: { sha: "a".repeat(40), ref: "submission/claim/shared-list-1a2b3c4d", repo }, base: { sha: "b", ref: "main", repo } })});
    if (/pulls\\/5\\/files/.test(u)) return Response.json([{ filename: "catalog/shared-list.json", status: "added" }]);
    if (/catalog\\/shared-list.json/.test(u)) return Response.json(${JSON.stringify(claim)});
    return new Response("", { status: 404 });
  };`);
  spawnSync(process.execPath, ["--import", mock, "scripts/review/run.mjs", "--out", path.join(root, "out"), "--no-shots", "--xdc", FIXTURE, "--pr", "5", "--repo", "store/catalog"],
    { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, STORE_DATA: root } });
  const read = (f) => JSON.parse(fs.readFileSync(path.join(root, "out", f), "utf8"));
  const [app] = read("index.json").apps, report = read("shared-list/report.json");
  assert.deepEqual(report.findings.filter((f) => f.level === "error"), []);
  assert.deepEqual([app.update, app.update_from.version], [true, "v1"]);
  // the store's own tag stays by itself (scripts/build_apps.py), so it isn't a change
  assert.deepEqual(report.listing_changes.map((c) => [c.field, c.before]), [["author", null], ["subtitle", "A list"], ["category", "finance"], ["license", null]]);
  assert.equal(read("shared-list/changes.json").changed.length, 0);
});

test("release watcher: an app that its developer took over keeps getting updates", async () => {
  const { newerRelease, bumped } = await import("../scripts/review/watch-releases.mjs");
  const sub = { repo: "ada/list", asset: "list-1.22.xdc", version: "v1.22", sha256: "0".repeat(64), claimed: true };
  const rel = (tag, day, ...names) => ({ tag, published_at: `2026-12-${day}T00:00:00Z`, assets: names.map((name) => ({ name })) });
  const now = rel("v1.22", "01", "list-1.22.xdc");
  const next = newerRelease({ sub }, [rel("v1.23", "10", "list-1.23.xdc", "list-1.23-debug.xdc"), now]);
  assert.equal(next.asset.name, "list-1.23.xdc");
  const file = JSON.parse(bumped({ sub, tag: "v1.23", asset: next.asset.name }));
  assert.deepEqual(file, { ...sub, asset: "list-1.23.xdc", version: "v1.23" });
  assert.deepEqual(listingChanges(sub, file), []); // no warning for the version in the name
  assert.equal(listingChanges(sub, { ...file, asset: "other.xdc" }).length, 1);
  // several apps in one release: never another one
  assert.equal(newerRelease({ sub, exact: true }, [rel("v2", "10", "other.xdc"), now]), null);
});

test("Codeberg releases are read through the Forgejo API", async () => {
  const { releasesOf } = await import("../scripts/review/check.mjs");
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    return new Response(JSON.stringify([{ tag_name: "v3", draft: false, published_at: "2026-12-01T00:00:00Z",
      assets: [{ name: "app.xdc", size: 10, browser_download_url: "https://codeberg.org/ada/app/releases/download/v3/app.xdc" }] }]), { status: 200 });
  };
  try {
    const r = await releasesOf({ repo: "ada/app", forge: "codeberg.org" });
    assert.equal(seen[0], "https://codeberg.org/api/v1/repos/ada/app/releases?limit=20");
    assert.deepEqual([r[0].tag, r[0].assets[0].url], ["v3", "https://codeberg.org/ada/app/releases/download/v3/app.xdc"]);
  } finally { globalThis.fetch = real; }
});

test("releases are read only from the store's Forgejo servers, and only files they have themselves", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "srv-"));
  const set = (servers) => fs.writeFileSync(path.join(root, "store.json"), JSON.stringify({ format: 1, forgejo_servers: servers }));
  assert.deepEqual(forgejoServers(path.join(root, "missing")), ["codeberg.org"]);
  set(undefined);
  assert.deepEqual(forgejoServers(root), ["codeberg.org"]);
  set(["forge.example"]);
  assert.deepEqual(forgejoServers(root), ["forge.example"]);

  const run = (forge) => spawnSync(process.execPath, ["--input-type=module", "-e", `
    const asked = [];
    globalThis.fetch = async (u) => { asked.push(String(u)); return new Response(JSON.stringify([{ tag_name: "v1", assets: [
      { name: "a.xdc", browser_download_url: "https://forge.example/ada/app/releases/download/v1/a.xdc" },
      { name: "b.xdc", browser_download_url: "https://elsewhere.example/b.xdc" }] }])); };
    const { releasesOf } = await import(${JSON.stringify(new URL("../scripts/review/check.mjs", import.meta.url).href)});
    const got = await releasesOf({ repo: "ada/app", forge: ${JSON.stringify(forge)} }).then((r) => r[0].assets.map((a) => a.name), (e) => e.message);
    console.log(JSON.stringify({ asked, got }));`], { env: { ...process.env, STORE_DATA: root }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run("forge.example").stdout), { asked: ["https://forge.example/api/v1/repos/ada/app/releases?limit=20"], got: ["a.xdc"] });
  const other = JSON.parse(run("git.example").stdout);
  assert.deepEqual(other.asked, []);
  assert.match(other.got, /git\.example is not one of the store's Forgejo servers/);

  const pin = { version: "v1", sha256: "a".repeat(64), urls: ["https://forge.example/ada/app/releases/download/v1/a.xdc"] };
  assert.equal(versionOf(pin, ["codeberg.org"]), null);
  assert.equal(versionOf(pin, ["forge.example"]).forge, "forge.example");
  const sub = { repo: "ada/app", forge: "forge.example", subtitle: "x", description: "x", category: "tool", license: "MIT", rights_confirmed: true };
  assert.deepEqual(validate(sub, "my-app", ["forge.example"]), []);
  assert.match(validate(sub, "my-app", ["codeberg.org"]).join(), /is on forge\.example, but this store reads releases only from github\.com, codeberg\.org/);
  const listed = { repo: "ada/app", forge: "forge.example", asset: "a.xdc", version: "v1", listed: true };
  assert.deepEqual(validate(listed, "my-app", ["forge.example"]), []);
  assert.match(validate(listed, "my-app", ["codeberg.org"]).join(), /one of the store's Forgejo servers/);
});

test("schema: forge and author_url", () => {
  const base = { subtitle: "A list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
  assert.deepEqual(validate({ ...base, repo: "ada/app", forge: "codeberg.org", author: "Ada", author_url: "https://codeberg.org/ada" }, "my-app"), []);
  assert.ok(validate({ ...base, xdc_url: "https://x.org/a.xdc", source_code_url: "https://x.org", forge: "codeberg.org" }, "my-app").length);
  assert.ok(validate({ ...base, repo: "ada/app", forge: "not a host" }, "my-app").length);
  assert.ok(validate({ ...base, repo: "ada/app", author_url: "http://x" }, "my-app").length);
});

test("provenance: the xdcget marker and curated ids only from the import's own branch", async () => {
  const sub = { repo: "dev/shared-list", forge: "codeberg.org", subtitle: "Shared list", description: "A list.", category: "tool", imported: "xdcget" };
  const curated = curatedIds({ apps: [{ xdcget: "Shared-List" }, { repo: "me/other" }] });
  assert.deepEqual([...curated], [["shared-list", true], ["other", false]]);
  const codes = (f) => f.map((x) => `${x.level}:${x.code}`);
  const own = { head_ref: "import/xdcget/shared-list", same_repo: true };
  assert.deepEqual(provenance("shared-list", sub, { pr: own, curated }), []);
  // a fork's branch of the same name, another branch, another id
  assert.deepEqual(codes(provenance("shared-list", sub, { pr: { ...own, same_repo: false }, curated })), ["error:imported", "error:curated-id"]);
  assert.deepEqual(codes(provenance("shared-list", sub, { pr: { head_ref: "submit/shared-list", same_repo: true }, curated })), ["error:imported", "error:curated-id"]);
  assert.deepEqual(codes(provenance("other-app", sub, { pr: own, curated })), ["error:imported"]);
  // not even an import replaces an app in catalog.json that isn't from the official collection
  assert.deepEqual(codes(provenance("other", sub, { pr: { ...own, head_ref: "import/xdcget/other" }, curated })), ["error:curated-id"]);
  // a plain submission that collides with a curated id
  const { imported, ...plainSub } = sub;
  assert.deepEqual(codes(provenance("shared-list", plainSub, { pr: { head_ref: "submit/x", same_repo: false }, curated })), ["error:curated-id"]);
  assert.deepEqual(provenance("my-app", plainSub, { pr: { head_ref: "submit/x", same_repo: false }, curated }), []);
  // an update of an app that was imported before keeps the marker
  assert.deepEqual(provenance("shared-list", sub, { pr: { head_ref: "update/shared-list", same_repo: true }, curated, previous: { sub } }), []);
  // the app's developer takes the page over: only on the service's own branches, for any app in catalog.json
  const claim = { ...plainSub, claimed: true };
  const service = { head_ref: "submission/claim/other-1a2b3c4d", same_repo: true };
  assert.deepEqual(provenance("other", claim, { pr: service, curated }), []);
  // also when an update moved the app's version before
  assert.deepEqual(provenance("other", claim, { pr: service, curated, previous: { sub: { repo: claim.repo, forge: claim.forge, listed: true } } }), []);
  assert.deepEqual(codes(provenance("other", claim, { pr: { ...service, same_repo: false }, curated })), ["error:claimed", "error:curated-id"]);
  assert.deepEqual(codes(provenance("other", claim, { pr: { ...service, head_ref: "submission/other-1a2b3c4d" }, curated })), ["error:claimed", "error:curated-id"]);
  assert.deepEqual(codes(provenance("shared-list", claim, { pr: service, curated })), ["error:claimed", "error:curated-id"]);
  assert.deepEqual(codes(provenance("other", plainSub, { pr: service, curated })), ["error:curated-id"]);
  // the build only follows it to the same source
  assert.deepEqual(codes(provenance("other", { ...claim, repo: "b/other" }, { pr: service, curated, previous: { sub: claim } })), ["error:claimed"]);
  assert.deepEqual(provenance("other", claim, { pr: { head_ref: "update/other", same_repo: true }, curated, previous: { sub: claim } }), []);
  // local files can't be verified
  assert.deepEqual(codes(provenance("other-app", sub, {})), ["warn:imported"]);
  // and the check reports it, so the review can't approve it
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "prov-"));
  const r = await checkSubmission("shared-list", sub, out, { xdc: { data: fs.readFileSync(FIXTURE), url: "x" }, pr: { head_ref: "x", same_repo: false }, curated });
  assert.equal(r.ok, false);
  assert.ok(r.findings.some((f) => f.code === "imported"));
});

test("the ai job only reuses AI bundles that submission.yml made", async () => {
  const { lastAiBundle, trustedRun } = await import("../scripts/review/prev-bundle.mjs");
  const repo = "store/catalog";
  const run = (path, event, head_branch = "x") => ({ path, event, head_branch, repository: { full_name: repo }, head_repository: { full_name: repo } });
  const runs = {
    1: run(".github/workflows/submission.yml", "pull_request_target"),
    2: run(".github/workflows/test.yml", "pull_request"), // what a fork can make upload anything
    3: run(".github/workflows/submission.yml", "workflow_dispatch", "main"),
  };
  assert.ok(trustedRun(runs[1], repo, "main") && trustedRun(runs[3], repo, "main"));
  assert.ok(!trustedRun(runs[2], repo, "main"));
  assert.ok(!trustedRun(run(".github/workflows/submission.yml", "workflow_dispatch", "other"), repo, "main"));
  assert.ok(!trustedRun(runs[1], "someone/else", "main"));
  const art = (id, name, created_at, runId, expired = false) => ({ id, name, created_at, expired, workflow_run: { id: runId } });
  // the newest matching artifact is on the second page and forged; the trusted one is older
  const page1 = [...Array(99)].map((_, i) => art(100 + i, `review-pr-${i + 100}-aaaa-ai`, "2026-12-01T00:00:00Z", 1));
  page1.push(art(7, "review-pr-12-bbbb-ai", "2026-12-02T00:00:00Z", 1));
  const page2 = [art(8, "review-pr-12-cccc-ai", "2026-12-03T00:00:00Z", 2), art(9, "review-pr-12-dddd-ai", "2026-12-04T00:00:00Z", 1, true),
    art(10, "review-pr-12-eeee", "2026-12-05T00:00:00Z", 1)];
  const gh = async (p) => {
    const page = p.match(/^actions\/artifacts\?per_page=100&page=(\d+)$/);
    if (page) return { artifacts: { 1: page1, 2: page2 }[page[1]] || [] };
    const r = p.match(/^actions\/runs\/(\d+)$/);
    if (r) return runs[r[1]];
    throw new Error(p);
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await lastAiBundle({ gh, repo, pr: 12, defaultBranch: "main" }))?.id, 7);
    assert.equal(await lastAiBundle({ gh, repo, pr: 13, defaultBranch: "main" }), null);
  } finally { console.warn = warn; }
});

test("the app under test reaches nothing but its own files", async () => {
  const { createRequire } = await import("node:module");
  const http = await import("node:http");
  const dgram = await import("node:dgram");
  const { openApp, launchOptions } = await import("../scripts/review/harness.mjs");
  const { chromium } = createRequire(import.meta.url)("playwright");
  const seen = [];
  // another service on this machine, over HTTP, WebSocket and UDP (STUN)
  const other = http.createServer((q, s) => { seen.push(`http ${q.url}`); s.end("x"); });
  other.on("upgrade", (_q, sock) => { seen.push("ws"); sock.destroy(); });
  await new Promise((r) => other.listen(0, "127.0.0.1", r));
  const udp = dgram.createSocket("udp4").on("message", () => seen.push("udp"));
  await new Promise((r) => udp.bind(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "net-"));
  fs.writeFileSync(path.join(dir, "index.html"), "<p>app</p>");
  const browser = await chromium.launch(launchOptions());
  try {
    const { ctx, page, srv } = await openApp(browser, dir);
    const res = await page.evaluate(async ({ port, udpPort }) => {
      const tryFetch = (u) => fetch(u).then((r) => r.status, () => "blocked");
      const ws = await new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}/`); w.onopen = () => r("open"); w.onerror = () => r("blocked"); });
      const pc = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${udpPort}` }] });
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((r) => setTimeout(r, 1500));
      pc.close();
      const worker = await new Promise((r) => {
        const w = new Worker(URL.createObjectURL(new Blob([`fetch("http://localhost:${port}/worker").then(() => postMessage("ok"), () => postMessage("blocked"))`])));
        w.onmessage = (e) => r(e.data);
      });
      return { own: await tryFetch("/index.html"), local: await tryFetch(`http://127.0.0.1:${port}/fetch`), localhost: await tryFetch(`http://localhost:${port}/x`),
        remote: await tryFetch("https://social.example/"), ws, worker };
    }, { port: other.address().port, udpPort: udp.address().port });
    await ctx.close(); srv.close();
    assert.deepEqual(res, { own: 200, local: "blocked", localhost: "blocked", remote: "blocked", ws: "blocked", worker: "blocked" });
    assert.deepEqual(seen, []);
  } finally {
    await browser.close(); other.close(); udp.close();
  }
});

test("downloads stop at the size cap without a content-length", async () => {
  const { readCapped } = await import("../scripts/review/check.mjs");
  const body = () => new ReadableStream({ start(c) { for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array(10)); c.close(); } });
  assert.equal((await readCapped(new Response(body()), 40)).length, 40);
  await assert.rejects(readCapped(new Response(body()), 39), /more than 39 bytes/);
});

test("a pull request on a Forgejo server is read through its API, and GitHub never gets its token", async (t) => {
  const { changedFiles, fromForgejo, githubToken, onForgejo, pullRequest, readFile } = await import("../scripts/review/forge.mjs");
  const env = { ...process.env }, real = globalThis.fetch, asked = [];
  t.after(() => { process.env = env; globalThis.fetch = real; });
  assert.equal(githubToken({ GITHUB_TOKEN: "gh" }), "gh");
  assert.equal(githubToken({ GITHUB_TOKEN: "gh", GITHUB_API_URL: "https://api.github.com" }), "gh");
  assert.equal(githubToken({ GITHUB_TOKEN: "fj", GITHUB_API_URL: "https://forge.example/api/v1" }), "");
  assert.equal(onForgejo({ GITHUB_API_URL: "https://ghe.example/api/v3" }), false);
  Object.assign(process.env, { GITHUB_API_URL: "https://forge.example/api/v1", GITHUB_TOKEN: "fj" });
  // a server that allows only two entries per page
  const all = [{ filename: "catalog/a.json", status: "added" }, { filename: "catalog/b.json", status: "changed" }, { filename: "catalog/c.json", status: "deleted" },
    { filename: "catalog/d.json", previous_filename: "x.json", status: "renamed" }, { filename: "site/app.js", status: "added" }];
  let total = all.length;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const page = Number(new URL(url).searchParams.get("page"));
    if (String(url).includes("/files")) return Response.json(all.slice((page - 1) * 2, page * 2), { headers: { "x-total-count": String(total) } });
    if (String(url).includes("/raw/")) return new Response("hello");
    return Response.json({ flow: 0, head: { ref: "submission/a-1", repo: { full_name: "store/data" } } });
  };
  assert.deepEqual((await changedFiles("store/data", 7)).map((f) => f.status), ["added", "modified", "removed", "renamed", "added"]);
  assert.equal(String(await readFile("store/data", "catalog/a b.json", "abc")), "hello");
  assert.equal(asked.at(-1), "https://forge.example/api/v1/repos/store/data/raw/catalog/a%20b.json?ref=abc");
  total = 9; // files it doesn't list could hide a change
  await assert.rejects(changedFiles("store/data", 7), /incomplete/);
  assert.equal((await pullRequest("store/data", 7)).head.repo.full_name, "store/data");
  // pushed to refs/for/main by anyone: it only looks like it comes from the repository itself
  assert.equal(fromForgejo({ flow: 1, head: { ref: "refs/pull/7/head", repo: { full_name: "store/data" } } }).head.repo, null);
});

test("AI results on Forgejo are reused only from submission.yml on the default branch", async () => {
  const { trustedForgejoRun } = await import("../scripts/review/forge.mjs");
  const run = (over = {}) => ({ workflow_id: "submission.yml", trigger_event: "pull_request_target", prettyref: "#7", repository: { full_name: "store/data" },
    event_payload: JSON.stringify({ pull_request: { base: { ref: "main" } } }), ...over });
  const ok = (over) => trustedForgejoRun(run(over), "store/data", "main");
  assert.equal(ok(), true);
  assert.equal(ok({ trigger_event: "workflow_dispatch", prettyref: "main" }), true);
  for (const bad of [{ trigger_event: "pull_request" }, { workflow_id: "test.yml" }, { repository: { full_name: "eve/data" } }, { event_payload: "" },
    { event_payload: JSON.stringify({ pull_request: { base: { ref: "other" } } }) }, { trigger_event: "workflow_dispatch", prettyref: "other" }]) assert.equal(ok(bad), false, JSON.stringify(bad));
});

test("the browser gets no tokens", async () => {
  const { launchOptions } = await import("../scripts/review/harness.mjs");
  process.env.FORGEJO_TOKEN = "fj";
  try { assert.deepEqual(Object.keys(launchOptions().env).filter((k) => /TOKEN|SECRET/.test(k)), []); } finally { delete process.env.FORGEJO_TOKEN; }
});
