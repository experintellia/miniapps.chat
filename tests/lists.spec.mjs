// Your own app lists (server/src/lists.rs) in the store: made, changed, synced live, and read through a store address.
// Needs XDCSTORE_BIN.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, devices } from "@playwright/test";
import { BIN, signInMastodon, startService, startStore } from "./service.mjs";
import { axe } from "./axe.mjs";

const PORT = 8371, STORE = 4193, MASTODON = 8372;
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-lists-")), catalog = JSON.parse(fs.readFileSync(new URL("./fixtures/apps.json", import.meta.url), "utf8"));
    fs.writeFileSync(path.join(dir, "apps.json"), JSON.stringify(catalog));
    fs.writeFileSync(path.join(dir, "xdcget-lock.json"), JSON.stringify(catalog.apps.map((a) => ({ app_id: a.id, name: a.name }))));
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8373, loginbot: 8374 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_TRUST_PROXY: "1", XDCSTORE_LINKS_URL: `http://localhost:${PORT}`, XDCSTORE_MODERATORS: `fedi:@mo@127.0.0.1:${MASTODON}`, XDCSTORE_APPS: path.join(dir, "apps.json") } });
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

  test("shared: a small store with only these apps, until the link is turned off", async ({ browser }) => {
    const page = await device(browser, "sharer");
    await page.evaluate(() => sendList("/api/lists", { method: "POST", body: { name: "For <b>Grandma</b>", note: "Call me!", add: ["md-docs", "data-dealer"] } }));
    await page.click("#p-lists-row");
    await page.click("#lists-all button");
    await page.click("#list-share");
    await expect(page.locator("#ls-facts")).toContainText("Not a parental lock");
    await sound(page);
    await page.click("#ls-make");
    await expect(page.locator("#ls-url")).toContainText("/list/");
    await sound(page);
    const url = await page.locator("#ls-url").textContent(), key = url.split("/").pop(), errors = [];
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await page.locator("#ls-see").getAttribute("href")).toBe(url);

    // somebody else, without an account
    const other = await (await browser.newContext({ ...phone })).newPage();
    other.on("pageerror", (e) => errors.push(e.message));
    await other.route("**/apps.json*", async (r) => {
      const data = await (await r.fetch()).json();
      for (const app of data.apps) app.screenshots = [1, 2, 3].map((n) => `screenshots/md-docs/${n}.webp`);
      await r.fulfill({ json: data });
    });
    await other.goto(url);
    await expect(other.locator("h1")).toHaveText("For <b>Grandma</b>");
    await expect(other.locator(".note")).toHaveText("Call me!");
    await expect(other.locator(".card h2")).toHaveText(["MD-Docs", "Data Dealer"]);
    expect(await other.locator(".card a").first().getAttribute("href")).toBe(`${store.base}/apps/md-docs.xdc`);
    await sound(other);
    await other.click("text=MD-Docs");
    await expect(other.locator("h1")).toHaveText("MD-Docs");
    await expect(other.locator(".about-app")).toContainText("Collaborative markdown editor");
    await sound(other);
    await other.reload();
    await expect(other.locator("h1")).toHaveText("MD-Docs");
    // its pictures open large, with the store's viewer (tests/viewer.spec.mjs)
    const shots = other.locator(".shot"), viewer = other.locator("#viewer");
    await shots.nth(1).tap();
    await expect(other.locator("#viewer-title")).toHaveText("2 of 3");
    await other.waitForFunction(() => shotViewer.now.imgs.every((img) => img.naturalWidth));
    await sound(other);
    await other.click("#viewer-zoom");
    await expect(viewer).toHaveClass(/zoomed/);
    await other.reload();
    await expect(other.locator("#viewer-title")).toHaveText("2 of 3");
    await other.locator("#viewer-next").focus();
    await other.keyboard.press("Enter");
    await expect(other.locator("#viewer-title")).toHaveText("3 of 3");
    await other.click("#viewer-close");
    await expect(viewer).toBeHidden();
    await expect(shots.nth(2)).toBeFocused();
    await shots.nth(0).tap();
    await expect(viewer).toBeVisible();
    await other.goBack();
    await expect(viewer).toBeHidden();
    await expect(other.locator("h1")).toHaveText("MD-Docs");
    await other.goBack();
    await expect(other.locator("h1")).toHaveText("For <b>Grandma</b>");
    expect(other.url()).toBe(url);
    await other.click("text=How to use these apps");
    await expect(other.locator("code")).toHaveText(url);
    await sound(other);
    await other.click(".to-list");
    await other.click("text=Privacy");
    await expect(other.locator(".policy")).toContainText("If you share a list");
    await expect(other.locator(".policy")).not.toContainText("No accounts, no cookies", { useInnerText: true });
    await sound(other);
    // no page leads into the whole store, and nothing is left on the device
    expect(await other.evaluate(() => [...document.querySelectorAll("a")].filter((a) => new URL(a.href).origin === location.origin).length)).toBe(0);
    expect(await other.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    await other.goBack();

    // Delta Chat on a computer gets these apps only
    const desktop = await (await fetch(`${svc.base}/list/${key}/xdcget-lock.json`)).json();
    expect(desktop.map((a) => a.app_id)).toEqual(["md-docs", "data-dealer-casual"]);
    // and the link tells nothing else
    const html = await fetch(url);
    expect(html.headers.get("referrer-policy")).toBe("no-referrer");
    expect(html.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(await (await fetch(`${svc.base}/list/${key}/list.json`)).json()).toEqual({ name: "For <b>Grandma</b>", note: "Call me!", apps: ["md-docs", "data-dealer"], link: url });
    // the links have a host of their own, without the team pages
    expect(url).toBe(`http://localhost:${PORT}/list/${key}`);
    for (const p of ["/login", "/moderate", "/api/me", "/static/moderate.js", `/my/${key}/favourites.json`]) expect((await fetch(new URL(p, url))).status).toBe(404);
    expect((await fetch(`${svc.base}/my/${key}/favourites.json`)).status).toBe(404);

    // links from before the service showed the page: the store shows the same one, and tells the new address
    const old = await (await browser.newContext({ ...phone })).newPage();
    old.on("pageerror", (e) => errors.push(e.message));
    await old.goto(`${store.base}/list/#${key}`);
    await expect(old.locator(".card h2")).toHaveText(["MD-Docs", "Data Dealer"]);
    await old.click("text=How to use these apps");
    await expect(old.locator("code")).toHaveText(url);

    // a change keeps the link; the other person sees it on coming back
    await page.evaluate(() => changeList(lists[0].id, { name: "Games", remove: ["md-docs"] }));
    await other.evaluate(() => { loadedAt = 0; document.dispatchEvent(new Event("visibilitychange")); });
    await expect(other.locator("h1")).toHaveText("Games");
    await expect(other.locator(".card")).toHaveCount(1);

    // a new link ends the old one
    await page.click("#ls-new");
    await page.click("#ls-yes");
    await expect(page.locator("#ls-url")).not.toHaveText(url);
    await expect(page.locator("#ls-confirm")).toBeHidden();
    await other.reload();
    await expect(other.locator("h1")).toHaveText("This list isn't shared anymore");
    await sound(other);
    const second = await page.locator("#ls-url").textContent();
    await other.goto(second);
    await expect(other.locator("h1")).toHaveText("Games");

    await page.click("#ls-stop");
    await page.click("#ls-yes");
    await expect(page.locator("#ls-make")).toBeVisible();
    await other.reload();
    await expect(other.locator("h1")).toHaveText("This list isn't shared anymore");
    expect([...page.errors, ...errors]).toEqual([]);
  });

  test("a reported list: a moderator sees it without its owner, and turns the link off", async ({ browser }) => {
    const page = await device(browser, "teller");
    await page.evaluate(() => sendList("/api/lists", { method: "POST", body: { name: "Mean list", note: "Mean words", add: ["md-docs"] } }));
    await page.evaluate(() => sendList(`/api/lists/${lists[0].id}/link`, { method: "POST" }));
    await page.evaluate(() => { location.hash = `#list/${lists[0].id}/share`; });
    await expect(page.locator("#ls-url")).toContainText("/list/");
    const url = await page.locator("#ls-url").textContent();

    const other = await (await browser.newContext({ ...phone })).newPage();
    await other.goto(url);
    await other.click("text=Report this list");
    await other.click("text=Send");
    await expect(other.locator("[role=alert]")).toHaveText("Please pick what is wrong.");
    await sound(other);
    await other.click("text=It is hateful or insulting");
    await other.click("text=Send");
    await expect(other.locator("main")).toContainText("Our moderators look at the list");
    // inside Delta Chat on Android the browser has to do it
    const android = await (await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36" })).newPage();
    await android.goto(url);
    await android.click("text=Report this list");
    const inBrowser = await android.locator("main a.big").getAttribute("href");
    await other.goto(new URL(inBrowser, url).href);
    await expect(other.locator("h1")).toHaveText("Report this list");
    expect(other.url()).toBe(url);

    const mod = await (await browser.newContext({ bypassCSP: true })).newPage(); // for axe
    await signInMastodon(mod, svc, { username: "mo", display_name: "Mo" }, "/moderate#lists");
    await mod.goto(`${svc.base}/moderate#lists`);
    const card = mod.locator("[data-list]");
    await expect(card).toContainText("Mean list");
    await expect(card).toContainText("Mean words");
    await expect(card).toContainText("1× Abusive or hateful");
    await expect(card).toContainText("MD-Docs");
    expect(await mod.evaluate(async () => JSON.stringify(await (await fetch("/api/moderation/lists")).json()))).not.toMatch(/teller|user|link/);
    expect(await axe(mod)).toEqual([]);
    await card.locator("text=Turn the link off").click();
    await expect(card).toContainText("Link turned off.");

    // the owner's page knows at once, and there is no way around it
    await expect(page.locator("#ls-blocked")).toBeVisible();
    await expect(page.locator("#ls-make")).toBeHidden();
    await sound(page);
    expect(await page.evaluate(() => svc(`/api/lists/${lists[0].id}/link`, { method: "POST" }).then(() => "made", (e) => e.status))).toBe(409);
    await other.goto("about:blank");
    await other.goto(url);
    await expect(other.locator("h1")).toHaveText("This list isn't shared anymore");
    // also later, when the owner has written to us
    await mod.reload();
    await expect(mod.locator("h2.sub")).toHaveText("Turned off");
    await expect(card.locator("text=Keep shared")).toHaveCount(0);
    expect(await axe(mod)).toEqual([]);
    await card.locator("text=Turn on again").click();
    await expect(card).toContainText("The link works again.");
    await expect(page.locator("#ls-url")).toHaveText(url);
    expect(page.errors).toEqual([]);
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
