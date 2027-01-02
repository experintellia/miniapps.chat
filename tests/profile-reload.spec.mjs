// Reloading the profile while signed in: nothing may move once the page shows. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8311, STORE = 4208, MASTODON = 8312;
let svc, store;

// What the profile looks like in every frame: which page shows, and where its parts are
function watch() {
  window.looks = [];
  const look = () => {
    const parts = [...document.querySelectorAll("#view-profile .block, #signin-card, #p-account li, #fav-list > li, #p-setup-end, #fav-where")]
      .filter((e) => e.getClientRects().length)
      .map((e) => { const r = e.getBoundingClientRect(); return `${e.id || e.className.replace(" waiting", "") || e.tagName} ${Math.round(r.top)}+${Math.round(r.height)}`; });
    const view = [...document.querySelectorAll(".view")].find((v) => v.getClientRects().length)?.id;
    const now = [view, ...parts].join("\n");
    if (view && window.looks.at(-1) !== now) window.looks.push(now);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
async function slow(page) {
  const late = (ms) => async (route) => { await new Promise((r) => setTimeout(r, ms)); await route.continue().catch(() => {}); };
  await page.route("**/apps.json", late(250));
  await page.route("**/operator.json", async (route) => {
    await new Promise((r) => setTimeout(r, 350));
    await route.fulfill({ json: { name: "Sam Example", email: "sam@fediverse.example" } });
  });
  await page.route(`${svc.base}/api/me`, late(200));
  await page.route(`${svc.base}/api/favourites`, late(250));
  await page.route(`${svc.base}/api/ratings/mine`, late(300));
  await page.route(`${svc.base}/api/reviews/mine`, late(450));
}
const settled = (page) => page.waitForFunction(() => allApps.length && meToken && favSync !== null && Object.keys(myRatings).length && Object.keys(myReviews).length)
  .then(() => page.waitForTimeout(150));

test.describe("reloading the profile", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8313, loginbot: 8314 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_ADMINS: `@rae@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  for (const [count, size] of [[0], [2], [6], [6, { width: 1280, height: 800 }]]) test(`signed in with ${count} favourites${size ? " on a computer" : ""}, nothing moves`, async ({ page }) => {
    if (size) await page.setViewportSize(size);
    await page.goto(`${store.base}/#profile`);
    await page.waitForFunction(() => allApps.length > 0);
    await svc.mocks.asMastodon({ username: "rae", display_name: "Rae" });
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.waitForFunction(() => typeof favSync !== "undefined" && favSync !== null);
    await page.evaluate(async (count) => {
      const ids = allApps.slice(0, count).map((a) => a.id);
      const had = getFavs();
      await svc("/api/favourites", { method: "POST", body: { add: ids, remove: had.filter((id) => !ids.includes(id)) } });
      for (const a of allApps.slice(0, 2)) await svc(`/api/ratings/${a.id}`, { method: "PUT", body: { stars: 4 } });
      await svc(`/api/reviews/${allApps[0].id}`, { method: "PUT", body: { stars: 4, body: "Works well in our group." } });
    }, count);
    await page.reload();
    await settled(page);
    await page.addInitScript(watch);
    await slow(page);
    await page.reload();
    await settled(page);
    const looks = await page.evaluate(() => window.looks);
    expect(looks.length, looks.join("\n\n")).toBe(1);
    expect(looks[0]).toContain("view-profile");
    await expect(page.locator("#p-imprint")).toBeVisible();
    await expect(page.locator("#p-ratings-sum")).toHaveText("2 apps rated · 1 review · 1 waiting");
    await expect(page.locator("#fav-list .waiting")).toHaveCount(0);
  });

  test("what the profile remembers goes with the sign-in", async ({ page }) => {
    await page.goto(`${store.base}/#profile`);
    await page.waitForFunction(() => allApps.length > 0);
    await svc.mocks.asMastodon({ username: "rae", display_name: "Rae" });
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.waitForFunction(() => typeof favSync !== "undefined" && favSync !== null);
    const kept = () => page.evaluate(() => localStorage.getItem("xs_profile"));
    expect(await kept()).toContain("Rae");

    // the service doesn't answer: the profile still says who is signed in
    await page.route(`${svc.base}/**`, (r) => r.abort());
    await page.reload();
    await expect(page.locator("#p-account-row")).toContainText("Rae");
    await expect(page.locator("#fav-where")).toHaveText(/Not synced right now/);

    // the sign-in ended meanwhile
    await page.unroute(`${svc.base}/**`);
    await page.evaluate(() => localStorage.setItem("xs_token", "x".repeat(40)));
    await page.reload();
    await expect(page.locator("#p-signin")).toBeVisible();
    await expect(page.locator("#p-account")).toBeHidden();
    expect(await kept()).toBe(null);
  });
});
