// Download counts in the Rust service (server/). Runs when XDCSTORE_BIN points at a built binary, like
// review-ui.spec.mjs; skipped otherwise.
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BIN = process.env.XDCSTORE_BIN;
const PORT = 8188;
const BASE = `http://127.0.0.1:${PORT}`;
let server, dir;

test.describe("download counts", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ baseURL: BASE });

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-downloads-"));
    fs.mkdirSync(path.join(dir, "forge"));
    // behind a "proxy", so the test can come from different addresses
    server = spawn(BIN, [], { stdio: "inherit", env: { ...process.env, XDCSTORE_FORGE: "local", XDCSTORE_LOCAL_DIR: path.join(dir, "forge"),
      XDCSTORE_DATA: path.join(dir, "data"), XDCSTORE_REVIEWER_TOKEN: "t0ken", XDCSTORE_LISTEN: `127.0.0.1:${PORT}`,
      XDCSTORE_TRUST_PROXY: "1", XDCSTORE_APPS: "tests/fixtures/apps.json" } });
    for (let i = 0; i < 50; i++) {
      if (await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("server did not start");
  });
  test.afterAll(() => { server?.kill(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const count = (app, ip) => fetch(`${BASE}/api/downloads/${app}/count?t=1`, { headers: { "x-forwarded-for": ip } }).then((r) => r.status);

  test("counts a client once per app, only for apps in the store", async ({ page }) => {
    expect(await count("md-docs", "192.0.2.1")).toBe(204);
    expect(await count("md-docs", "192.0.2.1")).toBe(204); // a double tap: fine, but not counted again
    expect(await count("md-docs", "192.0.2.2")).toBe(204);
    expect(await count("halvsies", "192.0.2.1")).toBe(204);
    expect(await count("made-up", "192.0.2.1")).toBe(404);

    expect((await fetch(`${BASE}/api/downloads`)).status).toBe(401);
    await page.goto("/downloads");
    await expect(page).toHaveURL(/\/login$/);
    await page.fill("input[name=token]", "t0ken");
    await page.click("button");
    await page.click('nav a[href="/downloads"]');
    await expect(page.locator("#rows tr")).toHaveText(["md-docs22", "halvsies11"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("saves no address", () => {
    const files = fs.readdirSync(path.join(dir, "data")).filter((f) => f.startsWith("xdcstore.sqlite"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(fs.readFileSync(path.join(dir, "data", f)).includes("192.0.2.")).toBe(false);
  });
});
