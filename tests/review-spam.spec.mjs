// One person sends many reviews: the moderation page folds them into one row, turns them all down at once with
// undo, and marks signs of spam for moderators only. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8271, STORE = 4197, MASTODON = 8272;
const DESK = { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false };
const AD = "The best offers of the week are on my page, have a look: www.shop.example";
const APPS = ["md-docs", "halvsies"];
const today = new Date().toISOString();
let svc, store, apps, sam;

/** A page signed in to the store; `write(page, app, text)` sends a review from it. */
async function person(browser, who) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${store.base}/`);
  await page.evaluate(() => openSignIn());
  await svc.mocks.asMastodon(who);
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof me !== "undefined" && me);
  return page;
}
const write = (page, app, body) => page.evaluate(([app, body]) => svc(`/api/reviews/${app}`, { method: "PUT", body: { stars: 5, body } }), [app, body]);
async function modPage(browser, options = DESK) {
  const page = await (await browser.newContext(options)).newPage();
  await svc.mocks.asMastodon({ username: "mo", display_name: "Mo Derator" });
  await page.goto(`${svc.base}/login?next=/moderate`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
  await expect(page.locator("#tabbody .card").first()).toBeVisible();
  return page;
}

test.describe("many reviews by one person", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }) => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8273, loginbot: 8274 }, env: {
      XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_EXPORT_SECS: "1", XDCSTORE_MODERATORS: `fedi:@mo@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
    const list = (await (await fetch(`${store.base}/apps.json`)).json());
    const ids = (Array.isArray(list) ? list : list.apps).map((a) => a.id || a.app_id);
    apps = [...APPS, ...ids.filter((id) => !APPS.includes(id))].slice(0, 7);
    sam = await person(browser, { username: "sam", display_name: "Sam Sells", statuses_count: 0, created_at: today });
    for (const [i, app] of apps.entries()) await write(sam, app, `${AD} (${i + 1})`);
    const ann = await person(browser, { username: "ann", display_name: "Ann Example", statuses_count: 812, created_at: "2019-04-02T00:00:00.000Z" });
    await write(ann, "md-docs", "We plan the weekly shopping with it.");
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("they are one row, which opens", async ({ browser }) => {
    const mod = await modPage(browser);
    await expect(mod.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting 8");
    await expect(mod.locator("#tabbody > .card")).toHaveCount(2);
    const row = mod.locator(".pgroup");
    await expect(row.getByRole("heading", { name: "Sam Sells" })).toBeVisible();
    await expect(row).toContainText("7 reviews waiting");
    await expect(row.locator(".warnings").first()).toContainText("Has a link");
    await expect(row.locator(".warnings").first()).toContainText("Same text in 6 other reviews by them");
    await expect(mod.locator("#tabbody > .mcard .warnings")).toHaveCount(0); // nothing to say about Ann
    await expect(row.locator(".mcard")).toHaveCount(0);
    await row.getByRole("button", { name: "Show reviews" }).click();
    await expect(row.locator(".mcard")).toHaveCount(7); // all, not just the first few
    await expect(row.getByRole("button", { name: "Hide reviews" })).toHaveAttribute("aria-expanded", "true");
    // one can still be decided by itself
    const card = row.locator(".mcard").first();
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(row).toContainText("6 reviews waiting");
    await expect(row.getByRole("button", { name: "Reject all 6…" })).toBeVisible();
    await card.getByRole("button", { name: "Undo" }).click();
    await expect(row).toContainText("7 reviews waiting");
  });

  test("reject them all with one reason, undo, and what changed meanwhile is left alone", async ({ browser }) => {
    const mod = await modPage(browser);
    const row = mod.locator(".pgroup");
    await row.getByRole("button", { name: "Reject all 7…" }).click();
    await expect(row.locator(".mcard")).toHaveCount(7); // opens them, so nobody rejects what they can't see
    const form = row.locator("> fieldset.reject");
    await form.getByRole("button", { name: "Reject all 7" }).click();
    await expect(form.locator(".why-error")).toHaveText("Pick a reason first.");
    await form.getByLabel("Spam or advertising").check();
    await form.getByLabel("Note to the author").fill("No ads, please.");
    await form.getByRole("button", { name: "Reject all 7" }).click();
    await expect(row).toContainText("7 reviews not published.");
    await expect(row.getByRole("button", { name: "Undo" })).toBeFocused();
    await expect(mod.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting 1");
    const mine = async () => (await sam.evaluate(() => svc("/api/reviews/mine"))).reviews;
    expect((await mine()).map((r) => [r.status, r.reason, r.note])).toEqual(Array(7).fill(["rejected", "spam", "No ads, please."]));
    await row.getByRole("button", { name: "Undo" }).click();
    await expect(mod.locator(".toast")).toHaveText("7 reviews back in Waiting.");
    await expect(row.getByRole("heading", { name: "Sam Sells" })).toBeFocused();
    await expect(mod.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting 8");

    // Sam edits one while the moderator looks at them
    await row.getByRole("button", { name: "Reject all 7…" }).click();
    await expect(row.locator(".mcard")).toHaveCount(7);
    await write(sam, apps[2], "Actually, this one is good.");
    await form.getByLabel("Spam or advertising").check();
    await form.getByRole("button", { name: "Reject all 7" }).click();
    await expect(row).toContainText("6 reviews not published.");
    await expect(row).toContainText("1 review changed meanwhile");
    await row.getByRole("button", { name: "Reload" }).click();
    await expect(mod.locator(".mcard", { hasText: "Actually, this one is good." })).toHaveCount(1);
  });

  test("the marks are for moderators only", async ({ browser }) => {
    for (const n of ["kim", "lee"]) {
      const p = await person(browser, { username: n, display_name: n, statuses_count: 1, created_at: today });
      await write(p, "md-docs", AD);
    }
    const mod = await modPage(browser);
    const card = mod.locator(".mcard", { hasText: "have a look" }).first();
    await expect(card.locator(".warnings")).toContainText("Same text from 2 other people");
    await expect(card.locator(".warnings")).toContainText("3 new accounts from 127.0.0.1:8272");
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(mod.locator("#status")).toHaveText("Published.");
    let text = "";
    await expect(async () => {
      const r = await fetch(`${svc.base}/public/reviews/md-docs.json`);
      expect(r.ok).toBe(true);
      text = await r.text();
    }).toPass();
    const mine = await sam.evaluate(() => svc("/api/reviews/mine"));
    for (const t of [text, JSON.stringify(mine)]) for (const word of ["signals", "same_text", "new_accounts"]) expect(t).not.toContain(word);
    // and someone without a role can't ask for them or decide
    const status = await sam.evaluate(async (base) => {
      const headers = { authorization: `Bearer ${localStorage.getItem("xs_token")}`, "content-type": "application/json", "x-xdcstore": "1" };
      const get = await fetch(`${base}/api/moderation/queue?user=1`, { headers }).then((r) => r.status, () => 0);
      const post = await fetch(`${base}/api/moderation/users/1/reviews`, { method: "POST", headers, body: '{"action":"reject","reviews":[],"reason":"spam"}' }).then((r) => r.status, () => 0);
      return [get, post];
    }, svc.base);
    for (const s of status) expect([0, 401, 403]).toContain(s);
  });
});
