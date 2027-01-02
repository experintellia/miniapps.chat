// Signing out on the service's pages or in the store signs that browser out of both, and no other device.
// Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8271, STORE = 4197, MASTODON = 8272;
const MO = { username: "mo", display_name: "Mo Derator" };
let svc, store;

async function pageSignIn(page) {
  await svc.mocks.asMastodon(MO);
  await page.goto(`${svc.base}/login?next=/moderate`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
  await expect(page).toHaveURL(`${svc.base}/moderate`);
}
async function storeSignIn(page) {
  await svc.mocks.asMastodon(MO);
  await page.goto(`${store.base}/`);
  await page.evaluate(() => openSignIn());
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof me !== "undefined" && me);
}
const storeMe = (page) => page.evaluate(async (svc) =>
  (await fetch(`${svc}/api/me`, { headers: { authorization: `Bearer ${localStorage.getItem("xs_token")}` } })).status, svc.base);
const pageMe = async (page) => (await page.request.get(`${svc.base}/api/me`)).status();

test.describe("signing out", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8273, loginbot: 8274 }, env: {
      XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_MODERATORS: `fedi:@mo@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("on the service's pages: the store in this browser is signed out too, other devices aren't", async ({ page, browser }) => {
    await pageSignIn(page);
    await storeSignIn(page);
    const phone = await (await browser.newContext()).newPage();
    await storeSignIn(phone);
    expect([await pageMe(page), await storeMe(page), await storeMe(phone)]).toEqual([200, 200, 200]);
    await page.goto(`${svc.base}/moderate`);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(new RegExp(`${svc.base}/login`));
    expect([await pageMe(page), await storeMe(page), await storeMe(phone)]).toEqual([401, 401, 200]);
    // the store finds out quietly: signed out, no error
    await page.goto(`${store.base}/#profile`);
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    await expect(page.locator("#signin")).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();
  });

  test("in the store: this service's pages in this browser are signed out too", async ({ page }) => {
    await pageSignIn(page);
    await storeSignIn(page);
    expect([await pageMe(page), await storeMe(page)]).toEqual([200, 200]);
    await page.evaluate(() => signOut());
    expect(await pageMe(page)).toBe(401);
    await page.goto(`${svc.base}/moderate`);
    await expect(page).toHaveURL(new RegExp(`${svc.base}/login`));
  });
});
