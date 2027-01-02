// Favourites that follow the account, end to end: the real service and two "devices" (browser contexts).
// Needs XDCSTORE_BIN.
import { test, expect, devices } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8241, STORE = 4187, MASTODON = 8242;
let svc, store;

const favs = (page) => page.evaluate(() => getFavs());
const idle = (page) => page.evaluate(async () => { await favWork; });
async function open(page) {
  await page.goto(`${store.base}/#profile`);
  await page.waitForFunction(() => allApps.length > 0);
}
async function signIn(page, username) {
  await svc.mocks.asMastodon({ username, display_name: username });
  await page.evaluate(() => openSignIn());
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof favSync !== "undefined" && favSync !== null);
  await idle(page);
}
async function heart(page, id) {
  await page.evaluate((id) => { location.hash = `#app/${id}`; }, id);
  await page.click(`#detail [data-fav="${id}"]`);
  await page.click("#detail-back");
  await idle(page);
}
// what the service has for the account that is signed in here
const saved = (page) => page.evaluate(() => svc("/api/favourites"));
async function device(browser) {
  const context = await browser.newContext({ ...devices["iPhone 14"], defaultBrowserType: undefined, serviceWorkers: "block" });
  return context.newPage();
}

test.describe("favourites in the account", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8243, loginbot: 8244 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("signing in merges them, and changes reach the other device", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    await open(a);
    await expect(a.locator("#fav-where")).toHaveText("Only saved on this device");
    await expect(a.locator("#fav-note")).toContainText("Sign in to keep them");
    await expect(a.locator("#fav-sync")).toBeHidden();
    await heart(a, "md-docs");
    await signIn(a, "merge");
    await expect(a.locator("#fav-where")).toHaveText("Synced");
    await expect(a.locator("#fav-note")).toContainText("Saved with your account");
    await expect(a.locator("#fav-sync input")).toBeChecked();

    await open(b);
    await heart(b, "test-tool-5");
    await signIn(b, "merge");
    expect(await favs(b)).toEqual(["md-docs", "test-tool-5"]);
    await a.reload();
    await expect.poll(() => favs(a)).toEqual(["md-docs", "test-tool-5"]);

    // removed on one device: gone on the other, and not brought back by it
    await heart(a, "md-docs");
    await b.reload();
    await expect.poll(() => favs(b)).toEqual(["test-tool-5"]);
    expect((await saved(a)).apps).toEqual(["test-tool-5"]);
  });

  test("a change made without a connection is sent later, over the account's newer list", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    for (const p of [a, b]) { await open(p); await signIn(p, "offline"); }
    await heart(a, "md-docs");
    await b.reload();
    await expect.poll(() => favs(b)).toEqual(["md-docs"]);
    await b.route("**/api/favourites", (r) => r.abort());
    await heart(b, "md-docs");
    await expect(b.locator("#fav-where")).toHaveText("Not synced right now");
    expect(await favs(b)).toEqual([]);
    await heart(a, "test-game-8");
    await b.unroute("**/api/favourites");
    await b.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(b.locator("#fav-where")).toHaveText("Synced");
    expect(await favs(b)).toEqual(["test-game-8"]);
    expect((await saved(b)).apps).toEqual(["test-game-8"]);
  });

  test("a heart tapped while a sync is on its way isn't lost", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await signIn(a, "race");
    let go;
    const gate = new Promise((r) => { go = r; });
    await a.route("**/api/favourites", async (r) => { const res = await r.fetch(); await gate; await r.fulfill({ response: res }); }, { times: 1 });
    await a.evaluate(() => { queueFavSync(); setFavs(["md-docs"]); favChanged("md-docs", true); });
    go();
    await idle(a);
    expect(await favs(a)).toEqual(["md-docs"]);
    expect((await saved(a)).apps).toEqual(["md-docs"]);
  });

  test("turning it off deletes them on the server and keeps them here", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    for (const p of [a, b]) { await open(p); await signIn(p, "off"); }
    await heart(a, "md-docs");
    await b.reload();
    await expect.poll(() => favs(b)).toEqual(["md-docs"]);
    await a.click("#fav-sync");
    await expect(a.locator("#fav-where")).toHaveText("Only saved on this device");
    await expect(a.locator("#status")).toContainText("deleted from our server");
    expect(await saved(a)).toEqual({ sync: false, apps: [] });
    await heart(a, "test-tool-5");
    expect((await saved(a)).apps).toEqual([]);
    // the other device notices, and keeps its list too
    await b.reload();
    await expect(b.locator("#fav-sync input")).not.toBeChecked();
    await expect(b.locator("#fav-where")).toHaveText("Only saved on this device");
    expect(await favs(b)).toEqual(["md-docs"]);
    // on again: what is on this device goes into the account
    await a.click("#fav-sync");
    await expect(a.locator("#fav-where")).toHaveText("Synced");
    await expect.poll(async () => (await saved(a)).apps).toEqual(["md-docs", "test-tool-5"]);
    // turned off, signing out leaves the only copy alone
    await a.click("#fav-sync");
    await expect(a.locator("#fav-where")).toHaveText("Only saved on this device");
    await a.evaluate(() => signOut());
    expect(await favs(a)).toEqual(["md-docs", "test-tool-5"]);
  });

  test("signing out takes them off the device, for the next person too", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "first");
    await a.evaluate(() => signOut());
    expect(await favs(a)).toEqual([]);
    expect(await a.evaluate(() => [favAccount(), localStorage.getItem("xs_fav_pending")])).toEqual([null, null]);
    await expect(a.locator("#fav-note")).toContainText("Sign in");
    await signIn(a, "second");
    expect(await saved(a)).toEqual({ sync: true, apps: [] });
    await a.evaluate(() => signOut());
    await signIn(a, "first");
    expect(await favs(a)).toEqual(["md-docs"]);
  });

  test("a sign-in that ran out keeps them, and changes made since are sent", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "expired");
    await a.evaluate(async () => { const t = storeToken(); await svc("/api/logout", { method: "POST" }); localStorage.setItem("xs_token", t); });
    await heart(a, "test-tool-5");
    await expect(a.locator("#fav-note")).toContainText("Sign in again");
    await heart(a, "md-docs");
    expect(await favs(a)).toEqual(["test-tool-5"]);
    await signIn(a, "expired");
    expect((await saved(a)).apps).toEqual(["test-tool-5"]);
  });

  test("deleting the account deletes them on the server, not on this device", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "gone");
    await expect(a.locator("#p-delete-text")).toContainText("favourites");
    await a.click("#p-delete");
    await a.click("#p-delete-yes");
    await expect(a.locator("#fav-where")).toHaveText("Only saved on this device");
    expect(await favs(a)).toEqual(["md-docs"]);
    const b = await device(browser);
    await open(b);
    await signIn(b, "gone");
    expect((await saved(b)).apps).toEqual([]);
  });

  test("leaving the beta keeps them on the device, and an older service only hides the switch", async ({ browser }) => {
    const beta = await startStore({ port: 4188, service: svc.base, beta: "on" });
    try {
      const a = await device(browser);
      await a.goto(`${beta.base}/#profile`);
      await expect(a.locator("#fav-note")).toBeHidden(); // nothing to sign in to
      await expect(a.locator("#fav-where")).toHaveText("Only saved on this device");
      await a.evaluate(() => { localStorage.setItem("favourites", '["md-docs"]'); localStorage.setItem("xs_token", "x"); localStorage.setItem("xs_fav_account", "1"); });
      await a.goto(`${beta.base}/?beta=0#profile`);
      expect(await a.evaluate(() => [getFavs(), favAccount()])).toEqual([["md-docs"], null]);
    } finally { beta.stop(); }
    const b = await device(browser);
    await open(b);
    await b.route("**/api/favourites", (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } }));
    await heart(b, "md-docs");
    await svc.mocks.asMastodon({ username: "old" });
    await b.evaluate(() => openSignIn());
    await b.fill("#si-instance", svc.mocks.mastodon);
    await b.click("#si-fedi button");
    await b.waitForFunction(() => typeof me !== "undefined" && me);
    await expect(b.locator("#fav-where")).toHaveText("Only saved on this device");
    await expect(b.locator("#fav-sync")).toBeHidden();
    expect(await favs(b)).toEqual(["md-docs"]);
  });
});
