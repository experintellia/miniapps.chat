// Download counts in the Rust service (server/). Runs when XDCSTORE_BIN points at a built binary, like
// review-ui.spec.mjs; skipped otherwise.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BIN, startService, startHere } from "./service.mjs";

const PORT = 8179, MASTODON = 8176;
const BASE = `http://127.0.0.1:${PORT}`;
const STORE = "http://127.0.0.1:4173"; // site/, from playwright.config.mjs
let svc, dir;

test.describe("download counts", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ baseURL: BASE });

  test.beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-downloads-"));
    // behind a "proxy", so the test can come from different addresses
    svc = await startService({ port: PORT, dir, mockPorts: { mastodon: MASTODON, misskey: 8177, loginbot: 8178 },
      env: { XDCSTORE_TRUST_PROXY: "1", XDCSTORE_APPS: `${STORE}/apps.json`, XDCSTORE_REVIEWERS: `fedi:@rita@127.0.0.1:${MASTODON}` } });
  });
  test.afterAll(async () => { await svc?.stop(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const count = (app, ip) => fetch(`${BASE}/api/downloads/${app}/count?t=1`, { headers: { "x-forwarded-for": ip } }).then((r) => r.status);

  test("counts a client once per app, only for apps in the store", async ({ page }) => {
    expect(await count("md-docs", "192.0.2.1")).toBe(204);
    expect(await count("md-docs", "192.0.2.1")).toBe(204); // a double tap: fine, but not counted again
    expect(await count("md-docs", "192.0.2.2")).toBe(204);
    expect(await count("halvsies", "192.0.2.1")).toBe(204);
    expect(await count("made-up", "192.0.2.1")).toBe(404);

    // Delta Chat Desktop's list: counted in the same way, then sent on to the file in the store
    const file = async (app, ip, method = "GET") => {
      const r = await fetch(`${BASE}/api/downloads/${app}/file`, { method, redirect: "manual", headers: { "x-forwarded-for": ip } });
      return [r.status, r.headers.get("location")];
    };
    const halvsies = [302, `${STORE}/apps/halvsies.xdc`];
    expect(await file("halvsies", "192.0.2.3")).toEqual(halvsies);
    expect(await file("halvsies", "192.0.2.1")).toEqual(halvsies); // counted above already
    expect(await file("halvsies", "192.0.2.4", "HEAD")).toEqual(halvsies); // the build asking: not counted
    expect(await file("brand-new-app", "192.0.2.1")).toEqual([302, `${STORE}/apps/brand-new-app.xdc`]); // not in our copy of the list yet
    expect(await file("..%2Fsecret", "192.0.2.1")).toEqual([404, null]);
    expect(await file("https:%2F%2Fevil.example%2Fx", "192.0.2.1")).toEqual([404, null]);

    expect((await fetch(`${BASE}/api/downloads`)).status).toBe(401);
    await page.goto("/downloads");
    await expect(page).toHaveURL(/\/login\?next=(%2F|\/)downloads$/);
    // the reviewer signs in with a Fediverse account (on a mock Mastodon server)
    await svc.mocks.asMastodon({ username: "rita", display_name: "Rita Reviewer" });
    await page.request.get(`${BASE}/auth/fediverse?start=${await startHere(page.request, BASE)}&instance=${svc.mocks.mastodon}&next=/downloads`, { headers: { "x-forwarded-for": "192.0.2.50" } });
    await page.goto("/downloads");
    await expect(page.locator("#rows tr")).toHaveText(["Halvsies22", "MD-Docs22"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("saves no address", () => {
    const files = fs.readdirSync(path.join(dir, "data")).filter((f) => f.startsWith("xdcstore.sqlite"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(fs.readFileSync(path.join(dir, "data", f)).includes("192.0.2.")).toBe(false);
  });
});
