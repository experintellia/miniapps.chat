// End-to-end test of the reviewer UI in the Rust service (server/), against the local forge and a
// review bundle made by the real pipeline. Runs when XDCSTORE_BIN points at a built binary
// (CI's server job does that); skipped otherwise.
import { test, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BIN = process.env.XDCSTORE_BIN;
const PORT = 8187;
const BASE = `http://127.0.0.1:${PORT}`;
let server, dir;

test.describe("reviewer UI", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ ...{ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false }, baseURL: BASE });

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-"));
    const sub = path.join(dir, "shared-list.json");
    fs.writeFileSync(sub, JSON.stringify({ xdc_url: "https://example.org/shared-list.xdc", source_code_url: "https://github.com/experintellia/potential-octo-parakeet",
      subtitle: "A shared shopping list", description: "Add items together.", category: "organisation", behaviour: ["collaborative", "realtime"] }));
    const bundle = path.join(dir, "forge", "7");
    execFileSync("node", ["scripts/review/run.mjs", "--out", bundle, "--xdc", "tests/fixtures/shared-list.xdc", sub], { stdio: "inherit", env: { ...process.env, AI_API_KEY: "" } });
    const ix = JSON.parse(fs.readFileSync(path.join(bundle, "index.json"), "utf8"));
    fs.writeFileSync(path.join(bundle, "index.json"), JSON.stringify({ ...ix, title: "Add Shared List", author: "alice-dev", head_sha: "abc123def4567890" }));
    server = spawn(BIN, [], { stdio: "inherit", env: { ...process.env, XDCSTORE_FORGE: "local", XDCSTORE_LOCAL_DIR: path.join(dir, "forge"),
      XDCSTORE_DATA: path.join(dir, "data"), XDCSTORE_REVIEWER_TOKEN: "t0ken", XDCSTORE_LISTEN: `127.0.0.1:${PORT}` } });
    for (let i = 0; i < 50; i++) {
      if (await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("server did not start");
  });
  test.afterAll(() => server?.kill());

  test("API needs a reviewer session", async ({ request }) => {
    expect((await request.get("/api/submissions")).status()).toBe(401);
  });

  test("sign in, test with two members, approve and merge", async ({ page }) => {
    await page.goto("/review");
    await page.fill('input[name="token"]', "t0ken");
    await page.click("button.primary");
    await page.click(".list a.card");
    await expect(page.locator("section.card .badge.ok")).toHaveText("checks passed");

    await page.click('button[data-key="test"]');
    const alice = page.frameLocator('iframe[title="Member 1"]'), bob = page.frameLocator('iframe[title="Member 2"]');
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
    await page.click("text=Approve and merge");
    await page.click("#dlg-ok");
    await expect(page.locator(".toast")).toHaveText("Approved and merged.");
    const actions = fs.readFileSync(path.join(dir, "forge", "actions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(actions.map((a) => a.action)).toEqual(["merge", "commit", "comment"]);
    expect(actions[0].sha).toBe("abc123def4567890");
    expect(actions[1].files).toEqual(["site/screenshots/shared-list/1.jpg"]);
  });
});
