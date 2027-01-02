// Accessibility of everything that needs the service: signing in, the account, ratings and reviews in the
// store, and the team pages. axe-core on each screen, then no sideways scrolling at 320 px. The submission
// review's tabs are checked in review-ui.spec.mjs, where the bundles are. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { axe } from "./axe.mjs";
import { startWorld } from "./developer-world.mjs";
import { BIN, signInMastodon, startService, startStore } from "./service.mjs";

const PORT = 8281, STORE = 4198, MASTODON = 8282, BOT = 4199;
const ANN = { username: "ann", display_name: "Ann Example", statuses_count: 812, created_at: "2019-04-02T00:00:00.000Z" };
const BEN = { username: "ben", display_name: "Ben Example", statuses_count: 2, created_at: "2026-12-20T00:00:00.000Z" };
const REVIEWER = { username: "rey", display_name: "Rey Viewer" };
let svc, store;

/** axe, and whether the page fits a 320 px wide screen (WCAG 1.4.10), also how a page looks zoomed to 400%. */
async function check(page, what) {
  expect.soft(await axe(page), what).toEqual([]);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  expect.soft(await page.evaluate(() => {
    const boxes = [document.scrollingElement, ...[...document.querySelectorAll(".sheet-scroll")].filter((e) => e.getClientRects().length)];
    return boxes.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => `${b.scrollWidth} > ${b.clientWidth}`);
  }), `${what} at 320 px`).toEqual([]);
  await page.setViewportSize(size);
}
const focused = (page) => page.evaluate(() => document.activeElement === document.body ? "nothing" : document.activeElement.id || document.activeElement.textContent.trim());

async function storeAs(browser, who) {
  const page = await (await browser.newContext({ bypassCSP: true })).newPage();
  await page.goto(`${store.base}/`);
  await page.evaluate(() => openSignIn());
  await svc.mocks.asMastodon(who);
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await page.waitForFunction(() => typeof me !== "undefined" && me && favSync !== null);
  return page;
}
async function review(page, app, stars, text) {
  await page.goto(`${store.base}/#app/${app}`);
  await page.click("#ratings .r-write, #ratings .r-edit");
  await page.click(`#w-stars button:nth-child(${stars})`);
  await page.fill("#w-body", text);
  await page.click("#w-send");
  await expect(page.locator("#detail")).toBeVisible();
}
async function teamAs(browser, who, next = "/moderate") {
  const page = await (await browser.newContext({ bypassCSP: true })).newPage();
  await svc.mocks.asMastodon(who);
  await page.goto(`${svc.base}/login?next=${next}`);
  await page.fill('input[name="instance"]', svc.mocks.mastodon);
  await page.click("text=Continue");
  return page;
}
const published = (app) => fetch(`${svc.base}/public/reviews/${app}.json`).then(async (r) => (r.ok ? (await r.json()).reviews : []), () => []);

test.describe("accessibility with the service", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial", timeout: 90_000 });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8283, loginbot: 8284 }, env: {
      XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_EXPORT_SECS: "1", XDCSTORE_APPS: `http://127.0.0.1:${STORE}/apps.json`,
      XDCSTORE_REVIEWERS: `fedi:@rey@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("signing in, in the store and on the service", async ({ browser }) => {
    const page = await (await browser.newContext({ bypassCSP: true })).newPage();
    await page.goto(`${store.base}/#app/md-docs`);
    await expect(page.locator("#ratings .r-write")).toBeVisible();
    await check(page, "app page, signed out");
    await page.click("#ratings .r-write");
    await check(page, "sign-in sheet");
    await page.fill("#si-instance", "127.0.0.1:9");
    await page.click("#si-fedi button");
    await expect(page.locator("#signin-error")).toBeVisible();
    await check(page, "sign-in sheet with an error");
    await page.goto(`${svc.base}/login`);
    await check(page, "/login");
    await page.fill("#instance", "127.0.0.1:9");
    await page.click("text=Continue");
    await expect(page.locator(".notice")).toBeVisible();
    await check(page, "/login with an error");
  });

  test("the account, ratings and reviews in the store", async ({ browser }) => {
    const page = await storeAs(browser, ANN);
    await review(page, "md-docs", 5, "We plan the weekly shopping with it. ".repeat(20));
    await review(page, "halvsies", 3, "It splits the bill.");
    await check(page, "app page with your review");
    await page.click("#ratings .r-edit");
    await check(page, "editing a review");
    await page.click("#w-delete");
    await check(page, "deleting a review");
    await page.goto(`${store.base}/#profile`);
    await page.reload();
    await expect(page.locator("#p-ratings")).toBeVisible();
    await check(page, "profile");
    for (const [row, title] of [["#p-ratings-row", "your ratings and reviews"], ["#p-name-row", "name"], ["#p-account-row", "account"]]) {
      await page.click(row);
      await expect(page.locator(".sheet:not([hidden])")).toBeVisible();
      await check(page, title);
      if (row === "#p-account-row") {
        await page.click("#p-delete");
        await check(page, "deleting the account");
      }
      await page.keyboard.press("Escape");
      await expect(page.locator(".sheet:not([hidden])")).toHaveCount(0);
      expect(await focused(page), `back from ${title}`).toBe(row.slice(1));
    }
    const team = await storeAs(browser, REVIEWER);
    await team.goto(`${store.base}/#profile`);
    await expect(team.locator("#p-staff")).toBeVisible();
    await check(team, "profile of a reviewer");
  });

  test("moderation", async ({ browser }) => {
    await review(await storeAs(browser, BEN), "md-docs", 1, "See https://spam.example for more.");
    const page = await teamAs(browser, REVIEWER);
    // Ann's two are one row, which opens
    await expect(page.locator("#tabbody > .card")).toHaveCount(2);
    await check(page, "waiting reviews");
    const row = page.locator(".pgroup");
    await row.getByRole("button", { name: "Reject all 2…" }).click();
    await expect(page.locator(".mcard")).toHaveCount(3);
    await check(page, "reasons for all of one person");
    await row.locator("> fieldset").getByLabel("Other").check();
    await row.locator("> fieldset").getByRole("button", { name: "Reject all 2" }).click();
    await expect(row.getByRole("button", { name: "Undo" })).toBeFocused();
    await check(page, "all of one person rejected");
    await row.getByRole("button", { name: "Undo" }).click();
    await row.getByRole("button", { name: "Show reviews" }).click();
    await expect(page.locator(".mcard")).toHaveCount(3);
    await check(page, "one person's reviews");
    const card = page.locator(".mcard", { hasText: "weekly shopping" });
    await card.getByRole("button", { name: "Don't publish…" }).click();
    await check(page, "reasons");
    await card.getByRole("button", { name: "Cancel" }).click();
    await card.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
    await check(page, "a decided card");
    await page.locator(".mcard", { hasText: "splits the bill" }).getByRole("button", { name: "Publish", exact: true }).click();
    await expect.poll(async () => (await published("md-docs")).length + (await published("halvsies")).length).toBe(2);

    // a reader's side of a published review, then a report and an edit
    const reader = await storeAs(browser, BEN);
    await reader.goto(`${store.base}/#app/md-docs`);
    await reader.reload();
    await expect(reader.locator(".rv .rv-report")).toBeVisible();
    await check(reader, "a published review");
    await reader.click(".rv .rv-report");
    await check(reader, "reporting a review");
    await reader.click(".rv-reasons button");
    await check(reader, "a reported review");
    const ann = await storeAs(browser, ANN);
    await review(ann, "md-docs", 4, `${"We plan the weekly shopping with it. ".repeat(20)}And the holidays.`);
    await check(ann, "app page with an edit that waits");

    for (const tab of ["waiting", "reported", "decided", "votes", "people"]) {
      await page.goto(`${svc.base}/moderate#${tab}`);
      await page.reload();
      await expect(page.locator("#tabbody :is(.mcard, .rows)").first()).toBeVisible();
      if (tab === "waiting") await expect(page.locator(".changes")).toBeVisible();
      await check(page, tab);
    }
    await page.fill("#tabbody input[type=search]", "ben");
    await expect(page.locator("#tabbody .person")).toHaveCount(1);
    await page.selectOption("#tabbody select:enabled", "moderator");
    await check(page, "a new role");
  });

  test("downloads, and accounts without a role", async ({ browser }) => {
    expect((await fetch(`${svc.base}/api/downloads/md-docs/count?t=1`)).status).toBe(204);
    const page = await teamAs(browser, REVIEWER, "/downloads");
    await expect(page.locator("#card")).toBeVisible();
    await check(page, "downloads");
    await page.goto(`${svc.base}/review`);
    await expect(page.locator("main h1")).toBeVisible();
    await check(page, "no submissions");
    const ben = await teamAs(browser, BEN);
    await expect(ben.locator(".norole, .identity").first()).toBeVisible();
    await check(ben, "no role");
    await ben.goto(`${svc.base}/login`);
    await check(ben, "signed in without a role");
  });
});

test.describe("accessibility of the developer pages", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ timeout: 90_000 });
  const H = { "x-xdcstore": "1" };
  let w;
  test.beforeAll(async () => { w = await startWorld({ port: 8290, side: 8291, mockPorts: { mastodon: 8292, misskey: 8293, loginbot: 8294 } }); });
  test.afterAll(() => w?.stop());

  test("claiming, numbers, submitting", async ({ browser }) => {
    const as = async (username, next) => {
      const page = await (await browser.newContext({ bypassCSP: true, baseURL: w.base })).newPage();
      await signInMastodon(page, w, { username, display_name: username }, next);
      await expect(page.locator("main h1")).toBeVisible();
      return page;
    };
    const page = await as("ada", "/developer");
    await check(page, "no apps yet");
    await page.goto("/developer/claim");
    await expect(page.locator(".arow").first()).toBeVisible();
    await check(page, "apps to claim");
    await page.fill("input[type=search]", "plant");
    await expect(page.locator("#status")).toHaveText("1 app");
    await page.click("text=Plant Diary");
    await page.click("text=Check now");
    await expect(page.locator(".err").first()).toBeVisible();
    await check(page, "the code isn't there yet");
    await page.getByLabel("Only this app").or(page.getByLabel("All apps of this repository")).check();
    await check(page, "claiming with a file");
    await page.getByLabel("All apps of").first().check();
    w.hosts.bio["github.com/example"] = await page.locator(".opt.on .codebox code").textContent();
    await page.click("text=Check now");
    await expect(page.locator(".done h1")).toBeFocused();
    await check(page, "claimed");
    await page.request.put("/api/reviews/plant-diary", { headers: H, data: { stars: 4, body: "Works well." } });
    await fetch(`${w.base}/api/downloads/plant-diary/count`);
    await page.goto("/developer/claim?app=far-away");
    await check(page, "asking a reviewer");
    await page.getByLabel("How can we see that it is yours?").fill("I write on git.example as someone.");
    await page.click("button:text('Ask a reviewer')");
    await expect(page.locator(".ask")).toContainText("Sent");

    const team = await as("rita", "/moderate");
    const { reviews } = await (await team.request.get("/api/moderation/queue?status=waiting")).json();
    await team.request.post(`/api/moderation/reviews/${reviews[0].id}`, { headers: H, data: { action: "approve", updated_at: reviews[0].updated_at } });
    await team.goto("/claims");
    await expect(team.locator(".mcard")).toBeVisible();
    await check(team, "claims for a reviewer");
    await team.locator(".person button").first().click();
    await check(team, "taking an app away");

    await page.goto("/developer/app/plant-diary");
    await expect(page.locator(".rev")).toBeVisible();
    await page.click("text=As a table");
    await check(page, "one app");
    await page.click("text=Stop managing this app");
    await check(page, "stop managing an app");
    await page.goto("/developer/submit?app=plant-diary");
    await expect(page.locator("#title")).toHaveText("Change the store page");
    await page.fill('input[name="dev_name"]', "Ada");
    await page.click("#dev-save");
    await expect(page.locator("#form")).toBeVisible();
    await check(page, "changing the store page");

    await page.goto("/developer/submit");
    await expect(page.locator("#dev-shown"), "known from the change before").toHaveText("Ada");
    await page.click("#dev-edit");
    await check(page, "the developer's name");
    await page.click("#dev-save");
    await check(page, "the form");
    const sent = await page.request.post("/api/dev/submissions", { headers: H, multipart: { app_id: "soup-poll", accept_public: "1", meta: JSON.stringify({ repo: "example/soup-poll",
      name: "Soup Poll", author: "Ada", subtitle: "What soup today?", description: "Vote for a soup.", category: "poll", license: "MIT", rights_confirmed: true }) } });
    expect(sent.ok(), await sent.text()).toBe(true);
    const { waiting } = await sent.json();
    await page.goto(`/developer/waiting/${waiting}`);
    await expect(page.locator(".steps")).toBeVisible();
    await check(page, "waiting for a first look");
    await team.goto("/review");
    await expect(team.locator("#first-looks a")).toBeVisible();
    await check(team, "submissions waiting for a first look");
    await team.locator("#first-looks a").click();
    await expect(team.locator(".look-actions")).toBeVisible();
    await check(team, "a first look");
    await team.getByRole("button", { name: "Turn it down" }).click();
    await check(team, "turning it down");
    await team.locator("dialog[open]").getByRole("button", { name: "Cancel" }).click();
    await team.getByRole("button", { name: "Let it through" }).click();
    await team.getByRole("button", { name: "Make it public" }).click();
    await expect(team).toHaveURL(/#\/$/);
    const n = (await (await page.request.get("/api/dev/apps")).json()).submissions[0].pr;
    await page.goto(`/developer/submission/${n}`);
    await expect(page.locator(".steps")).toBeVisible();
    await check(page, "a submission that is being checked");
    w.report(n, "soup-poll", { ok: false, version: "v0.9.0", findings: [{ level: "error", code: "no-index", text: "There is no index.html." }] });
    await page.reload();
    await expect(page.locator(".finds")).toBeVisible();
    await check(page, "a submission with a problem");
    await page.getByRole("button", { name: "Check again" }).press("Enter");
    await expect(page.locator("h1")).toBeFocused();
    await page.goto("/developer");
    await expect(page.locator(".arow").first()).toBeVisible();
    await check(page, "your apps");
  });
});

// The Delta Chat login page (loginbot/static), with the bot's answers made up
test("signing in with Delta Chat", async ({ browser }) => {
  const dir = path.join(import.meta.dirname, "..", "loginbot", "static");
  const server = http.createServer((req, res) => {
    const css = req.url === "/login.css";
    res.writeHead(200, { "content-type": css ? "text/css" : "text/html; charset=utf-8" });
    res.end(fs.readFileSync(path.join(dir, css ? "login.css" : "login.html")));
  });
  await new Promise((r) => server.listen(BOT, "127.0.0.1", r));
  try {
    const page = await (await browser.newContext({ bypassCSP: true })).newPage();
    let state = { waiting: true }, tries = 2;
    await page.route("**/checkStatus", (r) => r.fulfill({ json: state }));
    await page.route("**/requestQr", (r) => r.fulfill({ json: { link: "https://i.delta.chat/#example" } }));
    await page.route("**/requestQrSvg", (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200"/></svg>' }));
    await page.route("**/confirm", (r) => r.fulfill({ json: { success: false, tries_left: --tries } }));
    await page.goto(`http://127.0.0.1:${BOT}/`);
    await expect(page.locator("#qr")).toBeVisible();
    await check(page, "the code to scan");
    state = { code_sent: true };
    await expect(page.locator("#code")).toBeFocused();
    await check(page, "the 6 digits");
    // pasted with a space, or with the rest of the chat
    for (const text of ["246 810", " 246810\n", "Your code for store.example is in the next message.\n\nThe bot:\n246810", "246810 is your code"]) {
      await page.fill("#code", "");
      await page.evaluate((t) => {
        const data = new DataTransfer();
        data.setData("text", t);
        document.querySelector("#code").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
      await expect(page.locator("#code")).toHaveValue("246810");
    }
    await page.fill("#code", "123456");
    await page.keyboard.press("Enter");
    await expect(page.locator("#status")).toContainText("not the right code");
    await check(page, "wrong digits");
    await page.fill("#code", "123457");
    await page.locator("#confirm button").press("Enter");
    await expect(page.locator("#again")).toBeVisible();
    await check(page, "start again");
    expect.soft(await focused(page), "after too many tries").toBe("again");
    state = { waiting: true };
    await page.locator("#again").press("Enter");
    await expect(page.locator("#qr")).toBeVisible();
    expect.soft(await focused(page), "after starting again").not.toBe("nothing");
  } finally { server.close(); }
});
