// Written reviews and moderation, end to end: write in the store, moderate on the service's page,
// published through the static export, reported by a reader, taken down. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8221, STORE = 4183, MASTODON = 8222;
const MOD = { username: "mo", display_name: "Mo Derator" };
// the moderation page is a desktop tool; the store pages use the default phone
const DESK = { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false };
let svc, store;

async function storeSignIn(page, who) {
  await svc.mocks.asMastodon(who);
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof me !== "undefined" && me);
}
async function modSignIn(page, who = MOD) {
  await svc.mocks.asMastodon(who);
  await page.goto(`${svc.base}/login?next=/moderate`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
  await expect(page).toHaveURL(new RegExp(`${svc.base}/moderate`));
}
async function waitFor(fn) {
  for (let i = 0; i < 40; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("timed out");
}
const published = async (app) => {
  const r = await fetch(`${svc.base}/public/reviews/${app}.json`);
  return r.ok ? (await r.json()).reviews : [];
};

test.describe("reviews and moderation", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8223, loginbot: 8224 }, env: {
      XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_EXPORT_SECS: "1", XDCSTORE_REVIEWERS: `fedi:@mo@127.0.0.1:${MASTODON}`,
      XDCSTORE_MODERATORS: `fedi:@cat@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("write a review: it waits for a moderator", async ({ page }) => {
    await page.goto(`${store.base}/#app/md-docs`);
    await page.click("#ratings .r-write");
    await expect(page.locator("#signin-why")).toContainText("Sign in to review MD-Docs");
    await storeSignIn(page, { username: "ann", display_name: "Ann Example", statuses_count: 812, created_at: "2019-04-02T00:00:00.000Z" });
    // after signing in the write sheet opens by itself
    await expect(page.locator("#write")).toBeVisible();
    // no stars yet: says so and leads there; the arrow keys choose like radio buttons
    await page.fill("#w-body", "We plan the weekly shopping with it.\nSyncing between two phones just works.");
    await page.click("#w-send");
    await expect(page.locator("#w-error")).toHaveText("Pick 1 to 5 stars.");
    await expect(page.locator("#w-stars button").first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.locator('#w-stars button[aria-label="5 stars"]')).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator('#w-stars [aria-checked="true"]')).toHaveAttribute("aria-label", "4 stars");
    // leaving the sheet doesn't lose the text
    await page.keyboard.press("Escape");
    await expect(page.locator("#write")).toBeHidden();
    await page.click("#ratings .r-write");
    await expect(page.locator("#w-body")).toHaveValue(/Syncing between two phones/);
    await expect(page.locator("#w-stars button.on")).toHaveCount(4);
    await page.click('#w-stars button[aria-label="5 stars"]');
    await page.click("#w-send");
    await expect(page.locator("#detail")).toBeVisible();
    await expect(page.locator("#status")).toHaveText("Review sent. A moderator checks it before it's published.");
    await expect(page.locator("#ratings .my-review .st")).toHaveText("Waiting for a moderator");
    await expect(page.locator("#ratings .r-stars button.on")).toHaveCount(5);
    expect(await published("md-docs")).toEqual([]);
    await page.click("#detail-back");
    await page.click(".tabbar [data-tab=profile]");
    // ratings and reviews are one row and one page; a reviewed app is only listed with its review
    await expect(page.locator("#p-ratings-sum")).toHaveText("1 app rated · 1 review · 1 waiting");
    await page.click("#p-ratings-row");
    await expect(page).toHaveURL(/#my-ratings$/);
    await expect(page.locator("#mine-rated")).toBeHidden();
    await expect(page.locator("#p-reviews-list .st")).toHaveText("Waiting for a moderator");
    await expect(page.locator("#p-reviews-list .my-stars")).toHaveAttribute("aria-label", "You gave 5 stars");
    await page.click("#p-reviews-list button");
    await expect(page.locator("#detail")).toBeVisible();
    // deleting asks first, and "Keep it" changes nothing
    await page.click("#ratings .r-edit");
    await page.click("#w-delete");
    await expect(page.locator("#w-keep")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#w-confirm")).toBeHidden();
    await expect(page.locator("#w-delete")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#detail")).toBeVisible();
    await expect(page.locator("#ratings .my-review")).toBeVisible();
    await page.click("#detail-back");
    await expect(page.locator("#myratings")).toBeVisible();
    // the old address of the reviews page opens the same page
    await page.goto(`${store.base}/#my-reviews`);
    await expect(page.locator("#myratings")).toBeVisible();
  });

  test("a long review can be opened, and deleting takes a second tap", async ({ page }) => {
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await storeSignIn(page, { username: "lou", display_name: "Lou Example" });
    await page.goto(`${store.base}/#app/halvsies`);
    await page.click("#ratings .r-write");
    await page.click('#w-stars button[aria-label="3 stars"]');
    await page.fill("#w-body", "It splits the bill, and it does so every single time we ask it to. ".repeat(12));
    await page.click("#w-send");
    const more = page.locator("#ratings .my-review .rv-more");
    await expect(more).toHaveText("More");
    await more.click();
    await expect(more).toHaveText("Less");
    await expect(more).toHaveAttribute("aria-expanded", "true");
    expect(await page.locator(".mr-body").evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    await page.click("#ratings .r-edit");
    await page.click("#w-delete");
    await page.click("#w-delete-yes");
    await expect(page.locator("#ratings .r-write")).toBeVisible();
    await expect(page.locator("#status")).toHaveText("Review deleted.");
  });

  test("a moderator publishes it and the store shows it", async ({ browser }) => {
    const page = await (await browser.newContext(DESK)).newPage();
    const context = await browser.newContext();
    await modSignIn(page);
    await expect(page.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting 1");
    const card = page.locator(".mcard").first();
    await expect(card.locator(".body")).toContainText("Syncing between two phones");
    await expect(card.locator(".author")).toContainText("@ann@127.0.0.1:8222");
    await expect(card.locator(".author")).toContainText("812 posts");
    await expect(card.locator(".author")).toContainText("first review");
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(card).toContainText("Published.");
    await expect(card.getByRole("button", { name: "Undo" })).toBeFocused();
    await expect(page.locator("#status")).toHaveText("Published.");
    await expect(page.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting");
    // Undo puts it back in the queue, unpublished, ready to decide again
    await card.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".toast")).toHaveText("Back in Waiting.");
    await expect(page.getByRole("heading", { name: "MD-Docs, review by Ann Example" })).toBeFocused();
    // the tabs work with the arrow keys and keep the focus
    await page.locator('.tabs [data-key="waiting"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('.tabs [data-key="reported"]')).toBeFocused();
    await expect(page.locator("#tabbody")).toContainText("No reports.");
    await page.keyboard.press("Home");
    await expect(page.locator("#tabbody .mcard")).toHaveCount(1);
    await expect(page.locator('.tabs [data-key="waiting"]')).toHaveText("Waiting 1");
    await page.reload();
    await expect(page.locator(".mcard")).toHaveCount(1);
    await expect(page.locator(".mcard .app")).toHaveText("MD-Docs"); // the name from the store's list, not the id
    await page.locator(".mcard").getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.locator(".mcard")).toContainText("Published.");
    await waitFor(async () => (await published("md-docs")).length === 1);
    // the handle stays private until Ann turns it on
    expect((await published("md-docs"))[0]).toMatchObject({ name: "Ann Example", handle: "", stars: 5, helpful: 0 });
    const shop = await context.newPage();
    await shop.goto(`${store.base}/#app/md-docs`);
    await expect(shop.locator(".rv-list .rv")).toHaveCount(1);
    await expect(shop.locator(".rv-list .rv .rv-who")).toHaveText("Ann Example");
  });

  test("every team page leads back to the store, also on a phone", async ({ browser }) => {
    const mod = await (await browser.newContext({ viewport: { width: 320, height: 640 } })).newPage();
    await modSignIn(mod);
    for (const path of ["/moderate", "/review", "/claims", "/downloads"]) {
      await mod.goto(`${svc.base}${path}`);
      await expect(mod.locator("#me")).toContainText("reviewer");
      await expect(mod.getByRole("link", { name: "Store", exact: true })).toBeVisible();
      expect(await mod.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
    }
    await mod.getByRole("link", { name: "Store", exact: true }).click();
    await expect(mod).toHaveURL(new RegExp(`^${store.base}/.*#profile$`));
  });

  test("Ann shows her handle; a reader marks the review helpful", async ({ page }) => {
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await storeSignIn(page, { username: "ann", display_name: "Ann Example" });
    await page.click(".tabbar [data-tab=profile]");
    await page.click("#p-name-row");
    await expect(page.locator("#p-show-handle input")).not.toBeChecked();
    await page.locator("#p-show-handle").click();
    await expect(page.locator("#p-show-handle input")).toBeChecked();
    await waitFor(async () => (await published("md-docs"))[0]?.handle === "@ann@127.0.0.1:8222");
    // her own review has no Helpful button
    await page.goto(`${store.base}/#app/md-docs`);
    await expect(page.locator(".rv-list .rv")).toHaveCount(1);
    await expect(page.locator(".rv-helpful")).toHaveCount(0);
    await expect(page.locator(".rv-report")).toHaveCount(0); // nor Report

    await page.evaluate(() => signOut());
    await page.evaluate(() => openSignIn());
    await storeSignIn(page, { username: "zoe", display_name: "Zoe" });
    await page.goto(`${store.base}/#app/md-docs`);
    await page.route("**/helpful", (r) => r.request().method() === "POST" ? r.abort() : r.continue());
    await page.click(".rv-helpful");
    await expect(page.locator(".rv .inline-error")).toContainText("Not saved");
    await page.unroute("**/helpful");
    await page.locator(".rv-helpful").press("Enter");
    await expect(page.locator(".rv-helpful")).toHaveText("Helpful · 1");
    await expect(page.locator(".rv-helpful")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".rv-helpful")).toBeFocused();
    await waitFor(async () => (await published("md-docs"))[0]?.helpful === 1);
    await page.reload();
    await expect(page.locator(".rv-helpful")).toHaveText("Helpful · 1"); // counted once, not twice
  });

  test("a reader reports it, a moderator takes it down, the author sees why", async ({ page, browser }) => {
    test.setTimeout(45_000); // three people in three browsers
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await page.click("#si-dc");
    await page.waitForFunction(() => typeof me !== "undefined" && me);
    await page.goto(`${store.base}/#app/md-docs`);
    await page.click(".rv-report");
    await expect(page.locator(".rv-reasons button").first()).toBeFocused();
    await page.click(".rv-reasons >> text=Spam or advertising");
    await expect(page.locator(".rv-reported")).toBeFocused();
    await expect(page.locator(".rv-reported")).toHaveText("Thanks, a moderator will look at it.");

    const mod = await (await browser.newContext(DESK)).newPage();
    await modSignIn(mod);
    await mod.click('.tabs [data-key="reported"]');
    const card = mod.locator(".mcard").first();
    await expect(card.locator(".reports")).toHaveText("Reported: 1× Spam or advertising");
    await card.getByRole("button", { name: "Take down…" }).click();
    await expect(card.locator("fieldset.reject legend")).toHaveText("Why take it down?");
    await card.getByRole("button", { name: "Take down", exact: true }).click();
    await expect(card.locator(".why-error")).toHaveText("Pick a reason first.");
    expect(await mod.evaluate(() => document.activeElement.type)).toBe("radio");
    await card.getByLabel("Not about the app").check();
    await card.getByLabel("Note to the author").fill("Please write about the app itself.");
    await card.getByRole("button", { name: "Take down", exact: true }).click();
    await expect(card).toContainText("Taken down.");
    await waitFor(async () => (await published("md-docs")).length === 0);

    const ann = await (await browser.newContext()).newPage();
    await ann.goto(`${store.base}/`);
    await ann.evaluate(() => openSignIn());
    await svc.mocks.asMastodon({ username: "ann", display_name: "Ann Example" });
    await ann.fill("#si-instance", svc.mocks.mastodon);
    await ann.click("#si-fedi button");
    await ann.waitForFunction(() => typeof me !== "undefined" && me);
    await ann.goto(`${store.base}/#app/md-docs`);
    await expect(ann.locator("#ratings .my-review .st")).toHaveText("Not published");
    await expect(ann.locator("#ratings .mr-why")).toContainText("it wasn't about the app");
    await expect(ann.locator("#ratings .mr-why")).toContainText("Please write about the app itself.");
  });

  test("reviewers give roles, not to themselves; others can't moderate", async ({ browser }) => {
    const page = await (await browser.newContext(DESK)).newPage();
    await modSignIn(page);
    await page.click('.tabs [data-key="people"]');
    await page.fill('input[type="search"]', "Simon");
    const sel = page.locator('select[aria-label="Role of Simon"]');
    await sel.selectOption("moderator");
    await page.getByRole("button", { name: "Save role of Simon" }).click();
    await expect(page.locator(".toast")).toHaveText("Simon is now moderator.");
    await page.fill('input[type="search"]', "");
    await expect(page.locator('select[aria-label="Role of Mo Derator"]')).toBeDisabled();

    // a role from the configuration comes back at the next sign-in, and the page says so
    const cat = await (await browser.newContext(DESK)).newPage();
    await modSignIn(cat, { username: "cat", display_name: "Cat" });
    await page.fill('input[type="search"]', "Cat");
    await page.locator('select[aria-label="Role of Cat"]').selectOption("user");
    await page.getByRole("button", { name: "Save role of Cat" }).click();
    await expect(page.locator(".toast").last()).toHaveText("Cat is now user until their next sign-in: the server's configuration makes them moderator again.");

    // decisions carry what the moderator saw; just the counts with limit=0
    const res = await page.evaluate(async () => {
      const q = await (await fetch("/api/moderation/queue?status=decided&limit=0")).json();
      const id = (await (await fetch("/api/moderation/queue?status=decided")).json()).reviews[0].id;
      const r = await fetch(`/api/moderation/reviews/${id}`, { method: "POST",
        headers: { "content-type": "application/json", "x-xdcstore": "1" },
        body: JSON.stringify({ action: "approve", updated_at: 1 }) });
      return { n: q.reviews.length, counts: q.counts, status: r.status, error: (await r.json()).error };
    });
    expect(res).toEqual({ n: 0, counts: { waiting: 0, reported: 0, lists: 0 }, status: 409,
      error: "This review changed since you opened it. Reload to see it as it is now." });

    const pat = await (await browser.newContext(DESK)).newPage();
    await modSignIn(pat, { username: "pat", display_name: "Pat" }).catch(() => {});
    await pat.goto(`${svc.base}/moderate`);
    await expect(pat.locator("h1")).toHaveText("Your account isn't on the team");
    await expect(pat.locator(".identity")).toHaveText("fedi:@pat@127.0.0.1:8222"); // for XDCSTORE_REVIEWERS
  });

  test("deleting your account takes your rating and review with it", async ({ page, browser }) => {
    const count = async () => (await (await fetch(`${svc.base}/public/ratings.json`)).json()).apps["halvsies"]?.count || 0;
    const before = await count();
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await storeSignIn(page, { username: "dee", display_name: "Dee" });
    await page.evaluate(() => svc("/api/reviews/halvsies", { method: "PUT", body: { stars: 2, body: "Dee wrote this and then left." } }));
    await waitFor(async () => (await count()) === before + 1);

    const mod = await (await browser.newContext(DESK)).newPage();
    await modSignIn(mod);
    await expect(mod.locator(".mcard", { hasText: "Dee wrote this" })).toHaveCount(1);

    await page.click(".tabbar [data-tab=profile]");
    await page.click("#p-account-row");
    await page.click("#p-delete");
    await expect(page.locator("#p-delete-confirm")).toBeVisible();
    await page.click("#p-delete-no"); // changed their mind
    await expect(page.locator("#p-delete-confirm")).toBeHidden();
    await expect(page.locator("#p-delete")).toBeFocused();
    await page.click("#p-delete");
    await page.click("#p-delete-yes");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    await expect(page.locator("#p-signin-dc")).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();

    await waitFor(async () => (await count()) === before);
    await mod.reload();
    await expect(mod.locator(".mcard", { hasText: "Dee wrote this" })).toHaveCount(0);
    await expect(mod.locator('.tabs [data-key="people"]')).toBeVisible();
    await mod.click('.tabs [data-key="people"]');
    await expect(mod.locator(".person", { hasText: "Dee" })).toHaveCount(0);
  });

  test("a chosen name goes with the next review; empty means Anonymous, never with a profile link", async ({ page, browser }) => {
    test.setTimeout(60_000);
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await storeSignIn(page, { username: "gus", display_name: "Gus Realname" });
    await page.click(".tabbar [data-tab=profile]");
    await page.click("#p-name-row");
    await page.locator("#p-show-handle").click(); // link my Fediverse profile
    await expect(page.locator("#p-show-handle input")).toBeChecked();
    // prefilled with the account's name, and it says what visitors see
    await expect(page.locator("#p-nick")).toHaveValue("Gus Realname");
    await expect(page.locator("#p-nick-hint")).toContainText("can open your Fediverse profile from it");
    await page.fill("#p-nick", "");
    await expect(page.locator("#p-nick-hint")).toContainText("Visitors see “Anonymous”. They can't see your account.");
    await expect(page.locator("#p-nick-hint")).toContainText("The store's moderators can always see your account.");
    await page.fill("#p-nick", "Moderator Gus");
    await expect(page.locator("#p-nick-preview")).toHaveText("Moderator Gus");
    await page.click("#p-nick-save");
    // back in the profile, which shows the new name
    await expect(page.locator("#name")).toBeHidden();
    await expect(page.locator("#p-name-sum")).toHaveText("Moderator Gus, links to your profile");
    await page.goto(`${store.base}/#app/halvsies`);
    await page.click("#ratings .r-write");
    await expect(page.locator("#w-who")).toContainText("“Moderator Gus” with a link to your Fediverse profile");
    // changing the name from here comes back to the review, with its text
    await page.fill("#w-body", "Not sent yet");
    await page.click("#w-who button");
    await page.click("#p-nick-save");
    await expect(page.locator("#write")).toBeVisible();
    await expect(page.locator("#w-body")).toHaveValue("Not sent yet");
    await page.evaluate(() => svc("/api/reviews/halvsies", { method: "PUT", body: { stars: 4, body: "Gus likes splitting bills." } }));

    // moderators see the account behind the name, and that the name looks official
    const mod = await (await browser.newContext(DESK)).newPage();
    await modSignIn(mod);
    const card = mod.locator(".mcard", { hasText: "Gus likes splitting bills." });
    await expect(card).toContainText("account name: Gus Realname");
    await expect(card).toContainText("Name looks official");
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(mod.locator("#status")).toHaveText("Published.");
    await waitFor(async () => (await published("halvsies")).some((r) => r.name === "Moderator Gus"));
    expect((await published("halvsies")).find((r) => r.name === "Moderator Gus"))
      .toMatchObject({ handle: "@gus@127.0.0.1:8222", profile: "https://127.0.0.1:8222/@gus" });

    // Anonymous: no link to the account, whatever the switch says
    await page.goto(`${store.base}/`);
    await page.click(".tabbar [data-tab=profile]");
    await page.click("#p-name-row");
    await page.fill("#p-nick", "");
    await page.click("#p-nick-save");
    await expect(page.locator("#p-name-sum")).toHaveText("Anonymous");
    await page.evaluate(() => svc("/api/reviews/halvsies", { method: "PUT", body: { stars: 4, body: "Gus still likes splitting bills." } }));
    await mod.reload();
    const again = mod.locator(".mcard", { hasText: "Gus still likes" });
    await expect(again).toContainText("account name: Gus Realname");
    await again.getByRole("button", { name: "Publish", exact: true }).click();
    await waitFor(async () => (await published("halvsies")).some((r) => r.body === "Gus still likes splitting bills."));
    const anon = (await published("halvsies")).find((r) => r.body === "Gus still likes splitting bills.");
    expect(anon).toMatchObject({ name: "Anonymous", handle: "" });
    expect(anon.profile).toBeUndefined();
    const shop = await (await browser.newContext()).newPage();
    await shop.goto(`${store.base}/#app/halvsies`);
    const who = shop.locator(".rv-list .rv", { hasText: "Gus still likes" }).locator(".rv-who");
    await expect(who).toHaveText("Anonymous");
    await expect(who.locator("a")).toHaveCount(0);
  });
});
