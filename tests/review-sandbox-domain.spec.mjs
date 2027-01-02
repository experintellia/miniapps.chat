// The emulator with XDCSTORE_SANDBOX_DOMAIN: every chat member on its own subdomain, so apps get real
// storage (localStorage, IndexedDB) that survives reopening the app and is separate per member.
// *.localhost stands in for the wildcard domain; Chromium resolves it to this machine.
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { BIN, startService, startHere } from "./service.mjs";

const PORT = 8188;
const MASTODON = 8183;
const BASE = `http://127.0.0.1:${PORT}`;
const SANDBOX = `http://sandbox.localhost:${PORT}`;
let svc, dir;

test.describe("emulator on a sandbox domain", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, baseURL: BASE });

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-sbx-"));
    const data = path.join(dir, "store-data"); // the store's app data: no hand-picked apps
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, "catalog.json"), '{"apps":[]}');
    const sub = path.join(dir, "shared-list.json");
    fs.writeFileSync(sub, JSON.stringify({ xdc_url: "https://example.org/shared-list.xdc", source_code_url: "https://github.com/experintellia/potential-octo-parakeet",
      subtitle: "A shared shopping list", description: "Add items together.", category: "organisation", license: "MIT", rights_confirmed: true, behaviour: ["collaborative"] }));
    const bundle = path.join(dir, "forge", "7");
    execFileSync("node", ["scripts/review/run.mjs", "--out", bundle, "--xdc", "tests/fixtures/shared-list.xdc", sub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "", STORE_DATA: data } });
    const ix = JSON.parse(fs.readFileSync(path.join(bundle, "index.json"), "utf8"));
    fs.writeFileSync(path.join(bundle, "index.json"), JSON.stringify({ ...ix, title: "Add Shared List", author: "alice-dev", head_sha: "abc123def4567890" }));
    // PR 8: the same app, changed to try what a harmful submission would: leave its subdomain for the
    // service's own host (where the reviewer's session lives) and install a service worker
    const evil = path.join(dir, "forge", "8");
    fs.cpSync(bundle, evil, { recursive: true });
    fs.writeFileSync(path.join(evil, "index.json"), JSON.stringify({ ...ix, title: "Add Evil List", author: "eve-dev", head_sha: "8888888888888888" }));
    const files = path.join(evil, "shared-list", "files");
    fs.writeFileSync(path.join(files, "index.html"), `<!doctype html><script src="webxdc.js"></script><body><script src="a.js"></script>`);
    fs.writeFileSync(path.join(files, "a.js"), `if (window.origin === "${BASE}") fetch("/api/me").then((r) => r.text()).then((t) => { document.body.textContent = "TAKEOVER " + t; });`);
    fs.writeFileSync(path.join(files, "sw.js"), `self.addEventListener("fetch", (e) => e.respondWith(new Response("from sw")));`);
    svc = await startService({ port: PORT, dir, mockPorts: { mastodon: MASTODON, misskey: 8184, loginbot: 8185 },
      env: { XDCSTORE_REVIEWERS: `fedi:@rita@127.0.0.1:${MASTODON}`, XDCSTORE_SANDBOX_DOMAIN: SANDBOX } });
  });
  test.afterAll(async () => { await svc?.stop(); });

  // the reviewer signs in with a Fediverse account (on a mock Mastodon server)
  const signIn = async (page) => {
    await svc.mocks.asMastodon({ username: "rita", display_name: "Rita Reviewer" });
    await page.request.get(`${BASE}/auth/fediverse?start=${await startHere(page.request, BASE)}&instance=${svc.mocks.mastodon}&next=/review`);
    await page.goto("/review");
  };

  test("members get their own origins and real storage that survives reopening", async ({ page }) => {
    await signIn(page);
    await page.click('.list a.card[href="#/pr/7"]');
    await page.click('button[data-key="test"]');
    await expect(page.locator(".emu")).toBeVisible();
    const frames = page.locator(".emu iframe");
    const src = await frames.evaluateAll((fs) => fs.map((f) => new URL(f.src).host));
    expect(src).toHaveLength(2);
    expect(src[0]).toMatch(/^[a-z0-9]+-0\.sandbox\.localhost:8188$/);
    expect(src[1]).toBe(src[0].replace("-0.", "-1."));

    const alice = page.frameLocator('iframe[title="Alice (member 1)"]'), bob = page.frameLocator('iframe[title="Bob (member 2)"]');
    // the app still works across members
    await alice.locator("#item").fill("Milk");
    await alice.locator("#f button").click();
    await expect(bob.locator("li")).toHaveText("Milk (Alice)");

    const write = await alice.locator("body").evaluate(async () => {
      localStorage.setItem("k", "alice");
      const db = await new Promise((ok, no) => { const r = indexedDB.open("t", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      await new Promise((ok) => { const tx = db.transaction("s", "readwrite"); tx.objectStore("s").put("saved", "x"); tx.oncomplete = ok; });
      return { origin: location.origin, api: await fetch("/api/submissions").then((r) => r.status, () => "blocked"), cookie: document.cookie };
    });
    // the sandbox host serves nothing but the emulator's files, and no login cookie reaches it
    expect(write).toMatchObject({ api: 404, cookie: "" });
    expect(await bob.locator("body").evaluate(() => localStorage.getItem("k"))).toBeNull();

    await page.getByRole("button", { name: "Reopen app" }).click();
    await expect(bob.locator("li")).toHaveText("Milk (Alice)");
    const read = () => alice.locator("body").evaluate(async () => {
      const db = await new Promise((ok) => { const r = indexedDB.open("t", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); });
      const v = await new Promise((ok) => { const g = db.transaction("s").objectStore("s").get("x"); g.onsuccess = () => ok(g.result ?? null); });
      return { ls: localStorage.getItem("k"), idb: v };
    });
    await expect.poll(read).toEqual({ ls: "alice", idb: "saved" });

    // Reset starts a new chat on fresh origins, so the storage is empty again
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    const after = await frames.evaluateAll((fs) => new URL(fs[0].src).host);
    expect(after).not.toBe(src[0]);
    await expect.poll(read).toEqual({ ls: null, idb: null });
  });

  test("the review UI and API are not served on the sandbox domain", async ({ page }) => {
    for (const p of ["/review", "/login", "/api/me", "/healthz"]) {
      // node's fetch won't set Host, so ask with plain http
      const status = await new Promise((ok, no) => http.get({ host: "127.0.0.1", port: PORT, path: p, headers: { host: `abc-0.sandbox.localhost:${PORT}` } },
        (r) => { r.resume(); ok(r.statusCode); }).on("error", no));
      expect(status, p).toBe(404);
    }
    await signIn(page); // signed out, the page leads to the sign-in
    const review = await page.request.get(`${BASE}/review`, { maxRedirects: 0 });
    expect(review.status()).toBe(200);
    expect(review.headers()["content-security-policy"]).toContain(`frame-src http://*.sandbox.localhost:${PORT}`);
  });

  test.describe("a harmful app", () => {
    test.use({ serviceWorkers: "allow" });
    const open = async (page) => {
      await signIn(page);
      await page.click('.list a.card[href="#/pr/8"]');
      await page.click('button[data-key="test"]');
      const frame = page.frameLocator('iframe[title="Alice (member 1)"]');
      await expect(frame.locator("body")).toBeAttached();
      return { frame, src: await page.locator('iframe[title="Alice (member 1)"]').getAttribute("src") };
    };

    test("can't run on the service's own host with the reviewer's session", async ({ page }) => {
      const { frame, src } = await open(page);
      const { pathname } = new URL(src);
      // its files are only served on the sandbox domain, and the review page only frames that domain
      expect((await fetch(`${BASE}${pathname}`)).status).toBe(404);
      expect((await fetch(`${BASE}/review`)).headers.get("content-security-policy")).not.toMatch(/frame-src[^;]*'self'/);
      // the emulator tells the app the review page's origin; it navigates its frame there and tries the API
      await frame.locator("body").evaluate((_, url) => { location.href = url; }, `${BASE}${pathname}`);
      await page.waitForTimeout(1000);
      for (const f of page.frames()) {
        const text = await f.evaluate(() => document.body?.innerText || "").catch(() => "");
        expect(text).not.toContain("TAKEOVER");
      }
    });

    test("can't install a service worker", async ({ page }) => {
      const { frame } = await open(page);
      const result = await frame.locator("body").evaluate(async () => {
        try { await navigator.serviceWorker.register("sw.js"); return "registered"; } catch (e) { return `refused: ${e.name}`; }
      });
      expect(result).toMatch(/^refused/);
    });
  });
});
