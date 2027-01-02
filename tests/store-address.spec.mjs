// The personal store address (server/src/address.rs): made in the browser, used in Delta Chat's app picker on Android
// and by Delta Chat Desktop. Needs XDCSTORE_BIN.
import { test, expect, devices } from "@playwright/test";
import { BIN, signInMastodon, startService, startStore } from "./service.mjs";
import { axe } from "./axe.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 8341, STORE = 4191, MASTODON = 8342;
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36";
const phone = { ...devices["iPhone 14"], defaultBrowserType: undefined, serviceWorkers: "block", bypassCSP: true };
let svc, store, browserPage, first;

/** Delta Chat on Android: every request of the page is a plain GET made by the app, and errors come as text with status 200. */
async function android(browser, address) {
  const context = await browser.newContext({ ...phone, userAgent: ANDROID });
  await context.route(() => true, async (r) => {
    const res = await fetch(r.request().url()), headers = { "access-control-allow-origin": "*" };
    if (!res.ok) return r.fulfill({ headers, contentType: "text/plain", body: `Could not load apps. Are you online?\n\nThe server returned a non-successful response code: ${res.status} ${res.statusText}` });
    return r.fulfill({ headers, contentType: res.headers.get("content-type") || "application/octet-stream", body: Buffer.from(await res.arrayBuffer()) });
  });
  const page = await context.newPage();
  await page.goto(address);
  await page.waitForFunction(() => allApps.length > 0);
  return page;
}
const hearts = (page) => page.locator("#my-row .tile-name b");

test.describe("personal store address", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xs-list-"));
    fs.writeFileSync(path.join(dir, "apps.json"), JSON.stringify({ apps: [{ id: "md-docs", name: "MD-Docs" }] }));
    fs.writeFileSync(path.join(dir, "xdcget-lock.json"), JSON.stringify(["halvsies", "md-docs", "other"].map((app_id) => ({ app_id, name: app_id, date: "2026-01-02T03:04:05Z", description: "Tagline" }))));
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8343, loginbot: 8344 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_APPS: path.join(dir, "apps.json") } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("made in Your account", async ({ browser }) => {
    const context = await browser.newContext({ ...phone, permissions: ["clipboard-read", "clipboard-write"] });
    const page = browserPage = await context.newPage();
    await page.goto(`${store.base}/#profile`);
    await page.waitForFunction(() => allApps.length > 0);
    await svc.mocks.asMastodon({ username: "ann", display_name: "Ann" });
    await page.evaluate(() => { setFavs(["md-docs"]); openSignIn(); });
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.click("#fav-where button");
    await page.click("#p-address");
    await expect(page.locator("#ad-have")).toBeHidden();
    await page.click("#ad-make");
    await expect(page.locator("#ad-phone")).toHaveText(new RegExp(`^${store.base}/#my=[0-9a-f]{64}$`));
    await page.click("#ad-copy-phone");
    first = await page.evaluate(() => navigator.clipboard.readText());
    expect(await page.textContent("#ad-desktop")).toBe(`${svc.base}/my/${first.split("=")[1]}`);
    expect(await axe(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload(); // the same one is shown again
    await expect(page.locator("#ad-phone")).toHaveText(first);
  });

  test("Android shows the favourites and can't change them", async ({ browser }) => {
    const page = await android(browser, first);
    await expect(hearts(page)).toHaveCount(1);
    expect(page.url()).toBe(`${store.base}/`); // the key isn't in the address anymore
    expect(await axe(page)).toEqual([]);
    await page.evaluate(() => { location.hash = "#app/md-docs"; });
    const heart = page.locator('#detail [data-fav="md-docs"]');
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await heart.click();
    await expect(page.locator("#my-fixed")).toBeVisible();
    await page.click("#my-fixed-close");
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => getFavs())).toEqual([]); // not mixed into the device's own list
    await page.evaluate(() => { location.hash = "#profile"; });
    await expect(page.locator("#fav-where")).toHaveText("From your account");
    await expect(page.locator("#fav-list .tile")).toHaveCount(1);
    await page.context().close();
  });

  test("Desktop gets a list of them, and nothing else can be done with the key", async () => {
    const key = first.split("=")[1], get = (p, o) => fetch(svc.base + p, o);
    const list = await (await get(`/my/${key}/xdcget-lock.json`)).json();
    // sorted as Desktop does it
    expect(list.sort((a, b) => new Date(b.date) - new Date(a.date)).map((a) => a.name)).toEqual(["♥ md-docs", "halvsies", "other"]);
    expect(await (await get(`/my/${key}/favourites.json`)).json()).toEqual({ apps: ["md-docs"], lists: [] }); // no name, no account
    for (const p of ["/api/me", "/api/favourites", "/api/address"]) expect((await get(p, { headers: { authorization: `Bearer ${key}` } })).status).toBe(401);
    expect((await get(`/my/${"0".repeat(64)}/favourites.json`)).status).toBe(404);
  });

  test("a new one ends the old one", async ({ browser }) => {
    await browserPage.click("#ad-change");
    await browserPage.click("#ad-no");
    await expect(browserPage.locator("#ad-phone")).toHaveText(first);
    await browserPage.click("#ad-change");
    await browserPage.click("#ad-yes");
    await expect(browserPage.locator("#ad-phone")).not.toHaveText(first);
    const old = await android(browser, first);
    await expect(old.locator("#my-row")).toContainText("doesn't work anymore");
    await old.context().close();
    const next = await browserPage.textContent("#ad-phone"), now = await android(browser, next);
    await expect(hearts(now)).toHaveCount(1);
    await browserPage.click("#ad-stop");
    await browserPage.click("#ad-yes");
    await expect(browserPage.locator("#ad-make")).toBeVisible();
    expect((await fetch(`${svc.base}/my/${next.split("=")[1]}/favourites.json`)).status).toBe(404);
    await now.context().close();
  });

  test("somebody else's address changes nothing for a person who is signed in", async () => {
    await browserPage.goto(`${store.base}/?x#my=${"a".repeat(64)}`);
    await browserPage.waitForFunction(() => favSync === true);
    await expect(browserPage.locator("#my-row")).toBeHidden();
    expect(await browserPage.evaluate(() => getFavs())).toEqual(["md-docs"]);
  });

  test("signing out leaves nothing of an address, also in another tab", async () => {
    const own = await browserPage.evaluate(async () => (await svc("/api/address", { method: "POST" })).key);
    const other = await browserPage.context().newPage();
    for (const p of [browserPage, other]) {
      await p.goto(`${store.base}/?y#my=${own}`);
      await p.waitForFunction(() => favSync === true);
      await p.evaluate(async (key) => { await openAddress(); localStorage.setItem("xs_my", JSON.stringify({ key, apps: ["md-docs"] })); my.apps = ["md-docs"]; }, own);
      await expect(p.locator("#ad-phone")).toContainText(own);
    }
    await browserPage.evaluate(() => signOut());
    for (const p of [browserPage, other]) {
      await p.waitForFunction(() => !storeToken() && !my);
      const left = () => p.evaluate(() => [JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.body.innerHTML, shownFavs()]);
      const [text, favs] = await left();
      expect(text).not.toContain(own);
      expect(favs).toEqual([]);
      await p.reload();
      await p.waitForFunction(() => allApps.length > 0);
      expect((await left())[1]).toEqual([]);
      await expect(p.locator("#my-row")).toBeHidden();
    }
  });
});

// With a host for links, one address is for everything, and the service shows the store there itself
test.describe("one store address", () => {
  const P = 8381, S = 4291, LINKS = `http://localhost:${P}`;
  let service, shop, own;
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    service = await startService({ port: P, mockPorts: { mastodon: 8382, misskey: 8383, loginbot: 8384 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${S}`, XDCSTORE_LINKS_URL: LINKS } });
    shop = await startStore({ port: S, service: service.base });
  });
  test.afterAll(async () => { shop?.stop(); await service?.stop(); });

  test("made in Your account", async ({ browser }) => {
    const page = await (await browser.newContext(phone)).newPage();
    await page.goto(`${shop.base}/#profile`);
    await page.waitForFunction(() => allApps.length > 0);
    await service.mocks.asMastodon({ username: "ann", display_name: "Ann" });
    await page.evaluate(() => { setFavs(["md-docs"]); openSignIn(); });
    await page.fill("#si-instance", service.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.click("#fav-where button");
    await page.click("#p-address");
    await page.click("#ad-make");
    await expect(page.locator("#ad-phone")).toHaveText(new RegExp(`^${LINKS}/my/[0-9a-f]{64}$`));
    await expect(page.locator("#ad-computer")).toBeHidden();
    expect(await axe(page)).toEqual([]);
    own = await page.textContent("#ad-phone");
  });

  test("the store opens there, with everything from the store and the key told to nobody", async ({ browser }) => {
    const page = await (await browser.newContext({ ...phone, bypassCSP: false })).newPage(), errors = [], told = [], failed = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("requestfailed", (r) => { if (r.failure()?.errorText !== "net::ERR_ABORTED") failed.push(`${r.url()} ${r.failure()?.errorText}`); }); // the reload cuts some off
    page.on("response", (r) => { if (r.status() >= 400) failed.push(r.url()); });
    const key = own.split("/").pop();
    page.on("request", async (r) => { if (r.url().startsWith(shop.base)) told.push(r.url(), JSON.stringify(await r.allHeaders())); });
    await page.route("**/operator.json", (r) => r.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } })); // only a deployed store has it
    await page.goto(own);
    await expect(hearts(page)).toHaveText(["MD-Docs"]);
    await page.click("#my-row .tile-name button");
    await expect(page.locator("#d-name")).toHaveText("MD-Docs");
    expect(await page.locator("#detail a.get").first().getAttribute("href")).toBe(`${shop.base}/apps/md-docs.xdc`);
    expect(page.url()).toBe(`${own}#app/md-docs`);
    await page.reload();
    await expect(page.locator("#d-name")).toHaveText("MD-Docs");
    expect(await page.evaluate(() => findApp("md-docs").license_text)).toBe(`${shop.base}/apps/md-docs.license.txt`);
    await page.goBack();
    await expect(hearts(page)).toHaveCount(1);
    expect(await page.evaluate(() => [pickerUrl, location.pathname.startsWith("/my/"), !!navigator.serviceWorker?.controller])).toEqual([`${shop.base}/`, true, false]);
    const broken = await page.evaluate(() => [...document.images].filter((i) => i.getAttribute("src") && i.complete && !i.naturalWidth && i.getClientRects().length).map((i) => i.src));
    expect(broken).toEqual([]);
    expect(told.length).toBeGreaterThan(4);
    expect(told.join()).not.toContain(key);
    expect({ errors, failed }).toEqual({ errors: [], failed: [] });
  });

  test("also in the picker on Android, and signing in works elsewhere", async ({ browser }) => {
    const page = await android(browser, own);
    await expect(hearts(page)).toHaveCount(1);
    await page.context().close();
    const iphone = await (await browser.newContext(phone)).newPage();
    await iphone.goto(own);
    await iphone.waitForFunction(() => allApps.length > 0);
    await iphone.evaluate(() => openSignIn());
    await iphone.fill("#si-instance", service.mocks.mastodon);
    await iphone.click("#si-fedi button");
    await iphone.waitForFunction(() => typeof favSync !== "undefined" && favSync === true);
    expect(iphone.url().startsWith(own)).toBe(true);
    // what people copy into a bug report doesn't have the key
    await iphone.evaluate(() => renderReport());
    const report = await iphone.textContent("#report");
    expect(report).toContain(`store: ${shop.base}/ at a personal address`);
    expect(report).not.toContain(own.split("/").pop());

    // signing out there lasts after a reload; opening the address anew shows the favourites again
    const out = await iphone.context().newPage();
    await out.goto(own);
    await out.waitForFunction(() => typeof favSync !== "undefined" && favSync === true);
    await out.evaluate(() => signOut());
    await out.waitForFunction(() => !storeToken() && !my);
    await out.reload();
    await out.waitForFunction(() => allApps.length > 0);
    expect(await out.evaluate(() => my)).toBe(null);
    await expect(out.locator("#my-row")).toBeHidden();
    await out.close();
    const again = await iphone.context().newPage();
    await again.goto(own);
    await expect(hearts(again)).toHaveCount(1);
    await again.close();

    // signed in, a prepared link may send a token to the store's page, and never to a list, where somebody else writes the texts
    const team = await iphone.context().newPage();
    await signInMastodon(team, service, { username: "ann", display_name: "Ann" }, "/account");
    await team.waitForURL(/\/account/);
    const go = async (to) => {
      const res = await iphone.request.get(`${service.base}/auth/session?nonce=x&return_to=${encodeURIComponent(to)}`, { maxRedirects: 0 });
      return (res.headers().location || "").split("#");
    };
    expect(await go(own)).toEqual([own, expect.stringContaining("xs_token=")]);
    for (const to of [`/list/${"a".repeat(32)}`, `/my/${"a".repeat(64)}/../../list/${"a".repeat(32)}`, "/", "/my/x"]) expect((await go(LINKS + to)).join("#")).not.toContain("xs_");
    await iphone.goto(`${LINKS}/list/${"a".repeat(32)}#xs_token=abc`);
    await expect(iphone.locator("h1")).toHaveText("This list isn't shared anymore");
    expect(iphone.url()).toBe(`${LINKS}/list/${"a".repeat(32)}`);
  });

  test("Desktop uses the same address, and the service's own host shows no page for it", async () => {
    const list = await fetch(`${own}/xdcget-lock.json`);
    expect(list.status).toBe(200);
    expect((await list.json()).filter((a) => a.name.startsWith("♥")).map((a) => a.app_id)).toEqual(["md-docs"]);
    expect((await fetch(own.replace(LINKS, service.base))).status).toBe(404);
    expect((await fetch(`${LINKS}/login`)).status).toBe(404);
  });
});
