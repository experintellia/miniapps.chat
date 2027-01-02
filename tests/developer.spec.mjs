// The developer pages of the Rust service (server/): claiming, numbers, submissions. Runs when XDCSTORE_BIN points
// at a built binary, like review-ui.spec.mjs; skipped otherwise.
import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BIN, signInMastodon } from "./service.mjs";
import { startWorld, SHA } from "./developer-world.mjs";

const PORT = 8160, MASTODON = 8162;
const BASE = `http://127.0.0.1:${PORT}`;
const H = { "x-xdcstore": "1" };
const ADA = { username: "ada", display_name: "Ada" }, EVE = { username: "eve", display_name: "Eve" }, RITA = { username: "rita", display_name: "Rita Reviewer" };
const XDC = fs.readFileSync("tests/fixtures/shared-list.xdc");
const SUB = { repo: "example/soup-poll", name: "Soup Poll", author: "Ada", subtitle: "What soup today?", description: "Vote for a soup.", category: "poll", license: "MIT", rights_confirmed: true };
const form = (id, sub, over = {}) => ({ headers: H, multipart: { app_id: id, meta: JSON.stringify(sub), accept_public: "1", ...over } });
const file = { name: "x.xdc", mimeType: "application/octet-stream", buffer: XDC };
let w;
/** A reviewer lets through everything that waits for a first look (in a browser of their own). */
async function letThrough(page, world = w) {
  const ctx = await page.context().browser().newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.200" } });
  const p = await ctx.newPage();
  await signInMastodon(p, world, RITA, "/review");
  const done = [];
  for (const { id } of (await (await p.request.get(`${world.base}/api/waiting`)).json()).waiting) {
    const { rev } = await (await p.request.get(`${world.base}/api/waiting/${id}`)).json();
    const res = await p.request.post(`${world.base}/api/waiting/${id}`, { headers: H, data: { rev, ok: true } });
    done.push((await res.json()).pr ?? res.status());
  }
  await ctx.close();
  return done;
}

test.describe("developer pages", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ baseURL: BASE, actionTimeout: 5000 });
  // an address for each test: sign-ins are limited per address
  let client = 0;
  test.beforeEach(({ context }) => context.setExtraHTTPHeaders({ "x-forwarded-for": `192.0.2.${++client}` }));
  test.beforeAll(async () => { w = await startWorld({ port: PORT, side: 8161, mockPorts: { mastodon: MASTODON, misskey: 8163, loginbot: 8164 } }); });
  test.afterAll(async () => { await w?.stop(); });

  const errors = [];
  test.beforeEach(({ page }) => { errors.length = 0; page.on("pageerror", (e) => errors.push(e.message)); });
  test.afterEach(() => expect(errors, "no uncaught errors").toEqual([]));
  const fits = (page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scrolling").toBe(true);

  test("needs a sign-in, and a store token isn't enough", async ({ page, request }) => {
    for (const p of ["/api/dev/apps", "/api/dev/claim", "/api/dev/form", "/api/claims"]) expect((await request.get(p)).status(), p).toBe(401);
    await page.goto("/developer/claim?app=plant-diary");
    await expect(page).toHaveURL(`${BASE}/login?next=%2Fdeveloper%2Fclaim%3Fapp%3Dplant-diary`);
    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    await expect(page.locator("main")).toContainText("Is an app of yours in the store already?");
    await fits(page);
    const claim = page.request.post("/api/dev/claim", { data: { app: "plant-diary", way: "profile" } });
    expect((await claim).status(), "no x-xdcstore header").toBe(403);
    expect((await page.request.get("/api/dev/apps", { headers: { authorization: "Bearer x" } })).status()).toBe(401);
    expect((await page.request.get("/api/claims")).status()).toBe(403);
    expect((await page.request.get("/api/dev/apps/plant-diary")).status(), "nobody else's numbers").toBe(404);
  });

  test("claims all apps of an account with a code in its description", async ({ page }) => {
    await signInMastodon(page, w, ADA, "/developer/claim");
    await page.getByPlaceholder("App, or your name").fill("https://codeberg.org/example-org");
    await expect(page.locator(".arow")).toHaveCount(1);
    await page.getByPlaceholder("App, or your name").fill("plant");
    await page.click("text=Plant Diary");
    await expect(page.locator(".opt.on")).toContainText("This also claims 2 other apps");
    await fits(page);
    await page.click("text=Check now");
    await expect(page.locator(".err").first()).toHaveText("The code isn't in the description of github.com/example yet.");
    const code = await page.locator(".opt.on .codebox code").textContent();
    expect(code).toMatch(/^xdc-claim-[a-z2-9]{12}$/);
    w.hosts.bio["github.com/example"] = `I make small apps. ${code}`;
    const claim = (app) => page.request.post("/api/dev/claim", { headers: H, data: { app, way: "profile" } });
    // not proof enough: an account or a repository that is newer than the listed version, or a repository that moved
    const made = w.hosts.made, source = "github.com/example/plant-diary";
    w.hosts.made = "2026-12-30T00:00:00Z";
    expect((await claim("plant-diary")).status()).toBe(409);
    w.hosts.made = made;
    for (const differs of [{ full_name: "example-two/plant-diary" }, { created_at: "2026-12-30T00:00:00Z" }]) {
      w.hosts.repos[source] = differs;
      const res = await claim("plant-diary");
      expect([res.status(), (await res.json()).ask]).toEqual([409, true]);
    }
    delete w.hosts.repos[source];
    // an old account and an old repository got these names, with an old release: but not with this file
    const asset = "github.com/example/plant-diary";
    for (const differs of [{ digest: `sha256:${"cd".repeat(32)}` }, { created_at: "2026-12-30T00:00:00Z" }, { digest: null, size: 9 }]) {
      w.hosts.assets[asset] = differs;
      expect((await claim("plant-diary")).status(), JSON.stringify(differs)).toBe(409);
    }
    delete w.hosts.assets[asset];
    // the other apps that come with it need the same proof
    w.hosts.assets["github.com/example/tile-tangle"] = { created_at: "2026-12-30T00:00:00Z" };
    const some = await (await claim("plant-diary")).json();
    expect(some.claimed.map((a) => a.id)).toEqual(["plant-diary"]);
    expect(some.left, "and it says what is missing").toContain("Tile Tangle");
    delete w.hosts.assets["github.com/example/tile-tangle"];
    expect((await page.request.delete("/api/dev/apps/plant-diary", { headers: H })).status()).toBe(204);
    expect((await claim("old-garden")).status(), "the app that was picked isn't an exception").toBe(409);
    expect((await (await page.request.get("/api/dev/apps")).json()).apps).toEqual([]);
    await page.click("text=Check now");
    // the third app is older than the account, so it may be from somebody who had the name before
    await expect(page.locator("h1")).toHaveText("2 apps are yours");
    await page.click("text=See your apps");
    await expect(page.locator(".rows b")).toHaveText(["Plant Diary", "Tile Tangle", "Website and donation link"]);
    // the code is no use to anybody else
    await signInMastodon(page, w, EVE, "/developer");
    expect((await page.request.post("/api/dev/claim", { headers: H, data: { app: "plant-diary", way: "profile" } })).status()).toBe(422);
  });

  test("claims one app with a file that says what it allows", async ({ page }) => {
    await signInMastodon(page, w, EVE, "/developer/claim?app=bell-box");
    await page.getByLabel("Only this app").check();
    const text = await page.locator(".opt.on .codebox code").textContent();
    const claim = () => page.request.post("/api/dev/claim", { headers: H, data: { app: "bell-box", way: "repository" } });
    w.hosts.files["codeberg.org/example-org/bell-box"] = text.split("\n")[1];
    expect((await (await claim()).json()).error).toContain("not the sentence");
    w.hosts.files["codeberg.org/example-org/bell-box"] = text;
    w.hosts.repos["codeberg.org/example-org/bell-box"] = { created_at: "2026-12-30T00:00:00Z" };
    expect((await claim()).status(), "a new repository with an old release").toBe(409);
    delete w.hosts.repos["codeberg.org/example-org/bell-box"];
    // somebody took over the name of a deleted repository: its releases are new, or there are none
    for (const released of ["2026-12-20T00:00:00Z", null]) {
      w.hosts.released = released;
      // the error text of the round before is still there, so wait for this round's answer
      const answer = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/dev/claim");
      await page.click("text=Check now");
      await answer;
      await expect(page.locator(".err").first()).toContainText("A reviewer has to look at it");
      await expect(page.locator("details.ask")).toHaveAttribute("open", "");
    }
    w.hosts.released = "2026-11-12T10:00:00Z";
    await page.click("text=Check now");
    await expect(page.locator("h1")).toHaveText("Bell Box is yours");
  });

  test("a description of an organisation works too", async ({ page }) => {
    await signInMastodon(page, w, { username: "olga", display_name: "Olga" }, "/developer");
    const { code } = await (await page.request.get("/api/dev/claim")).json();
    w.hosts.bio["codeberg.org/example-org"] = code;
    const res = await page.request.post("/api/dev/claim", { headers: H, data: { app: "bell-box", way: "profile" } });
    expect(await res.json()).toEqual({ claimed: [{ id: "bell-box", name: "Bell Box" }], unsure: [], left: [] });
  });

  test("claims an app on another Forgejo server of the store's list", async ({ page }) => {
    await signInMastodon(page, w, { username: "nils", display_name: "Nils" }, "/developer/claim?app=star-chart");
    await expect(page.locator("main")).toContainText("forge.example");
    await expect(page.locator('a[href="https://forge.example/user/settings"]')).toBeVisible();
    const { code } = await (await page.request.get("/api/dev/claim")).json();
    const claim = () => page.request.post("/api/dev/claim", { headers: H, data: { app: "star-chart", way: "profile" } });
    expect((await claim()).status(), "without the code").toBe(422);
    w.hosts.bio["forge.example/nils"] = code;
    expect((await (await claim()).json()).claimed.map((a) => a.id).sort(), "also from the second page of repositories").toEqual(["moon-phase", "star-chart"]);
    // its page can be changed then, and the submit page offers the same servers
    await page.goto("/developer/submit");
    await expect(page.locator('meta[name="xdcstore-forgejo-servers"]')).toHaveAttribute("content", "codeberg.org forge.example");
  });

  test("a reviewer decides the rest and can take claims away", async ({ page }) => {
    await signInMastodon(page, w, EVE, "/developer/claim?app=far-away");
    await page.getByLabel("How can we see that it is yours?").fill("I write on git.example as someone.");
    await page.click("button:text('Ask a reviewer')");
    await expect(page.locator(".ask")).toContainText("Sent");
    await page.reload();
    await expect(page.locator(".ask")).toContainText("You asked already");
    expect(w.hosts.asked.some((a) => a.includes("far-away")), "no other host is ever asked").toBe(false);
    await page.goto("/developer");
    await expect(page.locator("main")).toContainText("A reviewer looks at it");

    await signInMastodon(page, w, RITA, "/moderate");
    expect((await (await page.request.get("/api/me")).json()).queue.claims).toBe(1);
    await page.click("#nav-claims");
    await expect(page.locator(".mcard")).toContainText("I write on git.example as someone.");
    await expect(page.locator(".facts")).toContainText("Source code: git.example/someone/far-away");
    await expect(page.locator(".facts")).toContainText("Nobody manages it now");
    await page.route("**/api/moderation/apps", async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replaceAll("Far Away", "F" + "a".repeat(70)).replaceAll("Plant Diary", "P" + "l".repeat(70)) });
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.reload();
    await expect(page.locator(".mcard h2")).toContainText("Faaa");
    await fits(page);
    await page.unroute("**/api/moderation/apps");
    await page.reload();
    for (const width of [390, 320]) { await page.setViewportSize({ width, height: 700 }); await fits(page); }
    await page.click("text=It's theirs");
    await expect(page.locator(".mcard")).toHaveCount(0);
    const row = page.locator(".person", { hasText: "Far Away" });
    await expect(row).toContainText("Decided by a reviewer");
    await row.locator("button").dblclick(); // a double tap only opens the question
    await expect(page.locator("dialog")).toContainText("Take Far Away away?");
    await page.click("dialog >> text=Cancel");
    await expect(row).toHaveCount(1);
    await row.locator("button").click();
    await page.click('dialog button[value="yes"]');
    await expect(row).toHaveCount(0);
    // whoever asks next, the reviewer knows about it
    await signInMastodon(page, w, EVE, "/developer");
    await page.request.post("/api/dev/claim/ask", { headers: H, data: { app: "far-away", note: "Again." } });
    await signInMastodon(page, w, RITA, "/claims");
    await expect(page.locator(".facts")).toContainText("took this app away from this account before");
    await page.click("text=Decline");
    await expect(page.locator(".mcard")).toHaveCount(0);
  });

  test("shows an app's numbers, reviews and what is missing for Polished", async ({ page }) => {
    const mac = { "user-agent": "x" };
    for (let i = 0; i < 2; i++) await fetch(`${BASE}/api/downloads/plant-diary/count`, { headers: mac });
    await signInMastodon(page, w, EVE, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    const put = await page.request.put("/api/reviews/plant-diary", { headers: H, data: { stars: 4, body: "Works <b>well</b> for our balcony plants." } });
    expect(put.status(), await put.text()).toBeLessThan(300);
    await signInMastodon(page, w, RITA, "/moderate");
    const { reviews } = await (await page.request.get("/api/moderation/queue?status=waiting")).json();
    expect((await page.request.post(`/api/moderation/reviews/${reviews[0].id}`, { headers: H, data: { action: "approve", updated_at: reviews[0].updated_at } })).ok()).toBe(true);

    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator(".arow", { hasText: "Plant Diary" })).toContainText("★ 4.0 (1 rating)1 download in 30 days");
    await page.click("text=Plant Diary");
    await expect(page.locator(".ver")).toContainText("1.4.2");
    await expect(page.locator(".nums")).toHaveText("1last 30 days1in total");
    await page.locator(".plot").focus();
    await page.keyboard.press("End");
    await expect(page.locator(".readout")).toContainText(": 1 download");
    await expect(page.locator(".rev")).toContainText("Works <b>well</b> for our balcony plants.");
    await expect(page.locator("#polished")).toContainText("2 to go");
    await expect(page.locator("#polished .missing").first()).toContainText("Dark modeThe calendar stays white in dark mode.");
    await expect(page.locator("#polished")).toContainText("Looked at with version 1.4.1");
    await fits(page);
  });

  test("changes the store page of an app that came from elsewhere", async ({ page }) => {
    await signInMastodon(page, w, ADA, "/developer/app/plant-diary");
    await page.click("text=Change the store page");
    await page.fill('input[name="dev_name"]', "Ada");
    await page.click("#dev-save");
    await expect(page.locator("#title")).toHaveText("Change the store page");
    await expect(page.locator("#from")).toContainText("github.com/example/plant-diary");
    await expect(page.locator('input[name="app_id"]')).not.toBeEditable();
    await expect(page.locator('input[name="subtitle"]')).toHaveValue("Plant Diary for your chat");
    await expect(page.locator("#sources")).toBeHidden();
    await page.fill('input[name="subtitle"]', "Who watered last?");
    // the sign-in ran out meanwhile: nothing that was typed is lost
    await page.fill('textarea[name="before_you_start"]', "Water first.");
    await page.reload();
    await expect(page.locator('input[name="subtitle"]')).toHaveValue("Who watered last?");
    await expect(page.locator("#kept")).toContainText("what you typed before");
    await page.fill('textarea[name="before_you_start"]', "");
    await page.check('input[name="rights_confirmed"]');
    await page.click("#upload", { force: true });
    await expect(page.locator("#problems")).toContainText("stays public"); // and it leads there
    await page.check('input[name="accept_public"]');
    await fits(page);
    await page.click("#upload");
    // also someone with a proven claim waits for a first look
    await expect(page).toHaveURL(/\/developer\/waiting\/1$/);
    await expect(page.locator(".steps")).toContainText("only our reviewers can see it");
    await expect(page.locator(".steps li").last()).toHaveText("4Change is live in the storeUsually within an hour after the approval");
    expect(w.actions(), "nothing reaches the forge").toEqual([]);
    await page.goto("/developer/app/plant-diary");
    await expect(page.locator("text=Change the store page")).toHaveCount(0);
    expect(await letThrough(page)).toEqual([1]);
    await page.goto("/developer/submission/1");
    await expect(page.locator(".steps")).toContainText("They take a few minutes");
    const { branch, data } = w.file(1, "catalog/plant-diary.json");
    expect(branch).toMatch(/^submission\/claim\/plant-diary-[0-9a-f]{8}$/);
    expect(JSON.parse(data)).toEqual({ repo: "example/plant-diary", asset: "plant-diary.xdc", version: "v1.4.2", sha256: SHA, name: "Plant Diary", author: "Ada", subtitle: "Who watered last?",
      description: "Plant Diary, together with everyone in the chat.", category: "organisation", tags: ["family"], behaviour: ["collaborative"], license: "MIT", rights_confirmed: true, claimed: true });
    expect(w.opened(1).body, "the account isn't named").not.toContain("@ada");
    await page.goto("/developer/app/plant-diary");
    await expect(page.locator(".ver").first()).toContainText("Sent by you");
    await expect(page.locator("text=Change the store page")).toHaveCount(0); // one at a time

    // what Ada said about herself is there for the next app, and only for her
    await page.goto("/developer/submit");
    await expect(page.locator("#dev-shown")).toHaveText("Ada");

    // not without the app, not with somebody else's source, and never with the service's own fields
    const change = (over) => ({ ...SUB, repo: "example/tile-tangle", ...over });
    await signInMastodon(page, w, EVE, "/developer");
    expect((await page.request.post("/api/dev/submissions", form("tile-tangle", change(), { update: "1" }))).status()).toBe(403);
    expect((await page.request.post("/api/dev/submissions", form("tile-tangle", change()))).status()).toBe(409);
    await signInMastodon(page, w, ADA, "/developer");
    expect((await page.request.post("/api/dev/submissions", form("tile-tangle", change({ claimed: true }), { update: "1" }))).status()).toBe(422);
    expect((await page.request.post("/api/dev/submissions", form("plant-diary", change(), { update: "1" }))).status()).toBe(409);
    const { repo, ...sent } = change({ upload: true });
    expect((await page.request.post("/api/dev/submissions", form("tile-tangle", sent, { update: "1", xdc: file }))).status(), "no file instead of the repository").toBe(422);
    const res = await page.request.post("/api/dev/submissions", form("tile-tangle", change({ repo: "eve/other" }), { update: "1" }));
    expect(res.status()).toBe(201);
    expect(await letThrough(page)).toEqual([2]);
    expect(JSON.parse(w.file(2, "catalog/tile-tangle.json").data)).toMatchObject({ repo: "example/tile-tangle", version: "2.0.1", claimed: true });

    // a reviewer takes the app away: no more changes, and the same code doesn't bring it back
    await signInMastodon(page, w, RITA, "/claims");
    const { claims } = await (await page.request.get("/api/claims")).json();
    const ada = claims.find((c) => c.app_id === "tile-tangle").user_id;
    expect((await page.request.delete(`/api/claims/${ada}/tile-tangle`, { headers: H })).status()).toBe(204);
    await signInMastodon(page, w, ADA, "/developer");
    expect((await page.request.post("/api/dev/submissions/2", form("tile-tangle", change()))).status()).toBe(403);
    expect((await page.request.post("/api/dev/submissions/2/recheck", { headers: H })).status()).toBe(403);
    const again = await page.request.post("/api/dev/claim", { headers: H, data: { app: "tile-tangle", way: "profile" } });
    expect([again.status(), (await again.json()).ask]).toEqual([409, true]);
    const others = await (await page.request.post("/api/dev/claim", { headers: H, data: { app: "plant-diary", way: "profile" } })).json();
    expect(others.claimed.map((a) => a.id)).toEqual(["plant-diary"]);
    // but a reviewer can give it back
    expect((await page.request.post("/api/dev/claim/ask", { headers: H, data: { app: "tile-tangle", note: "It is mine." } })).status()).toBe(204);
    await signInMastodon(page, w, RITA, "/claims");
    await page.click("text=It's theirs");
    await expect(page.locator(".person", { hasText: "Tile Tangle" })).toContainText("Decided by a reviewer");
  });

  test("the form shows up only once its script has loaded, so nothing typed gets lost", async ({ page }) => {
    await signInMastodon(page, w, { username: "sam", display_name: "Sam" }, "/developer");
    await expect(page.locator("main >> text=Submit an app")).toBeVisible();
    let load;
    const held = new Promise((r) => { load = r; });
    await page.route("**/submit.js", async (route) => { await held; await route.continue(); });
    await page.goto("/developer/submit", { waitUntil: "commit" });
    await expect(page.locator("#title")).toBeVisible();
    await expect(page.locator("#dev")).toBeHidden();
    await expect(page.locator("#form")).toBeHidden();
    load();
    await expect(page.locator("#dev")).toBeVisible();
  });

  test("sends a new app from a repository, answers a reviewer, and manages it once it is in", async ({ page }) => {
    test.setTimeout(60_000);
    await signInMastodon(page, w, { username: "sam", display_name: "Sam" }, "/developer");
    await page.click("main >> text=Submit an app");
    await page.fill('input[name="dev_name"]', "Sam");
    await page.click("#dev-save");
    await expect(page.locator('input[name="source"][value="repo"]')).toBeChecked();
    await expect(page.locator("#preview, #open-pr, #copy")).toHaveCount(3);
    for (const s of ["#preview", "#open-pr", "#copy"]) await expect(page.locator(s)).toBeHidden();
    await page.fill('input[name="app_id"]', "soup-poll");
    await page.fill('input[name="repo"]', "example/soup-poll");
    // the next person in this browser doesn't get to see any of it
    await signInMastodon(page, w, EVE, "/developer/submit");
    await expect(page.locator('input[name="dev_name"]')).toBeVisible();
    await expect(page.locator('input[name="dev_name"]')).toHaveValue("");
    await expect(page.locator('input[name="repo"]')).toHaveValue("");
    await signInMastodon(page, w, { username: "sam", display_name: "Sam" }, "/developer/submit");
    await expect(page.locator('input[name="repo"]')).toHaveValue("example/soup-poll");
    await page.fill('input[name="app_name"]', "Soup Poll");
    await page.fill('input[name="subtitle"]', "What soup today?");
    await page.fill('textarea[name="description"]', "Vote for a soup.");
    await page.selectOption("#category", "poll");
    await page.fill('input[name="license"]', "MIT");
    await page.check('input[name="rights_confirmed"]');
    await page.check('input[name="accept_public"]');
    // somebody else signed in in another tab: nothing goes out in their name
    const other = await page.context().newPage();
    await signInMastodon(other, w, EVE, "/developer");
    await page.click("#upload");
    await expect(page.locator("#upload-status")).toContainText("Another account is signed in");
    await signInMastodon(other, w, { username: "sam", display_name: "Sam" }, "/developer");
    await expect(other).toHaveURL(/\/developer$/); // signed in; the tab stays open, because closing it here sometimes hung in CI
    await page.click("#upload");
    await expect(page).toHaveURL(/\/developer\/waiting\/\d+$/);

    // changing it while it waits
    await page.getByRole("link", { name: "Change it" }).click();
    await expect(page.locator("#title")).toHaveText("Change your submission");
    await expect(page.locator('input[name="app_name"]')).toHaveValue("Soup Poll");
    await page.fill('input[name="subtitle"]', "Which soup today?");
    await page.check('input[name="accept_public"]');
    await page.click("#upload");
    await expect(page).toHaveURL(/\/developer\/waiting\/\d+$/);
    expect(w.actions().filter((a) => JSON.stringify(a).includes("soup-poll"))).toEqual([]);
    expect(await letThrough(page)).toEqual([3]);
    expect(JSON.parse(w.file(3, "catalog/soup-poll.json").data)).toMatchObject({ subtitle: "Which soup today?" });
    await page.goto("/developer/submission/3");
    expect(w.opened(3).branch).toMatch(/^submission\/soup-poll-[0-9a-f]{8}$/);

    // the checks found something; a new release and another look
    w.report(3, "soup-poll", { ok: false, version: "v0.9.0", findings: [{ level: "error", code: "no-index", text: "There is no index.html at the top of the .xdc." }] });
    await page.reload();
    await expect(page.locator(".steps")).toContainText("There is no index.html");
    await page.getByRole("button", { name: "Check again" }).click();
    await expect.poll(() => w.actions().filter((a) => a.action === "commit").length).toBe(1);
    w.hosts.releases["github.com/example/soup-poll"] = [{ tag: "v0.9.1", file: XDC }];
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page).toHaveURL(/\/developer\/waiting\/\d+$/);
    expect(await letThrough(page)).toEqual([3]);
    await page.goto("/developer/submission/3");
    w.report(3, "soup-poll", { ok: true, version: "v0.9.1", findings: [{ level: "warn", code: "x", text: "There is no icon." }] });
    await page.reload();
    await expect(page.locator(".ch .badge")).toHaveText("Waiting for review");
    await expect(page.locator("details.more")).toContainText("1 hint");
    const hint = page.locator("details.more summary");
    await expect(hint, "keeps its triangle").toHaveCSS("display", "list-item");
    expect((await hint.boundingBox()).height).toBeGreaterThanOrEqual(44);

    // a reviewer asks for something
    await signInMastodon(page, w, RITA, "/review");
    const { pr } = await (await page.request.get("/api/submissions/3")).json();
    expect((await page.request.post("/api/submissions/3/request-changes", { headers: H, data: { head_sha: pr.head_sha, note: "Votes get lost." } })).ok()).toBe(true);
    await signInMastodon(page, w, { username: "sam", display_name: "Sam" }, "/developer");
    await expect(page.locator(".arow", { hasText: "Soup Poll" })).toContainText("Changes asked for");
    await page.click("text=Soup Poll");
    await expect(page.locator(".say")).toHaveText("Votes get lost.");
    await expect(page.locator("main"), "no names of reviewers").not.toContainText("Rita");
    await fits(page);
    await page.click("text=Change it");
    await expect(page.locator("#title")).toHaveText("Change your submission");
    await expect(page.locator("#source-upload")).toBeHidden();
    await page.fill('textarea[name="description"]', "Vote for a soup. No vote gets lost.");
    await page.check('input[name="accept_public"]');
    await page.click("#upload");
    await expect(page).toHaveURL(/\/developer\/waiting\/\d+$/);
    await page.goto("/developer/submission/3");
    await expect(page.locator("#first-look")).toContainText("waits for a first look");
    expect(JSON.parse(w.file(3, "catalog/soup-poll.json").data).description).toBe("Vote for a soup.");
    expect(await letThrough(page)).toEqual([3]);
    await page.reload();
    await expect(page.locator("#first-look")).toHaveCount(0);
    await expect(page.locator(".steps")).toContainText("Waiting for the next look");
    expect(JSON.parse(w.file(3, "catalog/soup-poll.json").data)).toMatchObject({ repo: "example/soup-poll", description: "Vote for a soup. No vote gets lost." });

    // approved: the sender manages it from now on
    w.did({ action: "merge", pr: 3 });
    await expect(async () => {
      await page.goto("/developer");
      await expect(page.locator(".badge.ok")).toHaveText("Approved", { timeout: 500 });
    }).toPass({ timeout: 15_000 }); // the forge is asked again after ten seconds
    await page.goto("/developer/submission/3");
    await expect(page.locator(".steps li").last()).toHaveText("4In the storeUsually within an hour");
    expect((await (await page.request.get("/api/dev/apps")).json()).apps.map((a) => a.id)).toEqual(["soup-poll"]);
    await signInMastodon(page, w, RITA, "/claims");
    await expect(page.locator(".person", { hasText: "soup-poll" })).toContainText("Not proven");
  });

  test("takes no files and no links, changes a submission and withdraws it", async ({ page }) => {
    await signInMastodon(page, w, EVE, "/developer");
    const sub = { ...SUB, repo: "example/bell-tower" }, { repo, ...none } = sub;
    const post = (id, s, over) => page.request.post("/api/dev/submissions", form(id, s, over));
    for (const [s, over] of [[{ ...none, upload: true }, { xdc: file }], [{ ...none, upload: true }, {}], [sub, { xdc: file }]]) {
      const res = await post("bell-tower", s, over);
      expect([res.status(), (await res.json()).problems[0]]).toEqual([422, expect.stringContaining("Apps can't be uploaded here")]);
    }
    const link = await post("bell-tower", { ...none, xdc_url: "https://files.example/b.xdc", source_code_url: "https://git.example/eve/b" });
    expect([link.status(), (await link.json()).problems[0]]).toEqual([422, expect.stringContaining("isn't enough")]);
    expect((await post("bell-tower", sub, { accept_public: "0" })).status()).toBe(422);
    expect((await post("far-away", sub)).status(), "taken").toBe(409);
    expect((await post("bell-tower", sub)).status()).toBe(201);
    const [number] = await letThrough(page);
    expect((await post("bell-tower", sub)).status(), "one at a time").toBe(409);
    const change = (s, over) => page.request.post(`/api/dev/submissions/${number}`, form("bell-tower", s, over));
    expect((await change({ ...none, upload: true }, { xdc: file })).status()).toBe(422);
    expect((await change({ ...sub, subtitle: "New words" })).status()).toBe(201);
    expect(await letThrough(page)).toEqual([number]);
    expect(JSON.parse(w.file(number, "catalog/bell-tower.json").data)).toMatchObject({ version: "v0.9.0", subtitle: "New words" });

    // only branches of submissions can be changed, and only ones in this repository
    const index = w.index(number);
    for (const other of [{ head_ref: "feature/bell-tower" }, { same_repo: false }]) {
      w.foreign(number, { ...index, ...other });
      expect((await change(sub)).status(), JSON.stringify(other)).toBe(409);
    }
    w.foreign(number, index);

    // somebody else can't touch it
    await signInMastodon(page, w, ADA, "/developer");
    expect((await change(sub)).status()).toBe(404);
    expect((await page.request.delete(`/api/dev/submissions/${number}`, { headers: H })).status()).toBe(404);

    // withdrawing it also drops a change that waits
    await signInMastodon(page, w, EVE, "/developer");
    expect((await change({ ...sub, subtitle: "Newer words" })).status()).toBe(201);
    expect(w.waiting().length).toBe(1);
    await page.goto(`/developer/submission/${number}`);
    await page.click("text=Withdraw this submission");
    await page.click("dialog >> text=Cancel");
    await page.click("text=Withdraw this submission");
    await page.click('dialog button[value="yes"]');
    await expect(page.locator(".ch .badge")).toHaveText("Withdrawn");
    expect(w.actions().slice(-2).map((a) => a.action)).toEqual(["close", "delete-branch"]);
    expect(w.waiting()).toEqual([]);
  });

  test("nobody but reviewers sees what waits, and turning it down deletes it", async ({ page }) => {
    const UMA = { username: "uma", display_name: "Uma" };
    await signInMastodon(page, w, UMA, "/developer");
    const sub = { ...SUB, repo: "example/night-owl", description: "A secret nobody should read." };
    const send = async () => (await (await page.request.post("/api/dev/submissions", form("night-owl", sub))).json()).waiting;
    const before = w.actions().length, id = await send();
    expect(id).toBeGreaterThan(0);
    expect(w.actions().length, "nothing reaches the forge").toBe(before);
    expect(w.waiting().length).toBe(1);
    expect((await page.request.get("/api/waiting")).status()).toBe(403);
    expect((await page.request.get(`/api/waiting/${id}/file/index.html`)).status()).toBe(403);
    await signInMastodon(page, w, EVE, "/developer");
    expect((await page.request.get(`/api/dev/waiting/${id}`)).status()).toBe(404);
    expect((await page.request.delete(`/api/dev/waiting/${id}`, { headers: H })).status()).toBe(404);

    // a decision counts only for what the reviewer saw
    await signInMastodon(page, w, RITA, `/review#/waiting/${id}`);
    await page.goto(`/review#/waiting/${id}`);
    await expect(page.locator(".looks")).toContainText("A secret nobody should read.");
    await expect(page.locator("#look-for")).toContainText("Nothing from this account was let through before");
    await expect(page.locator(".files button")).toHaveCount(4);
    await expect(page.locator("iframe, main img, main video"), "nothing opens by itself").toHaveCount(0);
    await page.click('[data-file="index.html"]');
    await expect(page.locator(".looking pre")).toContainText("Shared list");
    await page.click("text=‹ Files"); // on a phone a file opens over the whole screen
    await page.click('[data-file="icon.png"]');
    await expect(page.locator(".looking img")).toHaveCount(0);
    await page.click("text=Uncover this picture");
    await expect(page.locator(".looking img")).toBeVisible();
    await page.click("text=Cover it again");
    await expect(page.locator(".looking img")).toHaveCount(0);
    await page.click("text=‹ Files");
    await page.click("#show-all");
    await page.click('[data-file="icon.png"]');
    await expect(page.locator(".looking img")).toBeVisible();
    await page.click("text=‹ Files");
    await page.click("#show-all");
    await expect(page.locator(".looking img")).toHaveCount(0);
    await fits(page);
    const other = await page.context().browser().newContext({ baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": "192.0.2.201" } });
    const uma = await other.newPage();
    await signInMastodon(uma, w, UMA, "/developer");
    const again = await uma.request.post("/api/dev/submissions", form("night-owl", { ...sub, description: "Something else." }));
    expect([again.status(), (await again.json()).waiting]).toEqual([201, id]);
    expect(w.waiting().length, "in its place").toBe(1);
    await page.click("text=Let it through");
    await page.click("text=Make it public");
    await expect(page.locator("body")).toContainText("The sender changed it since you opened it");
    expect(w.actions().length).toBe(before);

    await page.reload();
    await expect(page.locator(".looks")).toContainText("Something else.");
    await page.getByRole("button", { name: "Turn it down" }).click();
    await page.fill("#dlg-note", "This isn't a mini app.");
    await page.click("text=Turn down and delete");
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator("#first-looks")).toHaveCount(0);
    expect(w.waiting(), "the file is gone").toEqual([]);
    expect(w.actions().length).toBe(before);
    expect((await page.request.get(`/api/waiting/${id}`)).status()).toBe(404);

    await uma.goto("/developer");
    await uma.click("text=Soup Poll");
    await expect(uma.locator(".say")).toHaveText("This isn't a mini app.");
    expect(JSON.stringify(await (await uma.request.get(`/api/dev/waiting/${id}`)).json())).not.toContain("Something else");
    await uma.click("text=Remove from the list");
    await expect(uma.locator("main")).not.toContainText("Soup Poll");

    // taking it back, and deleting the account
    const post = async () => (await (await uma.request.post("/api/dev/submissions", form("night-owl", sub))).json()).waiting;
    await uma.goto(`/developer/waiting/${await post()}`);
    await uma.getByRole("button", { name: "Take it back" }).click();
    await uma.click('dialog button[value="yes"]');
    await expect(uma.locator("h1")).toHaveText("Your apps");
    expect(w.waiting()).toEqual([]);
    await post();
    expect(w.waiting().length).toBe(1);
    expect((await uma.request.delete("/api/me", { headers: H })).status()).toBe(204);
    expect(w.waiting()).toEqual([]);
    expect((await (await page.request.get("/api/waiting")).json()).waiting).toEqual([]);
    await other.close();
  });

  test("what is only linked is fetched first, and only what the reviewer saw gets through", async ({ page }) => {
    const VIC = { username: "vic", display_name: "Vic" }, v2 = fs.readFileSync("tests/fixtures/shared-list-v2.xdc");
    const sum = (b) => crypto.createHash("sha256").update(b).digest("hex");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await signInMastodon(page, w, VIC, "/developer");
    const sub = { ...SUB, repo: "example/fox-hunt", name: "Fox Hunt", screenshot_urls: ["https://files.example/a.png"] };
    const send = (s) => page.request.post("/api/dev/submissions", form("fox-hunt", s));
    const before = w.actions().length;
    // what can't be fetched isn't taken, so nobody lets through something unseen
    expect((await (await send(sub)).json()).problems[0]).toContain("couldn't download the screenshot");
    w.hosts.links["files.example/a.png"] = Buffer.from("<svg onload=alert(1)>");
    expect((await send(sub)).status(), "no picture").toBe(422);
    w.hosts.links["files.example/a.png"] = png;
    w.hosts.releases["github.com/example/fox-hunt"] = [];
    expect((await (await send(sub)).json()).problems[0]).toContain("No release of github.com/example/fox-hunt");
    w.hosts.releases["github.com/example/fox-hunt"] = [{ tag: "v1", file: XDC }];
    expect((await send({ ...sub, sha256: sum(XDC), version: "v1" })).status(), "pins aren't the sender's").toBe(422);
    expect((await send(sub)).status()).toBe(201);
    expect(w.fetched(), "no file stays behind").toEqual([]);
    expect(w.actions().length).toBe(before);

    // the release changes while it waits: the reviewer's file is what gets pinned
    w.hosts.releases["github.com/example/fox-hunt"] = [{ tag: "v2", file: v2 }, { tag: "v1", file: XDC }];
    await signInMastodon(page, w, RITA, "/review");
    await page.click("#first-looks a");
    await expect(page.locator("#fetched")).toContainText("release v1");
    await expect(page.locator("#shots .covered")).toHaveCount(1);
    await expect(page.locator("#shots img")).toHaveCount(0);
    await page.click("#shots button");
    await expect(page.locator("#shots img")).toBeVisible();
    const [n] = await letThrough(page);
    const file = () => JSON.parse(w.file(n, "catalog/fox-hunt.json").data);
    expect(file()).toMatchObject({ repo: "example/fox-hunt", version: "v1", sha256: sum(XDC), screenshot_sha256: [sum(png)] });
    expect(w.opened(n).body).not.toContain("catalog/fox-hunt.xdc");

    // checking again takes the new release, which waits for a look, too
    await signInMastodon(page, w, VIC, "/developer");
    const again = async () => (await page.request.post(`/api/dev/submissions/${n}/recheck`, { headers: H })).json();
    const commits = w.actions().length;
    expect((await again()).waiting).toBeGreaterThan(0);
    expect(w.actions().length).toBe(commits);
    expect(await letThrough(page)).toEqual([n]);
    expect(file()).toMatchObject({ version: "v2", sha256: sum(v2) });
    expect((await again()).waiting, "seen already").toBe(null);
    expect(file()).toMatchObject({ version: "v2", sha256: sum(v2) });

    // once an app of theirs was accepted, pictures aren't covered anymore
    w.did({ action: "merge", pr: n });
    await signInMastodon(page, w, VIC, "/developer");
    await expect(async () => {
      expect((await (await page.request.get("/api/dev/apps")).json()).apps.map((a) => a.id)).toEqual(["fox-hunt"]);
    }).toPass({ timeout: 15_000 });
    expect((await page.request.post("/api/dev/submissions", form("fox-den", sub))).status()).toBe(201);
    await signInMastodon(page, w, RITA, "/review");
    await page.click("#first-looks a");
    await expect(page.locator("#look-for")).toContainText("has an accepted app");
    await expect(page.locator("#shots img")).toBeVisible();
    await page.click('[data-file="icon.png"]');
    await expect(page.locator(".looking img")).toBeVisible();
    await page.click("text=‹ Files");
    await page.click("text=Cover all pictures");
    await expect(page.locator("main img")).toHaveCount(0);
    expect((await letThrough(page)).length).toBe(1);

    // in the store: since when, and where
    await signInMastodon(page, w, VIC, "/developer");
    let more = { status: "listed", live_at: 1798884000, store: `${w.store}/#app/fox-hunt` };
    await page.route(`**/api/dev/submissions/${n}`, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...await a.json(), ...more } }); });
    await page.goto(`/developer/submission/${n}`);
    const last = page.locator(".steps li").last();
    await expect(last).toContainText("In the storeSince 2 January");
    await expect(last.getByRole("link", { name: "See it in the store" })).toHaveAttribute("href", more.store);
    more = { ...more, is_update: true, live_at: 0 };
    await page.reload();
    await expect(last).toHaveText("✓Change is live in the storeSee it in the store");
    more = { ...more, status: "gone" };
    await page.reload();
    await expect(last).toContainText("isn't in the store anymore");
    await page.unroute(`**/api/dev/submissions/${n}`);
  });

  test("a token of the store opens nothing here, and answers aren't kept in caches", async ({ page, request }) => {
    await signInMastodon(page, w, { username: "tom", display_name: "Tom" }, "/developer");
    const mine = await page.request.get("/api/dev/apps");
    expect(mine.status()).toBe(200);
    expect(mine.headers()["cache-control"]).toBe("no-store");
    const back = await page.request.get(`/auth/session?return_to=${encodeURIComponent(`${w.store}/`)}&nonce=abc`, { maxRedirects: 0 });
    const token = back.headers().location.match(/#xs_token=([^&]+)/)[1], headers = { ...H, authorization: `Bearer ${token}` };
    expect((await request.get("/api/me", { headers })).status()).toBe(200);
    expect((await request.get("/api/dev/apps", { headers })).status()).toBe(401);
    expect((await request.post("/api/dev/claim", { headers, data: { app: "plant-diary", way: "profile" } })).status()).toBe(401);
    expect((await request.post("/api/dev/submissions", { ...form("tom-app", SUB), headers })).status()).toBe(401);
  });

  test("claims can't be tried without end", async ({ page }) => {
    await signInMastodon(page, w, { username: "tom", display_name: "Tom" }, "/developer");
    const headers = { ...H, "x-forwarded-for": "192.0.2.77" }, tried = [];
    for (let i = 0; i < 21; i++) tried.push((await page.request.post("/api/dev/claim", { headers, data: { app: "plant-diary", way: "profile" } })).status());
    expect(tried).toEqual([...Array(20).fill(422), 429]);
  });

  test("an app that can't be opened in time still lands in the list", async ({ page }) => {
    await signInMastodon(page, w, { username: "tom", display_name: "Tom" }, "/developer");
    expect((await page.request.post("/api/dev/submissions", form("slow-app", { ...SUB, repo: "example/slow-app" }))).status()).toBe(201);
    await signInMastodon(page, w, RITA, "/review");
    const { waiting: [{ id }] } = await (await page.request.get("/api/waiting")).json();
    const { rev } = await (await page.request.get(`/api/waiting/${id}`)).json();
    w.slow(1200);
    await page.request.post(`/api/waiting/${id}`, { headers: H, data: { rev, ok: true }, timeout: 1800 }).catch(() => null); // gone before the answer
    await signInMastodon(page, w, { username: "tom", display_name: "Tom" }, "/developer");
    await expect(async () => {
      const { submissions } = await (await page.request.get("/api/dev/apps")).json();
      expect(submissions.map((s) => s.app_id)).toEqual(["slow-app"]);
    }).toPass({ timeout: 15_000 });
    w.slow(0);
  });

  test("deleting the account forgets its claims and submissions, the apps stay", async ({ page }) => {
    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    await expect(page.locator("main")).toContainText("Plant Diary");
    expect((await page.request.delete("/api/me", { headers: H })).status()).toBe(204);
    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    expect(await (await page.request.get("/api/dev/apps")).json()).toMatchObject({ apps: [], submissions: [], requests: [] });
    await signInMastodon(page, w, RITA, "/claims");
    await expect(page.locator(".person", { hasText: "Plant Diary" })).toHaveCount(0);
  });
});

test("a new version of an app in the store is compared with the one there", async ({ page }) => {
  test.skip(!BIN, "set XDCSTORE_BIN");
  const shop = await startWorld({ port: 8400, side: 8401, mockPorts: { mastodon: 8402, misskey: 8403, loginbot: 8404 }, xdcs: { "plant-diary": XDC } });
  try {
    const at = (p) => `${shop.base}${p}`, v2 = fs.readFileSync("tests/fixtures/shared-list-v2.xdc");
    await signInMastodon(page, shop, ADA, "/developer");
    const { code } = await (await page.request.get(at("/api/dev/claim?app=plant-diary"))).json();
    shop.hosts.bio["github.com/example"] = code;
    expect((await page.request.post(at("/api/dev/claim"), { headers: H, data: { app: "plant-diary", way: "profile" } })).status()).toBe(200);
    // one that came in by a link: the sender gives the new file's address
    const sub = { ...SUB, repo: undefined, name: "Plant Diary", xdc_url: "https://files.example/plant-1.xdc", source_code_url: "https://github.com/example/plant-diary" }, main = path.join(shop.dir, "forge", "main", "catalog");
    fs.mkdirSync(main, { recursive: true });
    fs.writeFileSync(path.join(main, "plant-diary.json"), JSON.stringify({ ...sub, sha256: crypto.createHash("sha256").update(XDC).digest("hex") }));
    shop.hosts.links["files.example/plant-2.xdc"] = v2;
    const sent = await page.request.post(at("/api/dev/submissions"), form("plant-diary", { ...sub, xdc_url: "https://files.example/plant-2.xdc" }, { update: "1" }));
    const { waiting } = await sent.json();
    expect(sent.status(), JSON.stringify(waiting)).toBe(201);

    await signInMastodon(page, shop, RITA, "/review");
    await page.goto(at(`/review#/waiting/${waiting}`));
    await expect(page.locator("#compared")).toHaveText("Files: 1 changed, 1 added, 0 removed, 3 unchanged since the version in the store, v1.4.2.");
    await expect(page.locator(".change.changed")).toContainText("index.html");
    await expect(page.locator(".change.added")).toContainText("style.css");
    await expect(page.locator(".change.same").first()).toBeVisible();
    await page.click("text=Only changes");
    await expect(page.locator(".change:visible")).toHaveCount(2);
    await page.click('[data-file="index.html"]');
    await expect(page.locator(".looking .lines > *").first()).toBeVisible(); // the comparison, or the whole file without Monaco
    // on a phone: the whole screen, steps through the changes, and back with the browser's own button
    const sheet = page.locator(".file-sheet"), title = sheet.locator("h2");
    expect(await sheet.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
    await expect(title).toHaveText("index.html");
    await expect(sheet).toContainText("1 of 2 changes");
    await expect(sheet.getByRole("button", { name: "Previous" })).toBeDisabled();
    await sheet.getByRole("button", { name: "Next" }).click();
    await expect(title).toHaveText("style.css");
    await expect(sheet.getByRole("button", { name: "Next" })).toBeDisabled();
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(at(`/review#/waiting/${waiting}`));
    await expect(page.locator('[data-file="style.css"]')).toBeFocused();
    await page.click('[data-file="style.css"]');
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    const get = async (where) => (await page.request.get(at(`/api/waiting/${waiting}/${where}/index.html`))).text();
    expect(await get("before")).not.toBe(await get("file"));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scrolling").toBe(true);
    await signInMastodon(page, shop, ADA, "/developer");
    expect((await page.request.get(at(`/api/waiting/${waiting}/before/index.html`))).status()).toBe(403);
    expect((await letThrough(page, shop)).length).toBe(1);
    expect(shop.waiting(), "nothing stays behind").toEqual([]);
  } finally { await shop.stop(); }
});

test("nobody can send anything until the service opens it", async ({ page }) => {
  test.skip(!BIN, "set XDCSTORE_BIN");
  const closed = await startWorld({ port: PORT + 10, side: PORT + 11, mockPorts: { mastodon: PORT + 12, misskey: PORT + 14, loginbot: PORT + 13 }, env: { XDCSTORE_SUBMIT: "" } });
  try {
    await signInMastodon(page, closed, ADA, "/developer");
    await expect(page.locator(".btn", { hasText: "Submit an app" })).toContainText("Soon");
    await expect(page.locator("main").getByRole("link", { name: "Submit an app" })).toHaveCount(0);
    expect((await page.request.post(`${closed.base}/api/dev/submissions`, form("soup-poll", SUB))).status()).toBe(404);
    await page.goto(`${closed.base}/developer/submit`);
    await expect(page.locator("#closed")).toContainText("aren't open yet");
    await expect(page.locator("#form")).toBeHidden();
  } finally { await closed.stop(); }
});

test("only reviewers can send something while the service tries it out", async ({ page }) => {
  test.skip(!BIN, "set XDCSTORE_BIN");
  const trial = await startWorld({ port: PORT + 70, side: PORT + 71, mockPorts: { mastodon: PORT + 72, misskey: PORT + 73, loginbot: PORT + 74 }, env: { XDCSTORE_SUBMIT: "reviewers" } });
  try {
    const send = () => page.request.post(`${trial.base}/api/dev/submissions`, form("soup-poll", SUB));
    await signInMastodon(page, trial, ADA, "/developer");
    await expect(page.locator(".btn", { hasText: "Submit an app" })).toContainText("Soon");
    expect((await send()).status()).toBe(404);
    await signInMastodon(page, trial, RITA, "/developer");
    await expect(page.locator("main").getByRole("link", { name: "Submit an app" })).toBeVisible();
    expect((await send()).status()).toBe(201);
  } finally { await trial.stop(); }
});
