// Editing a published review: the approved version stays in the store until a moderator approves the edit.
// Also: reviewers may decide on their own reviews, with a mark on the card. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8261, STORE = 4196, MASTODON = 8262;
const REVIEWER = { username: "rey", display_name: "Rey Viewer" };
const DESK = { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false };
let svc, store;

async function storeSignIn(page, who) {
  await page.goto(`${store.base}/`);
  await page.evaluate(() => openSignIn());
  await svc.mocks.asMastodon(who);
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof me !== "undefined" && me);
}
async function write(page, text) {
  await page.goto(`${store.base}/#app/md-docs`);
  await page.click("#ratings .r-write, #ratings .r-edit");
  await page.click('#w-stars button[aria-label="4 stars"]');
  await page.fill("#w-body", text);
  await page.click("#w-send");
  await expect(page.locator("#detail")).toBeVisible();
}
async function modPage(browser) {
  const page = await (await browser.newContext(DESK)).newPage();
  await svc.mocks.asMastodon(REVIEWER);
  await page.goto(`${svc.base}/login?next=/moderate`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
  await expect(page).toHaveURL(new RegExp(`${svc.base}/moderate`));
  return page;
}
async function waitFor(fn) {
  for (let i = 0; i < 40; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("timed out");
}
const shown = async () => {
  const r = await fetch(`${svc.base}/public/reviews/md-docs.json`);
  return r.ok ? (await r.json()).reviews.map((x) => x.body) : [];
};

test.describe("edited reviews", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8263, loginbot: 8264 }, env: {
      XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_EXPORT_SECS: "1",
      XDCSTORE_REVIEWERS: `fedi:@rey@127.0.0.1:${MASTODON}`, XDCSTORE_MODERATORS: `fedi:@cat@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("the published version stays while an edit waits, and after it is turned down", async ({ page, browser }) => {
    test.setTimeout(60_000);
    await storeSignIn(page, { username: "ann", display_name: "Ann" });
    await write(page, "Good for shopping lists.");
    const mod = await modPage(browser);
    await mod.locator(".mcard").getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await shown())[0] === "Good for shopping lists.");

    // editing says what happens to the version people see now (after a reload: the store learns it's published)
    await page.goto(`${store.base}/#app/md-docs`);
    await page.reload();
    await page.click("#ratings .r-edit");
    await expect(page.locator("#w-public")).toBeVisible();
    await expect(page.locator("#w-public")).toContainText("stays in the store as it is now until a moderator approves your edit");
    await page.fill("#w-body", "Good for shopping lists, and the sync is fast.");
    await page.click("#w-send");
    await expect(page.locator("#status")).toHaveText("Edit sent. Until a moderator approves it, the store shows your earlier version.");
    await expect(page.locator("#ratings .my-review .st")).toHaveText("Edit waiting for a moderator");
    await expect(page.locator("#ratings .mr-note")).toContainText("the store shows your earlier version");
    await expect(page.locator("#ratings .mr-earlier")).toHaveText("Good for shopping lists.");
    // the store still shows the approved one, also after the next export
    await new Promise((r) => setTimeout(r, 1500));
    expect(await shown()).toEqual(["Good for shopping lists."]);

    // the moderator sees that it's an edit, and what changed
    await mod.reload();
    const card = mod.locator(".mcard").first();
    await expect(card.locator(".edit-note")).toContainText("Edit of a published review");
    await expect(card.locator(".changes ins")).toHaveText("lists, and the sync is fast.");
    await expect(card.locator(".changes del")).toHaveText("lists.");
    await card.getByRole("button", { name: "Don't publish…" }).click();
    await card.getByLabel("Not about the app").check();
    await card.getByRole("button", { name: "Don't publish", exact: true }).click();
    await expect(card).toContainText("Edit not published. The earlier version stays in the store.");
    await new Promise((r) => setTimeout(r, 1500));
    expect(await shown()).toEqual(["Good for shopping lists."]);

    // the author sees why, and that the earlier version is still up
    await page.reload();
    await expect(page.locator("#ratings .my-review .st")).toHaveText("Edit not published");
    await expect(page.locator("#ratings .mr-why")).toContainText("didn't publish your edit because it wasn't about the app");
    await expect(page.locator("#ratings .mr-note")).toHaveText("The store still shows your earlier version:");

    // a second edit that is approved replaces it
    await write(page, "Great for shopping lists.");
    await mod.reload();
    await mod.locator(".mcard").first().getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await shown())[0] === "Great for shopping lists.");

    // deleting removes every version, with a word about it first
    await page.goto(`${store.base}/#app/md-docs`);
    await page.reload();
    await page.click("#ratings .r-edit");
    await page.click("#w-delete");
    await expect(page.locator("#w-confirm-text")).toContainText("It goes from the store too");
    await page.click("#w-delete-yes");
    await waitFor(async () => (await shown()).length === 0);
  });

  test("a reported version stays reported through an edit, and can be taken down", async ({ page, browser }) => {
    test.setTimeout(60_000);
    await storeSignIn(page, { username: "bob", display_name: "Bob" });
    await write(page, "Nice app, visit my shop.");
    const mod = await modPage(browser);
    await mod.locator(".mcard").getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await shown()).length === 1);
    // a reader reports it
    const reader = await (await browser.newContext()).newPage();
    await storeSignIn(reader, { username: "zoe", display_name: "Zoe" });
    await reader.goto(`${store.base}/#app/md-docs`);
    await reader.click(".rv-report");
    await reader.click(".rv-reasons >> text=Spam or advertising");
    // the author edits: the report stays, about the version the store shows
    await write(page, "Nice app.");
    await mod.reload();
    await expect(mod.locator('.tabs [data-key="reported"]')).toHaveText("Reported 1");
    await mod.click('.tabs [data-key="reported"]');
    const card = mod.locator(".mcard").first();
    await expect(card.locator(".body")).toHaveText("Nice app, visit my shop.");
    await expect(card.locator(".edit-note")).toContainText("An edit of it waits");
    await card.getByRole("button", { name: "Take down…" }).click();
    await card.getByLabel("Spam or advertising").check();
    await card.getByRole("button", { name: "Take down", exact: true }).click();
    await expect(card).toContainText("Taken down.");
    await waitFor(async () => (await shown()).length === 0);
    // the edit still waits, and nothing is public until it is approved
    await mod.click('.tabs [data-key="waiting"]');
    await expect(mod.locator(".mcard .body")).toHaveText("Nice app.");
    await expect(mod.locator(".mcard .edit-note")).toHaveCount(0);
    // the author learns that the shown version is gone, and why
    await page.reload();
    await expect(page.locator("#ratings .mr-why")).toContainText("took your published version out of the store because it looked like spam");
    await expect(page.locator("#ratings .mr-why")).toContainText("Your edit still waits for a moderator.");
  });

  test("a reviewer may publish their own review, marked on the card", async ({ browser }) => {
    const mine = await (await browser.newContext()).newPage();
    await storeSignIn(mine, REVIEWER);
    await write(mine, "I review apps here, and I like this one.");
    const mod = await modPage(browser);
    const id = await mod.locator(".mcard").filter({ hasText: "I like this one" }).getAttribute("data-id");
    const card = mod.locator(`.mcard[data-id="${id}"]`);
    await expect(card.locator(".own-mark")).toHaveText("Your own review");
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(card).toContainText("Published.");
    await waitFor(async () => (await shown()).includes("I review apps here, and I like this one."));
  });

  test("a published review that shows an older name says so, until the edit with the new name is approved", async ({ page, browser }) => {
    test.setTimeout(60_000);
    await storeSignIn(page, { username: "bo", display_name: "Bo" });
    await write(page, "Bo likes the lists.");
    const mod = await modPage(browser);
    const card = () => mod.locator(".mcard", { hasText: "Bo likes the lists" });
    await card().getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await shown()).includes("Bo likes the lists."));
    const note = page.locator("#p-reviews-list .mr-name");
    const openList = async () => { await page.goto(`${store.base}/?fresh=${Date.now()}#my-reviews`); await expect(page.locator("#p-reviews-list li")).toHaveCount(1); };
    // same name: nothing to say
    await openList();
    await expect(note).toHaveCount(0);
    // another name now
    await page.evaluate(() => svc("/api/me", { method: "PUT", body: { nickname: "Bobby" } }));
    await openList();
    await expect(note).toHaveText("Published as “Bo”. To show it as “Bobby”, edit it. A moderator approves the edit first.");
    await page.goto(`${store.base}/#app/md-docs`);
    await expect(page.locator("#ratings .mr-name")).toHaveText("Published as “Bo”. To show it as “Bobby”, edit it. A moderator approves the edit first.");
    // the edit carries the new name, and waits
    await page.click("#ratings .r-edit");
    await page.fill("#w-body", "Bo likes the lists a lot.");
    await page.click("#w-send");
    // sending goes back in the history, which would stop a page that is being opened at that moment
    await expect(page.locator("#w-form")).toBeHidden();
    await openList();
    await expect(note).toHaveText("The store shows it as “Bo” until a moderator approves your edit.");
    await mod.reload();
    await mod.locator(".mcard", { hasText: "Bobby" }).getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await shown()).includes("Bo likes the lists a lot."));
    await openList();
    await expect(note).toHaveCount(0);
    // Anonymous counts as a name too
    await page.evaluate(() => svc("/api/me", { method: "PUT", body: { nickname: "anonymous" } }));
    await openList();
    await expect(note).toHaveText("Published as “Bobby”. To show it as Anonymous, edit it. A moderator approves the edit first.");
    await mod.context().close();
  });
});
