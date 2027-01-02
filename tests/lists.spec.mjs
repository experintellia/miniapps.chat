// Your own app lists (server/src/lists.rs) in the store: made, changed, synced live, and read through a store address.
// Needs XDCSTORE_BIN.
import { test, expect, devices } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";
import { axe } from "./axe.mjs";

const PORT = 8361, STORE = 4193, MASTODON = 8362;
const phone = { ...devices["iPhone 14"], defaultBrowserType: undefined, serviceWorkers: "block", bypassCSP: true };
let svc, store, devicesMade = 0;

async function device(browser, username, { newcomer = false } = {}) {
  const context = await browser.newContext(phone), address = `192.0.2.${++devicesMade}`;
  await context.route(`${svc.base}/auth/**`, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": address } }));
  if (!newcomer) await context.addInitScript(() => localStorage.setItem("xs_lists_intro", "1"));
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(`${store.base}/#profile`);
  await page.waitForFunction(() => allApps.length > 0);
  if (!username) return page;
  await svc.mocks.asMastodon({ username, display_name: username });
  await page.evaluate(() => openSignIn());
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof lists !== "undefined" && lists !== null && typeof live !== "undefined" && live && !liveTimer);
  return page;
}
const sendFrom = (page, name) => page.evaluate((n) => sendList("/api/lists", { method: "POST", body: { name: n } }), name);
const idle = (page) => page.evaluate(async () => { await listWork; });
const saved = (page) => page.evaluate(async () => { await listWork; return (await svc("/api/lists")).lists.map(({ id, ...l }) => l); });
const names = (page, box) => page.locator(`${box} li b`).allTextContents();
async function newList(page, name) {
  await page.fill("#ln-name", name);
  await page.click("#ln-form .solid");
  await expect(page.locator("#list-new")).toBeHidden();
}
const sound = async (page) => {
  expect(await axe(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
};

test.describe("your own app lists", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8363, loginbot: 8364 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_TRUST_PROXY: "1" } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });
  test.describe.configure({ mode: "serial" });

  test("make a list, fill it, sort it, rename it, delete it", async ({ browser }) => {
    const page = await device(browser, "maker");
    await expect(page.locator("#p-soon-lists")).toBeHidden();
    await page.click("#p-lists-row");
    await sound(page);
    await page.click("#lists-new");
    await page.click("#ln-form .solid");
    await expect(page.locator("#ln-name-error")).toHaveText("Please give the list a name.");
    await newList(page, "For <b>Grandma</b>");
    await expect(page.locator("#list-title")).toHaveText("For <b>Grandma</b>"); // shown as it was typed
    await expect(page.locator("#list-apps")).toContainText("No apps yet");

    await page.click("#list-add");
    await page.fill("#la-search", "md-docs");
    await page.click('#la-apps button[aria-label="MD-Docs in this list"]');
    await expect(page.locator('#la-apps button[aria-label="MD-Docs in this list"]')).toHaveAttribute("aria-pressed", "true");
    await page.fill("#la-search", "");
    for (const n of [5, 6]) await page.click(`#la-apps button[aria-label="Test Tool 5 in this list"]`.replace("5", n));
    await expect(page.locator("#la-to")).toContainText("3 apps");
    await sound(page);
    await page.click("#listadd .bar-btn");
    expect(await names(page, "#list-apps")).toEqual(["MD-Docs", "Test Tool 5", "Test Tool 6"]);
    await sound(page);

    await page.click("#list-edit");
    const up = page.locator('#le-apps button[aria-label="Move Test Tool 6 up"]');
    await up.click();
    await up.click();
    await expect(up).toBeFocused(); // also at the top, where it does nothing
    await expect(up).toHaveAttribute("aria-disabled", "true");
    await up.press("Enter");
    await page.click('#le-apps button[aria-label="Remove Test Tool 5"]');
    await page.fill("#le-note", "Tap Get.\nThen pick our chat.");
    await page.fill("#le-name", "For Grandma");
    await sound(page);
    await page.click("#listedit .back"); // leaving saves the texts
    await expect(page.locator("#list-title")).toHaveText("For Grandma");
    expect(await names(page, "#list-apps")).toEqual(["Test Tool 6", "MD-Docs"]);
    expect(await saved(page)).toEqual([{ name: "For Grandma", note: "Tap Get.\nThen pick our chat.", apps: ["test-tool-6", "md-docs"] }]);

    await page.reload(); // on the list's own address
    await expect(page.locator("#list-title")).toHaveText("For Grandma");
    await page.click("#list .back");
    await expect(page.locator("#lists-all li")).toHaveCount(1);
    await page.click("#lists-all button");
    await page.click("#list-edit");
    await page.click("#le-delete");
    await page.click("#le-yes");
    await expect(page.locator("#lists-title")).toBeVisible();
    await expect(page.locator("#lists-all li")).toHaveCount(0);
    expect(await saved(page)).toEqual([]);
    await page.click("#lists .back");
    await expect(page.locator("#view-profile h1")).toBeVisible(); // one step, not through the deleted list
    expect(page.errors).toEqual([]);
  });

  test("from an app's page, and live on the other device", async ({ browser }) => {
    const a = await device(browser, "both"), b = await device(browser, "both");
    await a.evaluate(() => { location.hash = "#app/md-docs"; });
    await a.click("#detail .list-btn");
    await expect(a.locator("#ln-title")).toHaveText("New list with MD-Docs"); // no lists yet: straight to a new one
    await newList(a, "Work");
    await expect(b.locator("#p-lists-sum")).toHaveText("Work");
    await a.evaluate(() => { location.hash = "#app/test-tool-5"; });
    await a.click("#detail .list-btn");
    await sound(a);
    await a.check("#lp-lists input");
    await b.click("#p-lists-row");
    await expect(b.locator("#lists-all")).toContainText("2 apps");
    await b.click("#lists-all button");
    await a.uncheck("#lp-lists input");
    await expect(b.locator("#list-apps .tile")).toHaveCount(1);
    // both change it at once: nobody's change is lost
    await Promise.all([a.check("#lp-lists input"), b.evaluate(() => changeList(lists[0].id, { add: ["test-tool-6"] }))]);
    await idle(a); await idle(b);
    expect((await saved(a))[0].apps.sort()).toEqual(["md-docs", "test-tool-5", "test-tool-6"]);
    // deleted there while it is open here
    await a.evaluate(() => sendList(`/api/lists/${lists[0].id}`, { method: "DELETE" }));
    await expect(b.locator("#lists-title")).toBeVisible();
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  test("without a connection nothing pretends to be saved", async ({ browser }) => {
    const page = await device(browser, "offline");
    await page.click("#p-lists-row");
    await page.click("#lists-new");
    await newList(page, "Trip");
    await page.context().setOffline(true);
    await page.click("#list-add");
    await page.click('#la-apps button[aria-label="MD-Docs in this list"]');
    await expect(page.locator("#listadd .list-error")).toContainText("Not saved");
    await expect(page.locator('#la-apps button[aria-label="MD-Docs in this list"]')).toHaveAttribute("aria-pressed", "false");
    await page.context().setOffline(false);
    await page.click('#la-apps button[aria-label="MD-Docs in this list"]');
    await expect(page.locator("#listadd .list-error")).toBeHidden();
    expect((await saved(page))[0].apps).toEqual(["md-docs"]);
    // signing out takes them off the device
    await page.evaluate(() => signOut());
    await expect(page.locator("#lists .signed-out button")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("Trip");
    expect(page.errors).toEqual([]);
  });

  test("a change that waits doesn't end up in another account", async ({ browser }) => {
    const ann = await device(browser, "waiting"), bo = await device(browser, "other");
    const token = await bo.evaluate(() => storeToken());
    let answer;
    const held = new Promise((r) => { answer = r; });
    await ann.route("**/api/lists", async (r) => { if (r.request().method() === "POST") await held; await r.continue(); }, { times: 1 });
    await ann.evaluate(() => { for (const name of ["First", "Second"]) window.last = sendList("/api/lists", { method: "POST", body: { name } }); });
    await ann.waitForTimeout(200);
    const tab = await ann.context().newPage(); // another tab signs in as Bo
    await tab.goto(`${store.base}/`);
    await tab.evaluate((t) => localStorage.setItem("xs_token", t), token);
    await ann.waitForFunction((t) => meToken === t, token);
    answer();
    expect(await ann.evaluate(() => window.last)).toBe(null);
    expect(await saved(bo)).toEqual([]);
    await ann.waitForFunction(() => listsKnown !== null);
    expect(await ann.evaluate(() => lists)).toEqual([]);
    expect([...ann.errors, ...bo.errors]).toEqual([]);
  });

  test("a change right after a reload, before the service has answered", async ({ browser }) => {
    const page = await device(browser, "reload");
    await page.evaluate(() => sendList("/api/lists", { method: "POST", body: { name: "Early" } }));
    const add = () => page.evaluate(() => { const early = meToken === null; changeList(lists[0].id, { add: ["md-docs"] }); return early; });
    await page.route(`${svc.base}/api/**`, (r) => r.abort());
    await page.reload();
    expect(await add()).toBe(true);
    await page.evaluate(() => listWork);
    await expect(page.locator("#status")).toContainText("Not saved");
    expect(await page.evaluate(() => lists.map((l) => [l.name, l.apps]))).toEqual([["Early", []]]);
    await page.unroute(`${svc.base}/api/**`);
    let answer;
    const held = new Promise((r) => { answer = r; });
    await page.route("**/api/me", async (r) => { await held; await r.continue(); });
    await page.reload();
    expect(await add()).toBe(true);
    await page.evaluate(() => listWork);
    answer();
    expect((await saved(page))[0].apps).toEqual(["md-docs"]);
    expect(page.errors).toEqual([]);
  });

  test("the introduction: by itself the first time, then from the question mark", async ({ browser }) => {
    const page = await device(browser, "newcomer", { newcomer: true }), intro = page.locator("#lists-intro");
    await page.click("#p-lists-row");
    await expect(intro).toBeVisible();
    await sound(page);
    await page.click("#li-done");
    await expect(intro).toBeHidden();
    await page.reload();
    await page.waitForFunction(() => listsKnown !== null);
    await expect(page.locator("#lists-new")).toBeVisible();
    await expect(intro).toBeHidden();
    await page.click("#lists-help");
    await expect(intro).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#lists-help")).toBeFocused();
    await sound(page);
    // signed out the button is there too
    const out = await device(browser, null, { newcomer: true });
    await out.evaluate(() => { location.hash = "#lists"; });
    await out.click("#lists-help");
    await expect(out.locator("#lists-intro")).toBeVisible();
    // somebody who has lists knows them already
    await sendFrom(page, "Trip");
    const second = await device(browser, "newcomer", { newcomer: true });
    await second.click("#p-lists-row");
    await expect(second.locator("#lists-all li")).toHaveCount(1);
    await expect(second.locator("#lists-intro")).toBeHidden();
    expect([...page.errors, ...out.errors, ...second.errors]).toEqual([]);
  });

  test("signed out: the button asks to sign in, and an app that left the store is named", async ({ browser }) => {
    const out = await device(browser);
    await out.evaluate(() => { location.hash = "#app/md-docs"; });
    await out.click("#detail .list-btn");
    await expect(out.locator("#signin-why")).toContainText("your own app lists");

    const page = await device(browser, "gone");
    await page.evaluate(() => svc("/api/lists", { method: "POST", body: { name: "Old", add: ["left-the-store", "md-docs"] } }));
    await page.evaluate(() => queueLists(loadLists));
    await page.click("#p-lists-row");
    await expect(page.locator("#lists-all")).toContainText("1 app");
    await page.click("#lists-all button");
    await expect(page.locator("#list-apps")).toContainText("One app isn't in the store anymore.");
    await page.click("#list-edit");
    await expect(page.locator("#le-apps .gone")).toContainText("Not in the store anymore");
    await page.click('#le-apps button[aria-label="Remove left-the-store"]');
    await expect(page.locator("#le-apps li")).toHaveCount(1);

    // the store address shows them, and can't change them
    const key = await page.evaluate(async () => { await listWork; return (await svc("/api/address", { method: "POST" })).key; });
    const reader = await device(browser);
    await reader.goto(`${store.base}/?x#my=${key}`);
    await reader.waitForFunction(() => my?.state === "ok");
    await reader.evaluate(() => { location.hash = "#profile"; });
    await expect(reader.locator("#p-mylists")).toContainText("Old");
    await sound(reader);
    await reader.click("#p-mylists button");
    await expect(reader.locator("#list-title")).toHaveText("Old");
    await expect(reader.locator("#list-apps .tile")).toHaveCount(1);
    await expect(reader.locator("#list-edit")).toBeHidden();
    await expect(reader.locator("#list-add")).toBeHidden();
    await reader.reload();
    await expect(reader.locator("#list-title")).toHaveText("Old");
    expect([...out.errors, ...page.errors, ...reader.errors]).toEqual([]);
  });
});
