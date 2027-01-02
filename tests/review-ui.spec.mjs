// End-to-end test of the reviewer UI in the Rust service (server/), against the local forge and a
// review bundle made by the real pipeline. Runs when XDCSTORE_BIN points at a built binary
// (CI's server job does that); skipped otherwise.
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { axe } from "./axe.mjs";
import { BIN, startService, startHere } from "./service.mjs";

const PORT = 8187;
const BASE = `http://127.0.0.1:${PORT}`;
const REVIEWER = { username: "rita", display_name: "Rita Reviewer" };
let svc, dir;

test.describe("reviewer UI", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ ...{ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false }, baseURL: BASE });

  test.beforeAll(async () => {
    test.setTimeout(120_000); // the pipeline opens the app several times for each of the four bundles
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-"));
    const data = path.join(dir, "data"); // the store's app data: no hand-picked apps
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, "catalog.json"), '{"apps":[]}');
    const sub = path.join(dir, "shared-list.json");
    fs.writeFileSync(sub, JSON.stringify({ xdc_url: "https://example.org/shared-list.xdc", source_code_url: "https://github.com/experintellia/potential-octo-parakeet",
      subtitle: "A shared shopping list", description: "Add items together.", category: "organisation", license: "MIT", rights_confirmed: true, behaviour: ["collaborative", "realtime"] }));
    const bundle = path.join(dir, "forge", "7");
    execFileSync("node", ["scripts/review/run.mjs", "--out", bundle, "--xdc", "tests/fixtures/shared-list.xdc", sub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "", STORE_DATA: data } });
    const ix = JSON.parse(fs.readFileSync(path.join(bundle, "index.json"), "utf8"));
    fs.writeFileSync(path.join(bundle, "index.json"), JSON.stringify({ ...ix, title: "Add Shared List", author: "alice-dev", head_sha: "abc123def4567890" }));
    // the same submission again, as a pull request from a fork
    fs.cpSync(bundle, path.join(dir, "forge", "8"), { recursive: true });
    fs.writeFileSync(path.join(dir, "forge", "8", "index.json"), JSON.stringify({ ...ix, title: "Add Shared List", author: "bob-dev", head_sha: "f0f0f0f0f0f0f0f0", head_ref: "main", same_repo: false }));
    // the same submission once more, in a pull request that also changes the site's code
    fs.cpSync(bundle, path.join(dir, "forge", "11"), { recursive: true });
    fs.writeFileSync(path.join(dir, "forge", "11", "index.json"), JSON.stringify({ ...ix, title: "Add Shared List and more", author: "eve-dev", head_sha: "1010101010101010", outside_catalog: ["site/app.js"] }));
    // and one that quietly removes another app
    fs.cpSync(bundle, path.join(dir, "forge", "12"), { recursive: true });
    fs.writeFileSync(path.join(dir, "forge", "12", "index.json"), JSON.stringify({ ...ix, title: "Add Shared List quietly", author: "eve-dev", head_sha: "1111111111111111", removed: ["victim-app"] }));
    // and one that goes to somebody else's upload branch instead of the store's
    fs.cpSync(bundle, path.join(dir, "forge", "13"), { recursive: true });
    fs.writeFileSync(path.join(dir, "forge", "13", "index.json"), JSON.stringify({ ...ix, title: "Add Shared List sideways", author: "eve-dev", head_sha: "1212121212121212", same_repo: false, other_base: "submission/other-1a2b3c4d" }));
    // an update of an approved app: v1 is approved and pinned, the pull request brings v2
    const prev = path.join(dir, "approved");
    fs.mkdirSync(prev);
    fs.writeFileSync(path.join(prev, "shared-list.json"), JSON.stringify({ upload: true, sha256: sha256("tests/fixtures/shared-list.xdc"),
      subtitle: "A shared shopping list", description: "Add items together.", category: "organisation", license: "MIT", rights_confirmed: true, behaviour: ["collaborative", "realtime"] }));
    fs.copyFileSync("tests/fixtures/shared-list.xdc", path.join(prev, "shared-list.xdc"));
    const upd = path.join(dir, "forge", "9");
    const updSub = path.join(dir, "update", "shared-list.json");
    fs.mkdirSync(path.dirname(updSub));
    fs.writeFileSync(updSub, JSON.stringify({ upload: true, subtitle: "A shared shopping list", description: "Add items together.", category: "organisation", license: "MIT", rights_confirmed: true, behaviour: ["collaborative", "realtime"], donate: "https://pay.example/eve" }));
    execFileSync("node", ["scripts/review/run.mjs", "--out", upd, "--xdc", "tests/fixtures/shared-list-v2.xdc", "--previous", path.join(prev, "shared-list.json"), updSub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "", STORE_DATA: data } });
    const uix = JSON.parse(fs.readFileSync(path.join(upd, "index.json"), "utf8"));
    fs.writeFileSync(path.join(upd, "index.json"), JSON.stringify({ ...uix, title: "Update Shared List", author: "alice-dev", head_sha: "9999aaaa9999aaaa" }));
    // an app from the xdcget import: one-line store page, the AI drafted a better one
    const imp = path.join(dir, "forge", "10");
    const impSub = path.join(dir, "import", "shared-list.json");
    fs.mkdirSync(path.dirname(impSub));
    fs.writeFileSync(impSub, JSON.stringify({ xdc_url: "https://example.org/shared-list.xdc", source_code_url: "https://codeberg.org/dev/shared-list",
      name: "Shared List", author: "dev", subtitle: "Shared list", description: "Shared list", category: "tool", license: "MIT", imported: "xdcget" }));
    execFileSync("node", ["scripts/review/run.mjs", "--out", imp, "--xdc", "tests/fixtures/shared-list.xdc", impSub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "", STORE_DATA: data } });
    const iix = JSON.parse(fs.readFileSync(path.join(imp, "index.json"), "utf8"));
    fs.writeFileSync(path.join(imp, "index.json"), JSON.stringify({ ...iix, title: "Import Shared List from the webxdc collection", author: "github-actions", head_sha: "1010abab1010abab" }));
    fs.writeFileSync(path.join(imp, "shared-list", "ai-report.json"), JSON.stringify({ risk: "low", summary: "A small shared list.", findings: [], matches_description: true,
      suggested: { category: "organisation", behaviour: ["collaborative", "realtime"], tags: [], subtitle: "A shopping list the whole chat fills in",
        description: "Everyone in the chat adds items to one list.\n\nNew items show up for the others right away while the list is open." },
      provider: "test", model: "test" }));
    // a new version of a hand-picked app: the file holds only the version, the store page is in catalog.json
    const listedData = path.join(dir, "listed-data");
    fs.mkdirSync(path.join(listedData, "pinned"), { recursive: true });
    fs.writeFileSync(path.join(listedData, "catalog.json"), JSON.stringify({ apps: [{ xdcget: "shared-list", subtitle: "From the editors", category: "finance", tags: ["household"], behaviour: ["collaborative"] }] }));
    fs.writeFileSync(path.join(listedData, "pins.json"), JSON.stringify({ "shared-list": { version: "v1", sha256: sha256("tests/fixtures/shared-list.xdc"), name: "Shared List",
      description: "Lists.", source_code_url: "https://github.com/ada/list", urls: ["https://github.com/ada/list/releases/download/v1/list.xdc"] } }));
    fs.copyFileSync("tests/fixtures/shared-list.xdc", path.join(listedData, "pinned", "shared-list.xdc"));
    const lst = path.join(dir, "forge", "30");
    const lstSub = path.join(dir, "listed", "shared-list.json");
    fs.mkdirSync(path.dirname(lstSub));
    fs.writeFileSync(lstSub, JSON.stringify({ repo: "ada/list", asset: "list.xdc", version: "v2", sha256: sha256("tests/fixtures/shared-list.xdc"), listed: true }));
    execFileSync("node", ["scripts/review/run.mjs", "--out", lst, "--xdc", "tests/fixtures/shared-list-v2.xdc", lstSub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "", STORE_DATA: listedData } });
    const lix = JSON.parse(fs.readFileSync(path.join(lst, "index.json"), "utf8"));
    fs.writeFileSync(path.join(lst, "index.json"), JSON.stringify({ ...lix, title: "Update Shared List to v2", author: "github-actions", head_sha: "1414abab1414abab" }));
    svc = await startService({ port: PORT, dir, mockPorts: { mastodon: 8194, misskey: 8195, loginbot: 8196 }, env: {
      XDCSTORE_REVIEWERS: "fedi:@rita@127.0.0.1:8194", XDCSTORE_SUBMIT: "1", XDCSTORE_STORE_ORIGINS: "https://apps.example.org" } });
  });
  test.afterAll(() => svc?.stop());

  test("API needs a reviewer session", async ({ request }) => {
    expect((await request.get("/api/submissions")).status()).toBe(401);
  });

  test("works on a phone: nothing sticks out sideways, and axe finds nothing", async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await (await browser.newContext({ bypassCSP: true, baseURL: BASE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
    await svc.mocks.asMastodon(REVIEWER);
    await page.goto("/login?next=/review");
    await page.fill('input[name="instance"]', svc.mocks.mastodon);
    await page.click("text=Continue");
    const fits = async (what) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBe(390);
      expect.soft(await axe(page), what).toEqual([]);
    };
    await expect(page.locator(".list a.card").first()).toBeVisible();
    await fits("list");
    for (const n of [9, 10]) { // an update and an import
      await page.goto(`/review#/pr/${n}`);
      await expect(page.locator(".pr-head")).toBeVisible();
      for (const key of await page.locator(".tabs button").evaluateAll((all) => all.map((b) => b.dataset.key))) {
        await page.click(`.tabs [data-key="${key}"]`);
        await expect(page.locator(`.tabs [data-key="${key}"]`)).toHaveAttribute("aria-selected", "true");
        await fits(`#${n} ${key}`);
      }
    }
  });

  test("sign in, test with two members, approve and merge", async ({ page }) => {
    await page.goto("/review");
    // not signed in: the page sends you to sign in, and back here afterwards
    await expect(page).toHaveURL(/\/login\?next=%2Freview/);
    await svc.mocks.asMastodon(REVIEWER);
    await page.fill('input[name="instance"]', svc.mocks.mastodon);
    await page.click("text=Continue");
    await expect(page).toHaveURL(`${BASE}/review`);
    await expect(page.locator("#me")).toContainText("Rita Reviewer");
    await page.click(".list a.card");
    await expect(page.locator("section.card .badge.ok")).toHaveText("checks passed");

    await page.click('button[data-key="test"]');
    const alice = page.frameLocator('iframe[title="Alice (member 1)"]'), bob = page.frameLocator('iframe[title="Bob (member 2)"]');
    await alice.locator("#item").fill("Milk");
    await alice.locator("#f button").click();
    await expect(bob.locator("li")).toHaveText("Milk (Alice)");
    await bob.locator("#ping").click();
    await expect(alice.locator("#live")).toHaveText("live: ping from Bob");
    // the app runs in an opaque origin: no cookies, no review API, but its own files and storage work
    const probe = await alice.locator("body").evaluate(async () => ({
      api: await fetch("/api/submissions").then((r) => r.status, () => "blocked"),
      own: await fetch("manifest.toml").then((r) => r.status, () => "blocked"),
      storage: (localStorage.setItem("k", "v"), localStorage.getItem("k")),
    }));
    expect(probe).toEqual({ api: "blocked", own: 200, storage: "v" });

    await page.click('button[data-key="code"]');
    await expect(page.locator(".editor")).toContainText("setUpdateListener");

    await page.click('button[data-key="shots"]');
    await expect(page.locator(".shot.on")).toHaveCount(1);
    // the tabs work with the arrow keys, and a screenshot's checkbox keeps the focus when the pictures are redrawn
    await page.press('button[data-key="shots"]', "ArrowRight");
    await expect(page.locator('button[data-key="store"]')).toBeFocused();
    await page.press('button[data-key="store"]', "ArrowLeft");
    await expect(page.locator('button[data-key="shots"]')).toHaveAttribute("aria-selected", "true");
    for (let i = 0; i < 2; i++) await page.locator(".shot input").first().press("Space");
    await expect(page.locator(".shot input").first()).toBeFocused();
    await expect(page.locator(".shot.on")).toHaveCount(1);
    // a required note keeps the dialog open; Escape never counts as the last answer
    await page.click("text=Request changes");
    await page.click("#dlg-ok");
    await expect(page.locator("#dlg-error")).toHaveText("Please write a note.");
    await page.evaluate(() => { document.querySelector("#dlg").returnValue = "ok"; });
    await page.keyboard.press("Escape");
    await expect(page.locator("#dlg")).toBeHidden();
    await page.click("text=Approve and merge");
    await page.click("#dlg-ok");
    await expect(page.locator(".toast")).toHaveText("Approved and merged.");
    const actions = fs.readFileSync(path.join(dir, "forge", "actions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    // pinned catalog file and screenshots are committed to the pull request's branch, then merged
    expect(actions.map((a) => a.action)).toEqual(["commit", "merge", "comment"]);
    expect(actions[0]).toMatchObject({ branch: "submission/pr-7", parent: "abc123def4567890",
      files: ["catalog/shared-list.json", "screenshots/shared-list/1.jpg"] });
    expect(actions[1]).toMatchObject({ pr: 7, sha: actions[0].sha });
    const pinned = JSON.parse(fs.readFileSync(path.join(dir, "forge", "main", "catalog", "shared-list.json"), "utf8"));
    expect(pinned.sha256).toBe(sha256("tests/fixtures/shared-list.xdc"));
    expect(Object.keys(pinned).slice(0, 3)).toEqual(["xdc_url", "source_code_url", "sha256"]);
  });

  test("a fork's pull request is merged through a review branch", async ({ request }) => {
    await signIn(request);
    const before = actions().length;
    const res = await request.post("/api/submissions/8/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "f0f0f0f0f0f0f0f0", screenshots: {} } });
    expect(res.status()).toBe(200);
    const done = actions().slice(before);
    expect(done.map((a) => a.action)).toEqual(["branch", "commit", "merge", "delete-branch", "comment"]);
    expect(done[0]).toMatchObject({ branch: "review/pr-8", sha: "f0f0f0f0f0f0f0f0" });
    expect(done[2]).toMatchObject({ branch: "review/pr-8", pr: 8 });
    expect((await (await request.get("/api/submissions/8")).json()).pr.state).toBe("merged");
  });

  test("a pull request that changes files outside catalog/ can't be approved", async ({ request }) => {
    await signIn(request);
    const before = actions().length;
    const res = await request.post("/api/submissions/11/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1010101010101010", screenshots: {} } });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("site/app.js");
    expect(actions().length).toBe(before);
  });

  test("a pull request to another branch says so and can't be approved", async ({ page, request }) => {
    await signIn(page.request);
    await page.goto("/review");
    await page.click('.list a.card:has-text("sideways")');
    await expect(page.locator("#other-base")).toContainText("submission/other-1a2b3c4d");
    await expect(page.locator("text=Approve and merge")).toBeDisabled();
    await signIn(request);
    const before = actions().length;
    const res = await request.post("/api/submissions/13/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1212121212121212", screenshots: {} } });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("submission/other-1a2b3c4d");
    expect(actions().length).toBe(before);
  });

  test("approving is refused when the checks ran again since", async ({ request }) => {
    await signIn(request);
    const res = await request.post("/api/submissions/11/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1010101010101010", bundle_id: "older", screenshots: {} } });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("ran again");
  });

  test("a pull request that removes another app says so and can't be approved", async ({ page, request }) => {
    await signIn(page.request);
    await page.goto("/review");
    await page.click('.list a.card:has-text("quietly")');
    await expect(page.locator("#unreviewed")).toContainText("catalog/victim-app.json");
    await expect(page.locator("text=Approve and merge")).toBeDisabled();
    await signIn(request);
    const before = actions().length;
    const res = await request.post("/api/submissions/12/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1111111111111111", screenshots: {} } });
    expect(res.status()).toBe(409);
    expect((await res.json()).error).toContain("catalog/victim-app.json");
    expect(actions().length).toBe(before);
  });

  test("an update shows what changed and keeps the store's screenshots", async ({ page, request }) => {
    await signIn(page.request);
    await page.goto("/review");
    await page.click('.list a.card:has-text("Update Shared List")');
    await expect(page.locator(".badge.update")).toBeVisible();
    await expect(page.locator('button[data-key="changes"]')).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#listing-changes")).toContainText("https://pay.example/eve");
    await expect(page.locator(".change.changed")).toContainText("index.html");
    await expect(page.locator(".change.added")).toContainText("style.css");
    await expect(page.locator(".change:not(.same)")).toHaveCount(2);
    await expect(page.locator(".change.same")).toHaveCount(3); // icon.png, LICENSE, manifest.toml
    await signIn(request);
    const before = actions().length;
    expect((await request.post("/api/submissions/9/approve", { headers: { "x-xdcstore": "1" }, data: { head_sha: "9999aaaa9999aaaa", screenshots: {} } })).status()).toBe(200);
    const commit = actions().slice(before).find((a) => a.action === "commit");
    expect(commit.files).toEqual(["catalog/shared-list.json"]);
  });

  test("a new version of a hand-picked app: compared, no page to edit, and only the version is merged", async ({ page }) => {
    await signIn(page.request);
    await page.goto("/review#/pr/30");
    await expect(page.getByRole("heading", { name: "Shared List", exact: true })).toBeVisible();
    await expect(page.getByText("update v1 → v2")).toBeVisible();
    await expect(page.locator(".change:not(.same)")).toHaveCount(2);
    await expect(page.getByRole("tab", { name: "Store page" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Checks" }).click();
    await expect(page.getByText("From the editors")).toBeVisible(); // the page from catalog.json
    const before = actions().length;
    await page.click("text=Approve and merge");
    await page.click("#dlg-ok");
    await expect(page.locator(".toast")).toHaveText("Approved and merged.");
    const commit = actions().slice(before).find((a) => a.action === "commit");
    expect(commit.files).toEqual(["catalog/shared-list.json"]);
  });

  test("an upload can't take the id of an app in catalog.json", async ({ request }) => {
    fs.mkdirSync(path.join(dir, "forge", "main"), { recursive: true });
    fs.writeFileSync(path.join(dir, "forge", "main", "catalog.json"), JSON.stringify({ apps: [{ repo: "me/md-docs", asset: "md-docs.xdc" }] }));
    const res = await request.post("/api/submit", { multipart: { app_id: "md-docs", accept_public: "1",
      meta: JSON.stringify({ name: "Docs", author: "Mallory", subtitle: "Docs", description: "Docs.", category: "office", license: "MIT", rights_confirmed: true }),
      xdc: { name: "x.xdc", mimeType: "application/octet-stream", buffer: fs.readFileSync("tests/fixtures/shared-list.xdc") } } });
    expect(res.status()).toBe(409);
  });

  test("upload an .xdc and the service opens the pull request", async ({ request }) => {
    const meta = { name: "Fresh List", author: "Ada", subtitle: "Another list", description: "Lists.", category: "organisation", license: "MIT", rights_confirmed: true };
    const form = (over = {}) => ({ app_id: "fresh-list", meta: JSON.stringify(meta), accept_public: "1",
      xdc: { name: "fresh.xdc", mimeType: "application/octet-stream", buffer: fs.readFileSync("tests/fixtures/shared-list.xdc") }, ...over });
    const bad = await request.post("/api/submit", { multipart: form({ accept_public: "0", app_id: "-x" }) });
    expect(bad.status()).toBe(422);
    expect((await bad.json()).problems).toHaveLength(2);
    const res = await request.post("/api/submit", { multipart: form(), headers: { origin: "https://apps.example.org" } });
    expect(res.status()).toBe(201);
    expect(res.headers()["access-control-allow-origin"]).toBe("https://apps.example.org");
    const { number } = await res.json();
    const files = path.join(dir, "forge", String(number), "pr-files", "catalog");
    const sub = JSON.parse(fs.readFileSync(path.join(files, "fresh-list.json"), "utf8"));
    expect(sub).toMatchObject({ upload: true, sha256: sha256("tests/fixtures/shared-list.xdc"), name: "Fresh List" });
    expect(fs.readFileSync(path.join(files, "fresh-list.xdc")).equals(fs.readFileSync("tests/fixtures/shared-list.xdc"))).toBe(true);
  });

  test("only reviewers, and only with the cookie, reach the review API", async ({ request, playwright }) => {
    // a plain user
    await svc.mocks.asMastodon({ username: "pat", display_name: "Pat" });
    await request.get(`/auth/fediverse?start=${await startHere(request)}&instance=${svc.mocks.mastodon}&next=/account`);
    expect((await request.get("/api/submissions")).status()).toBe(403);
    // the reviewer's store token (what the static store holds) can't review either
    await svc.mocks.asMastodon(REVIEWER);
    const token = (await storeLogin(request, `/auth/fediverse?instance=${svc.mocks.mastodon}&return_to=https://apps.example.org/`)).match(/^https:\/\/apps\.example\.org\/#xs_token=(\w+)&n=$/)?.[1];
    expect(token).toBeTruthy();
    const anon = await playwright.request.newContext({ baseURL: BASE });
    expect((await anon.get("/api/me", { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);
    expect((await anon.get("/api/submissions", { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
    await anon.dispose();
  });

  test("the approve API takes only store page fields", async ({ request }) => {
    await signIn(request);
    const approve = (listing) => request.post("/api/submissions/10/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1010abab1010abab", screenshots: {}, listing } });
    expect((await approve({ "shared-list": { xdc_url: "https://evil.example/x.xdc" } })).status()).toBe(422);
    expect((await approve({ "shared-list": { behaviour: ["solo", "realtime"] } })).status()).toBe(422);
    expect((await approve({ "other-app": { subtitle: "Hi" } })).status()).toBe(400);
  });

  test("an imported app opens on its store page, and the reviewer's edits land with the approval", async ({ page }) => {
    await signIn(page.request);
    await page.goto("/review");
    await page.click('.list a.card:has-text("Import Shared List")');
    await expect(page.locator(".badge.import")).toBeVisible();
    await expect(page.locator('button[data-key="store"]')).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".todo li.done")).toHaveCount(1); // the default screenshot
    await expect(page.locator(".todo li")).toHaveCount(7);

    // take the AI's subtitle, description and behaviours, choose the category by hand
    for (const k of ["subtitle", "description", "behaviours"])
      await page.locator(`.suggest:has-text("AI ${k}") button`).click();
    await expect(page.locator("#f-shared-list-behaviour input").first()).toBeFocused(); // the form was redrawn, the focus stays with the field
    await page.selectOption("#f-shared-list-category", "organisation");
    await expect(page.locator("#f-shared-list-category")).toBeFocused();
    await expect(page.getByRole("button", { name: "Looks good: Name" })).toBeVisible();
    await expect(page.locator(".preview .app-name")).toHaveText("Shared List");
    await expect(page.locator(".preview")).toContainText("A shopping list the whole chat fills in");
    await expect(page.locator(".preview .bchip")).toHaveText(["Shared with everyone", "Live"]);
    await expect(page.locator(".preview .pdesc p")).toHaveCount(2);

    // a subtitle that is too long blocks the approval
    await page.fill("#f-shared-list-subtitle", "x".repeat(61));
    await expect(page.locator(".errs")).toContainText('"subtitle" is 61 characters');
    await expect(page.locator("#f-shared-list-subtitle")).toHaveAccessibleDescription(/is 61 characters/);
    await page.fill("#f-shared-list-subtitle", "A shopping list the whole chat fills in");
    await expect(page.locator("#f-shared-list-subtitle")).not.toHaveAttribute("aria-invalid");

    // the licence: a wrong id blocks, the reviewer corrects it
    await page.fill("#f-shared-list-license", "MIT license");
    await expect(page.locator(".errs")).toContainText('"license" must be an SPDX');
    await page.fill("#f-shared-list-license", "GPL-3.0-or-later");

    // not tested yet: approving asks first
    await page.click("text=Approve and merge");
    await expect(page.locator("#dlg-title")).toHaveText("Approve with an unfinished store page?");
    await expect(page.locator("#dlg-text")).toContainText("tried in the Test tab");
    await page.click('#dlg button[value="cancel"]');
    await page.click('button[data-key="test"]');
    await page.click('button[data-key="store"]');
    await expect(page.locator(".todo li.done")).toHaveCount(7);

    const before = actions().length;
    await page.click("text=Approve and merge");
    await expect(page.locator("#dlg-title")).toHaveText("Approve and merge?");
    await page.click("#dlg-ok");
    await expect(page.locator(".toast")).toHaveText("Approved and merged.");
    const done = actions().slice(before);
    expect(done[0].message).toContain("edit the store page");
    const merged = JSON.parse(fs.readFileSync(path.join(dir, "forge", "main", "catalog", "shared-list.json"), "utf8"));
    expect(merged).toMatchObject({ subtitle: "A shopping list the whole chat fills in", category: "organisation",
      behaviour: ["collaborative", "realtime"], license: "GPL-3.0-or-later", imported: "xdcget", source_code_url: "https://codeberg.org/dev/shared-list" });
    expect(merged.description).toContain("\n\nNew items show up");
    expect(done.find((a) => a.action === "comment").body).toContain("Store page edited in the review: shared-list (subtitle, description, category, behaviour, license)");
  });

  test("the Polished checklist starts with the automatic checks and is saved with the approval", async ({ page }) => {
    for (const [n, head] of [[14, "1414141414141414"], [15, "1515151515151515"]]) {
      const from = path.join(dir, "forge", "7"), to = path.join(dir, "forge", String(n));
      fs.cpSync(from, to, { recursive: true });
      const ix = JSON.parse(fs.readFileSync(path.join(to, "index.json"), "utf8"));
      fs.writeFileSync(path.join(to, "index.json"), JSON.stringify({ ...ix, title: `Polish ${n}`, head_sha: head }));
    }
    // 15 has the badge already, from an older version
    const file = path.join(dir, "forge", "15", "shared-list", "polished.json");
    const checks = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(checks.results.offline.answer).toBe("auto");
    const criteria = JSON.parse(fs.readFileSync("site/polished.json", "utf8")).sections.filter((s) => !s.bonus);
    const all = Object.fromEntries(criteria.flatMap((s) => s.items.map((i) => [i.id, s.by])));
    fs.writeFileSync(file, JSON.stringify({ ...checks, listed: "badge", previous: { version: "v0.9", sha256: "0", reviewed: "2026-12-20", checks: all } }));

    await signIn(page.request);
    await page.goto("/review");
    await page.click('.list a.card:has-text("Polish 14")');
    await page.click('button[data-key="polished"]');
    const item = (id) => page.locator(`[data-criterion="${id}"]`);
    await expect(item("offline")).toContainText("Automatic check: passed");
    await expect(item("offline").locator(".mark")).toHaveText("✓");
    await expect(item("mobile").locator(".mark")).toHaveText("○");
    await expect(item("mobile").getByRole("button")).toHaveText(["Met", "Not met"]); // applies to every app
    await expect(page.locator(".polished-status")).toContainText("No checklist is saved");

    await item("touch").getByRole("button", { name: "Not met" }).click();
    await expect(page.locator(".polished-status")).toContainText("doesn't get the Polished badge: 2 not met"); // and it has no dark mode
    await page.reload(); // the answers survive that
    await page.click('button[data-key="polished"]');
    await expect(item("touch").getByRole("button", { name: "Not met" })).toHaveAttribute("aria-pressed", "true");
    for (const s of criteria) for (const i of s.items) if (!/✓/.test(await item(i.id).locator(".mark").textContent())) await item(i.id).getByRole("button", { name: "Met", exact: true }).click();
    await expect(page.locator(".polished-status")).toContainText("gets the Polished badge.");
    let before = actions().length;
    await page.click("text=Approve and merge");
    await expect(page.locator("#dlg-text")).toContainText("gets the Polished badge.");
    await page.click("#dlg-ok");
    await expect(page.locator(".toast")).toHaveText("Approved and merged.");
    let done = actions().slice(before);
    expect(done[0].files).toContain("polished/shared-list.json");
    expect(done.at(-1).body).toContain("gets the badge");
    const record = path.join(dir, "forge", "main", "polished", "shared-list.json");
    const saved = JSON.parse(fs.readFileSync(record, "utf8"));
    expect(saved).toMatchObject({ sha256: sha256("tests/fixtures/shared-list.xdc"), checks: { offline: "auto", touch: "reviewer", undo: null } });
    // the store build agrees that this earns the badge
    const py = "import sys,pathlib; sys.path.insert(0,'scripts'); import polished; polished.RECORDS=pathlib.Path(sys.argv[1]); print(list(polished.load_badges()))";
    expect(execFileSync("python3", ["-c", py, path.dirname(record)], { encoding: "utf8" })).toContain("['shared-list']");

    // an app that has the badge keeps it without answers, and the page warns before it is lost
    await page.goto("/review#/pr/15");
    await page.click('button[data-key="polished"]');
    await expect(page.locator(".polished-status")).toContainText("keeps its Polished badge.");
    await item("touch").getByRole("button", { name: "Not met" }).click();
    await expect(page.locator(".polished-status")).toContainText("loses its Polished badge");
    await page.getByRole("button", { name: "Clear my answers" }).click();
    await expect(page.locator(".polished-status")).toContainText("keeps its Polished badge.");
    before = actions().length;
    await page.click("text=Approve and merge");
    await page.click("#dlg-ok");
    await expect(page.locator(".pr-head")).toContainText("merged");
    done = actions().slice(before);
    expect(done[0].files).not.toContain("polished/shared-list.json");
  });

  test("the approve API refuses Polished answers that make no sense", async ({ request }) => {
    await signIn(request);
    const approve = (polished) => request.post("/api/submissions/11/approve", { headers: { "x-xdcstore": "1" },
      data: { head_sha: "1010101010101010", screenshots: {}, polished } });
    const ix = path.join(dir, "forge", "11", "index.json");
    fs.writeFileSync(ix, JSON.stringify({ ...JSON.parse(fs.readFileSync(ix, "utf8")), outside_catalog: [] }));
    expect((await approve({ "shared-list": { mobile: "skip" } })).status()).toBe(422);
    expect((await approve({ "shared-list": { offline: "auto" } })).status()).toBe(422);
    expect((await approve({ "other-app": { touch: "no" } })).status()).toBe(400);
  });
});

// follow a login's redirects up to the last hop, which goes back to the store with the token in the fragment
async function storeLogin(request, url) {
  for (let i = 0; i < 5; i++) {
    const loc = (await request.get(url, { maxRedirects: 0 })).headers().location || "";
    if (!loc.startsWith("http://127.0.0.1")) return loc;
    url = loc;
  }
  return "";
}
function actions() {
  return fs.readFileSync(path.join(dir, "forge", "actions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
}
function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
async function signIn(request) {
  await svc.mocks.asMastodon(REVIEWER);
  const res = await request.get(`/auth/fediverse?start=${await startHere(request)}&instance=${svc.mocks.mastodon}&next=/review`);
  expect(res.ok()).toBe(true);
}
