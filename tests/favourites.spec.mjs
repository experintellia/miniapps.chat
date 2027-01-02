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
// the switch is in "Your account"; the words next to the favourites lead there
async function toggleSync(page) {
  await page.click("#fav-where button");
  await page.click("#fav-sync");
  await idle(page);
  await page.click("#account [data-close]");
  await expect(page.locator("#account")).toBeHidden();
}
// what the service has for the account that is signed in here
const saved = (page) => page.evaluate(async () => { const { version, ...list } = await svc("/api/favourites"); return list; });
// each one with its own address, or all these sign-ins would hit the limit per address
let devicesMade = 0;
async function device(browser) {
  const context = await browser.newContext({ ...devices["iPhone 14"], defaultBrowserType: undefined, serviceWorkers: "block" });
  const address = `192.0.2.${++devicesMade}`; // only on sign-ins: on API calls it would need CORS permission
  await context.route(`${svc.base}/auth/**`, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": address } }));
  return context.newPage();
}

test.describe("favourites in the account", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8243, loginbot: 8244 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_TRUST_PROXY: "1" } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("signing in merges them, and changes reach the other device", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    await open(a);
    await expect(a.locator("#fav-where")).toHaveText(/^Only on this device/);
    await expect(a.locator("#fav-where")).toHaveText("Only on this device · Sign in");
    await expect(a.locator("#fav-sync")).toBeHidden();
    await heart(a, "md-docs");
    await signIn(a, "merge");
    await expect(a.locator("#fav-where")).toHaveText("Synced ›");
    await expect(a.locator("#fav-sync")).toContainText("Saved with your account");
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

  test("changes show on the other device by themselves", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    const asked = [], lives = [];
    for (const p of [a, b]) { await open(p); await signIn(p, "live"); await p.waitForFunction(() => live && !liveTimer); }
    await a.waitForTimeout(300);
    for (const p of [a, b]) p.on("request", (r) => { if (r.method() !== "OPTIONS") /\/api\/live$/.test(r.url()) ? lives.push(1) : /\/api\/favourites$/.test(r.url()) && asked.push(r.method()); });
    await heart(a, "md-docs");
    await expect.poll(() => favs(b)).toEqual(["md-docs"]);
    await expect(b.locator("#fav-list")).toContainText("MD-Docs");
    await heart(b, "md-docs");
    await expect.poll(() => favs(a)).toEqual([]);
    await a.waitForTimeout(300);
    expect(asked.filter((m) => m === "POST").length).toBe(2);
    expect(asked.length).toBe(4); // each change: sent once by its device, fetched once by the other
    expect(lives).toEqual([]); // still the same connections

    // not on the screen: no connection; back on it: what changed meanwhile, without asking when nothing did
    const show = (p, on) => p.evaluate((on) => { Object.defineProperty(document, "hidden", { value: !on, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, on);
    await show(b, false);
    expect(await b.evaluate(() => live)).toBe(null);
    await heart(a, "test-tool-5");
    await b.waitForTimeout(300);
    expect(await favs(b)).toEqual([]);
    await show(b, true);
    await expect.poll(() => favs(b)).toEqual(["test-tool-5"]);
    asked.length = 0;
    await show(b, false);
    await show(b, true);
    await b.waitForTimeout(500);
    expect(asked).toEqual([]);
    expect(await b.evaluate(() => !!live)).toBe(true);

    // turned off on one device: the other one knows and keeps its list
    await toggleSync(a);
    await expect(b.locator("#fav-where")).toHaveText(/^Only on this device/);
    expect(await favs(b)).toEqual(["test-tool-5"]);
    expect(await b.evaluate(() => !!live)).toBe(true); // for the app lists
  });

  test("the live connection comes back by itself, and ends with the sign-in", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    await b.route("**/api/live", (r) => r.abort());
    for (const p of [a, b]) { await open(p); await signIn(p, "again"); }
    await heart(a, "md-docs");
    expect(await favs(b)).toEqual([]);
    await b.unroute("**/api/live");
    await expect.poll(() => favs(b), { timeout: 10_000 }).toEqual(["md-docs"]);
    await a.evaluate(() => signOut());
    expect(await a.evaluate(() => [live, liveTimer])).toEqual([null, null]);
    expect(await favs(b)).toEqual(["md-docs"]);
    // the account is deleted on another device: this one is signed out, and keeps its list
    await signIn(a, "again");
    await a.evaluate(() => svc("/api/me", { method: "DELETE" }));
    await expect(b.locator("#fav-where")).toHaveText("Only on this device · Sign in again", { timeout: 10_000 });
    expect(await favs(b)).toEqual(["md-docs"]);
  });

  test("a change made without a connection is sent later, over the account's newer list", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    for (const p of [a, b]) { await open(p); await signIn(p, "offline"); }
    await heart(a, "md-docs");
    await b.reload();
    await expect.poll(() => favs(b)).toEqual(["md-docs"]);
    await b.route("**/api/favourites", (r) => r.abort());
    await heart(b, "md-docs");
    await expect(b.locator("#fav-where")).toHaveText(/^Not synced right now/);
    expect(await favs(b)).toEqual([]);
    await heart(a, "test-game-8");
    await b.unroute("**/api/favourites");
    await b.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(b.locator("#fav-where")).toHaveText("Synced ›");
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
    await toggleSync(a);
    await expect(a.locator("#fav-where")).toHaveText(/^Only on this device/);
    await expect(a.locator("#status")).toContainText("deleted from our server");
    expect(await saved(a)).toEqual({ sync: false, apps: [] });
    await heart(a, "test-tool-5");
    expect((await saved(a)).apps).toEqual([]);
    // the other device notices, and keeps its list too
    await b.reload();
    await expect(b.locator("#fav-sync input")).not.toBeChecked();
    await expect(b.locator("#fav-where")).toHaveText(/^Only on this device/);
    expect(await favs(b)).toEqual(["md-docs"]);
    // on again: what is on this device goes into the account
    await toggleSync(a);
    await expect(a.locator("#fav-where")).toHaveText("Synced ›");
    await expect.poll(async () => (await saved(a)).apps).toEqual(["md-docs", "test-tool-5"]);
    // turned off, signing out leaves the only copy alone
    await toggleSync(a);
    await expect(a.locator("#fav-where")).toHaveText(/^Only on this device/);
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
    await expect(a.locator("#fav-where")).toContainText("Sign in");
    await signIn(a, "second");
    expect(await saved(a)).toEqual({ sync: true, apps: [] });
    await a.evaluate(() => signOut());
    await signIn(a, "first");
    expect(await favs(a)).toEqual(["md-docs"]);
  });

  test("turned off on another device: signing out here keeps the list", async ({ browser }) => {
    const a = await device(browser), b = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "elsewhere");
    await b.route("**/api/live", (r) => r.abort());
    await open(b);
    await signIn(b, "elsewhere");
    await toggleSync(a);
    await expect(a.locator("#fav-where")).toHaveText(/^Only on this device/);
    await expect(b.locator("#fav-where")).toHaveText("Synced ›"); // doesn't know yet
    await b.evaluate(() => signOut());
    expect(await favs(b)).toEqual(["md-docs"]);
  });

  for (const online of [true, false]) test(`turned off, but the answer got lost: signing out keeps the list (${online ? "online" : "offline"} again)`, async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, online ? "lost1" : "lost2");
    await a.route("**/api/favourites", async (r) => { if (r.request().method() === "PUT") await r.fetch(); await r.abort(); });
    await toggleSync(a);
    await expect(a.locator("#fav-sync + .inline-error")).toContainText("Not changed");
    if (online) await a.unroute("**/api/favourites");
    await a.evaluate(() => signOut());
    expect(await favs(a)).toEqual(["md-docs"]);
  });

  test("another tab that signs out and in as somebody else takes this one along", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "tabone");
    const b = await a.context().newPage();
    await open(b);
    await expect(b.locator("#fav-where")).toHaveText("Synced ›");
    await b.evaluate(() => signOut());
    await expect(a.locator("#fav-where")).toContainText("Sign in");
    expect(await a.evaluate(() => me)).toBe(null);
    await signIn(b, "tabtwo");
    await expect.poll(() => a.evaluate(() => me?.name)).toBe("tabtwo");
    await expect(a.locator("#fav-where")).toHaveText("Synced ›");
    await heart(a, "test-tool-5");
    expect(await saved(b)).toEqual({ sync: true, apps: ["test-tool-5"] });
    expect(await a.evaluate(() => favAccount() === String(me.id))).toBe(true);
  });

  for (const ranOut of [false, true]) test(`coming back from the service's /login as somebody else (earlier sign-in ${ranOut ? "ran out" : "still there"})`, async ({ browser }) => {
    const a = await device(browser), old = ranOut ? "oldout" : "old1", now = ranOut ? "newout" : "new1";
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, old);
    if (ranOut) await a.evaluate(async () => { const t = storeToken(); await svc("/api/logout", { method: "POST" }); localStorage.setItem("xs_token", t); });
    if (ranOut) await heart(a, "test-tool-5"); // never sent
    await svc.mocks.asMastodon({ username: now, display_name: now });
    await a.goto(`${svc.base}/login`);
    await a.fill('input[name="instance"]', svc.mocks.mastodon);
    await a.click("text=Continue");
    await expect(a).toHaveURL(`${store.base}/#profile`);
    await a.waitForFunction((n) => me?.name === n && favSync !== null, now);
    await idle(a);
    // the earlier account's favourites are no business of the new one; a heart that was never sent isn't lost
    const list = ranOut ? ["test-tool-5"] : [];
    expect(await favs(a)).toEqual(list);
    expect((await saved(a)).apps).toEqual(list);
    expect(await a.evaluate(() => localStorage.getItem("xs_fav_previous"))).toBe(null);
    await a.evaluate(() => signOut());
    await signIn(a, old);
    expect(await favs(a)).toEqual(["md-docs"]);
  });

  test("signed out on the service's side: the same person gets everything back, the next person nothing", async ({ browser }) => {
    const a = await device(browser);
    const endSession = () => a.evaluate(async () => { const t = storeToken(); await svc("/api/logout", { method: "POST" }); localStorage.setItem("xs_token", t); });
    await open(a);
    await heart(a, "md-docs");
    await expect(a.locator("#p-ended")).toBeHidden();
    await signIn(a, "shared1");
    await endSession();
    await open(a);
    await a.reload();
    await expect(a.locator("#p-ended")).toContainText("You were signed out on this device");
    await a.reload();
    await expect(a.locator("#p-ended")).toBeVisible(); // until the next sign-in
    await expect(a.locator("#fav-where")).toHaveText("Only on this device · Sign in again");
    expect(await favs(a)).toEqual(["md-docs"]); // until the next sign-in
    await signIn(a, "shared1");
    expect(await favs(a)).toEqual(["md-docs"]);
    await endSession();
    await a.reload();
    await expect(a.locator("#fav-where")).toHaveText("Only on this device · Sign in again");
    await signIn(a, "shared2");
    await expect(a.locator("#p-ended")).toBeHidden();
    expect(await favs(a)).toEqual([]);
    expect(await saved(a)).toEqual({ sync: true, apps: [] });
  });

  test("switching on says it worked only if it did", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "halfway");
    await toggleSync(a);
    await expect(a.locator("#status")).toContainText("Syncing is off");
    await a.route("**/api/favourites", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
    await toggleSync(a);
    await expect(a.locator("#fav-where")).toHaveText(/^Not synced right now/);
    await idle(a);
    await expect(a.locator("#status")).not.toContainText("are synced");
  });

  test("a sign-in that ran out keeps them, and changes made since are sent", async ({ browser }) => {
    const a = await device(browser);
    await open(a);
    await heart(a, "md-docs");
    await signIn(a, "expired");
    await a.evaluate(async () => { const t = storeToken(); await svc("/api/logout", { method: "POST" }); localStorage.setItem("xs_token", t); });
    await heart(a, "test-tool-5");
    await expect(a.locator("#fav-where")).toHaveText("Only on this device · Sign in again");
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
    await a.click("#p-account-row");
    await expect(a.locator("#p-signout-sum")).toContainText("Synced favourites go off this device");
    await a.click("#p-delete");
    await a.click("#p-delete-yes");
    await expect(a.locator("#fav-where")).toHaveText(/^Only on this device/);
    expect(await favs(a)).toEqual(["md-docs"]);
    const b = await device(browser);
    await open(b);
    await signIn(b, "gone");
    expect((await saved(b)).apps).toEqual([]);
  });

  test("leaving the submissions beta leaves the sign-in alone, and an older service only hides the switch", async ({ browser }) => {
    const beta = await startStore({ port: 4188, service: svc.base, beta: "on" });
    try {
      const a = await device(browser);
      await a.goto(`${beta.base}/#profile`);
      await expect(a.locator("#fav-where button")).toHaveCount(1); // sign-in is there without ?beta=1
      await a.evaluate(() => { localStorage.setItem("favourites", '["md-docs"]'); localStorage.setItem("xs_token", "x"); localStorage.setItem("xs_fav_account", "1"); });
      await a.goto(`${beta.base}/?beta=0#profile`);
      expect(await a.evaluate(() => [getFavs(), favAccount(), localStorage.getItem("xs_token")])).toEqual([["md-docs"], "1", "x"]);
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
    await expect(b.locator("#fav-where")).toHaveText(/^Only on this device/);
    await expect(b.locator("#fav-sync")).toBeHidden();
    expect(await favs(b)).toEqual(["md-docs"]);
  });
});
