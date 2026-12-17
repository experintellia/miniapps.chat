// Signing in from the store and on the service's own pages, against the real service binary and mock
// Fediverse servers and a mock deltachat-loginbot (tests/mock-providers.mjs). Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8201, STORE = 4181;
let svc, store;

test.describe("login", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: 8202, misskey: 8203, loginbot: 8204 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_MODERATORS: "fedi:@mo@127.0.0.1:8202" } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("sign in with Delta Chat from the store, keyed by the key fingerprint", async ({ page, request }) => {
    await page.goto(`${store.base}/#profile`);
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#p-signin-soon")).toBeHidden();
    await page.click("#p-signin-dc");
    await expect(page.locator("#signin")).toBeVisible();
    await page.click("#si-dc");
    // back in the store, on the screen we left from, with the token out of the address
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    await expect(page.locator("#signin-card .signin-text")).toContainText("Simon");
    await expect(page.locator("#signin-card .signin-text")).toContainText("Delta Chat");
    expect(page.url()).not.toContain("xs_token");
    const token = await page.evaluate(() => localStorage.getItem("xs_token"));
    const me = await (await request.get(`${svc.base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.identity).toBe("dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567");
  });

  test("a second relay on the same Delta Chat key is the same person", async ({ request }) => {
    // the loginbot reports the same fingerprint whatever relay the profile uses
    await svc.mocks.asDeltaChat({ username: "Simon (2nd relay)" });
    await request.get(`${svc.base}/auth/deltachat?next=/account`);
    const me = await (await request.get(`${svc.base}/api/me`)).json();
    expect(me).toMatchObject({ identity: "dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567", name: "Simon (2nd relay)" });
  });

  test("sign in with Mastodon from an app page, then sign out", async ({ page }) => {
    await svc.mocks.asMastodon({ username: "ann", display_name: "Ann Example" });
    await page.goto(`${store.base}/#app/md-docs`);
    await expect(page.locator("#detail")).toBeVisible();
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await expect(page.locator("#detail")).toBeVisible(); // back on the app page
    expect(page.url()).toMatch(/#app\/md-docs$/);
    await page.click("#detail-back");
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#signin-card .signin-text")).toContainText("@ann@127.0.0.1:8202");
    expect(svc.mocks.state.revoked).toBeGreaterThan(0); // the server's token was given back
    await page.click("#p-signout");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();
  });

  test("the app is registered once per server", async ({ request }) => {
    const before = svc.mocks.state.apps;
    await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/account`);
    await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/account`);
    expect(svc.mocks.state.apps).toBe(before);
  });

  test("Misskey and forks sign in with MiAuth", async ({ page }) => {
    await page.goto(`${svc.base}/login`);
    await page.fill('input[name="instance"]', `@kai@${svc.mocks.misskey}`);
    await page.click("text=Continue");
    await expect(page).toHaveURL(`${svc.base}/account`);
    await expect(page.locator("main")).toContainText("@kai@127.0.0.1:8203");
  });

  test("a server that can't be reached comes back as a message", async ({ page }) => {
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", "127.0.0.1:1");
    await page.click("#si-fedi button");
    await expect(page.locator("#signin-error")).toContainText("Couldn't sign in with 127.0.0.1:1");
  });

  test("a moderator sees their tools in the profile", async ({ page }) => {
    await svc.mocks.asMastodon({ username: "mo", display_name: "Mo Derator" });
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#p-staff")).toBeVisible();
    await expect(page.locator("#p-staff-list")).toContainText("Moderate reviews");
    await expect(page.locator("#p-staff-list")).not.toContainText("Review submissions");
  });

  test("logins only return to the store's origins", async ({ request }) => {
    const res = await request.get(`${svc.base}/auth/deltachat?return_to=https://evil.example/`, { maxRedirects: 0 });
    const state = new URL(res.headers().location).searchParams.get("state");
    const cb = await request.get(`${svc.base}/auth/deltachat/callback?code=x&state=${state}`, { maxRedirects: 0 });
    expect(cb.headers().location || "").not.toContain("evil.example");
  });
});
