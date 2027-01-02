// The Polished badge: the store page, the automatic checks (on small apps written here) and the record.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkApp, launch, makeRecord, noteResult } from "../scripts/check-polished.mjs";

test.describe("in the store", () => {
  test("tapping the badge explains it, with every criterion one tap further", async ({ page }) => {
    await page.goto("/#app/test-game-8");
    await page.getByRole("button", { name: "Polished", exact: true }).press("Enter");
    const about = page.locator("#polished");
    await expect(page).toHaveURL(/#polished$/);
    await expect(about.locator("#polished-summary b")).toHaveText(["webxdc basics", "In the chat", "Design and use"]);
    await expect(about.locator("#polished-criteria")).toBeHidden();
    await about.getByText("Show all details").click();
    await expect(about.locator("#polished-criteria")).toContainText("Playable against other people in the chat");
    await expect(about.getByRole("link", { name: /Polished results for developers/ })).toHaveAttribute("href", /APP-REVIEWS\.md$/);
    await about.getByRole("button", { name: /All polished apps/ }).click();
    await expect(page.locator("#polishedapps .tile b")).toHaveText(["Test Game 8"]);
    await page.click("#polishedapps [data-close]");
    await page.click("#polished [data-close]");
    await expect(page.locator("#d-name")).toHaveText("Test Game 8");
  });

  test("the polished apps have their own page, linked from Categories", async ({ page }) => {
    await page.goto("/#categories");
    await page.getByRole("button", { name: /Polished apps/ }).click();
    await expect(page).toHaveURL(/#polished-apps$/);
    await expect(page.locator("#polishedapps .tile")).toHaveCount(1);
    await page.reload(); // the address works as a link
    await page.locator("#polishedapps .tile").click();
    await expect(page.locator("#d-name")).toHaveText("Test Game 8");
  });

  test("without any polished app the page says so and Categories doesn't link it", async ({ page }) => {
    await page.route("**/apps.json", async (r) => {
      const json = await (await r.fetch()).json();
      for (const a of json.apps) delete a.polished;
      await r.fulfill({ json });
    });
    await page.goto("/#polished-apps");
    await expect(page.locator("#polishedapps")).toContainText("No app has the badge yet");
    await page.goto("/#categories");
    await expect(page.locator("#cat-grid .cat-card").first()).toBeVisible();
    await expect(page.locator("#cat-polished")).toBeHidden();
  });

  test("a polished app has the mark on its tile and lists what was checked", async ({ page }) => {
    await page.goto("/#app/test-game-8");
    const list = page.locator("#d-polished");
    await list.locator("summary").click();
    await expect(list.locator("li", { hasText: "Works offline" })).toContainText("✓Works offlineAutomatic");
    await expect(list.locator("li", { hasText: "No big bugs in state sync" })).toContainText("Reviewer");
    await expect(list.locator("li", { hasText: "Clear about who sees what" })).toContainText("–Clear about who sees whatDoesn't apply");
    // bonus points only show when the app has them
    await expect(list.locator("li", { hasText: "Basic accessibility" })).toBeVisible();
    await expect(list.locator("li", { hasText: "Hard to wreck" })).toHaveCount(0);
    await expect(list.locator("li", { hasText: "Stays fast" })).toHaveCount(0);
    await expect(list).toContainText("Checked with version v1.0 on 2026-12-20");
    await list.getByText("What the badge means").click();
    await expect(page.locator("#polished-title")).toBeVisible();
    await page.click("#polished [data-close]");
    await expect(page.locator("#d-name")).toHaveText("Test Game 8");
    await page.click("#detail-back");
    await expect(page.locator("#new-row .tile", { hasText: "Test Game 8" }).getByRole("img", { name: "Polished" })).toHaveCount(1);
  });

  const result = (r, name = "X") => ({ name, result: r, version: "v1", summary: "Fine.", big: {}, small: { touch: "The Play button is 30 px high." } });
  const RESULTS = { apps: { "md-docs": result("almost", "MD-Docs"), "data-dealer-casual": result("almost", "Data Dealer") } };

  test("review notes show on app pages only once switched on, and stay on", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => { if (r.url().endsWith("/reviews.json")) asked.push(r.url()); });
    await page.route("**/reviews.json", (r) => r.fulfill({ json: RESULTS }));
    await page.goto("/#app/md-docs");
    await expect(page.locator("#d-name")).toHaveText("MD-Docs");
    await expect(page.locator("#d-review")).toBeHidden();
    await page.goto("/#polished");
    const toggle = page.getByRole("switch", { name: /Show what's missing for Polished/ });
    await expect(toggle).not.toBeChecked();
    expect(asked).toEqual([]);
    await toggle.check();
    await page.goto("/#app/md-docs");
    await page.reload();
    const notes = page.locator("#d-review");
    await expect(notes).toContainText("can be wrong");
    await page.goto("/#app/data-dealer");
    await expect(notes.getByRole("heading")).toHaveText("What's missing for Polished");
    await expect(notes.locator("li")).toHaveText("The Play button is 30 px high.");
    await expect(notes.getByRole("link", { name: "Full findings" })).toHaveAttribute("href", /APP-REVIEWS\.md#data-dealer-casual$/);
    await page.goto("/#app/md-docs");
    await expect(notes.getByRole("link", { name: "Ask for another look" })).toHaveAttribute("href", /\/miniapps\.chat-data\/issues\/new\?template=review-my-app\.yml&title=Look\+again%3A\+MD-Docs&app=MD-Docs$/);
    await page.goto("/#app/test-tool-5");
    await expect(notes).toContainText("hasn't been checked for the Polished badge yet");
    await page.goto("/#polished");
    await toggle.uncheck();
    await page.goto("/#app/md-docs");
    await expect(page.locator("#d-name")).toHaveText("MD-Docs");
    await expect(notes).toBeHidden();
  });

  test("review notes follow the badge, also when the results are older", async ({ page }) => {
    await page.route("**/reviews.json", (r) => r.fulfill({ json: { apps: { "test-game-8": result("almost"), "test-tool-5": result("badge") } } }));
    await page.addInitScript(() => localStorage.setItem("review-notes", "on"));
    await page.goto("/#app/test-game-8");
    const notes = page.locator("#d-review");
    await expect(notes.getByRole("heading")).toHaveText("Polished check");
    await expect(notes).toContainText("Has the Polished badge");
    await expect(notes).not.toContainText("The Play button");
    await page.goto("/#app/test-tool-5");
    await expect(notes).toContainText("Looks ready for the badge");
  });

  test("the switch works when it can't be saved, also while the results are loading", async ({ page }) => {
    let release;
    const loading = new Promise((r) => { release = r; });
    await page.route("**/reviews.json", async (r) => { await loading; await r.fulfill({ json: RESULTS }); });
    await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("full"); }; });
    await page.goto("/#app/data-dealer");
    await page.goto("/#polished");
    const toggle = page.getByRole("switch", { name: /Show what's missing for Polished/ });
    await toggle.check();
    await page.goto("/#app/data-dealer");
    const notes = page.locator("#d-review");
    await expect(notes).toBeHidden();
    release();
    await expect(notes).toContainText("What's missing for Polished");
  });

  test("review notes say so when they can't be loaded", async ({ page }) => {
    await page.route("**/reviews.json", (r) => r.fulfill({ status: 404 }));
    await page.addInitScript(() => localStorage.setItem("review-notes", "on"));
    await page.goto("/#app/md-docs");
    await expect(page.locator("#d-review")).toContainText("couldn't be loaded");
  });

  test("other apps show nothing about it", async ({ page }) => {
    await page.goto("/#app/test-tool-5");
    await expect(page.locator("#d-name")).toHaveText("Test Tool 5");
    await expect(page.locator("#detail .polished-badge, #d-polished, #detail .polished-mark")).toHaveCount(0);
  });

  test("search finds polished apps, and Profile links the criteria", async ({ page }) => {
    await page.goto("/");
    await page.click("#search-open");
    await page.fill("#search", "polished");
    await expect(page.locator("#results .tile")).toHaveCount(1);
    await page.goto("/#profile");
    await page.click("#p-polished");
    await expect(page.locator("#polished-criteria h3")).toHaveText(["webxdc basics", "In the chat", "Design and use", "Bonus points"]);
  });

  test("the store still works when the criteria can't be loaded", async ({ page }) => {
    await page.route("**/polished.json", (r) => r.fulfill({ status: 404 }));
    await page.goto("/#app/test-game-8");
    await expect(page.locator("#d-polished")).toHaveCount(0);
    await page.click(".polished-badge"); // the page still says what the badge is for
    await expect(page.locator("#polished-title")).toBeVisible();
    await expect(page.locator("#polished-tested")).toBeHidden();
  });
});

test.describe("automatic checks", () => {
  let browser;
  test.beforeAll(async () => { browser = await launch(); });
  test.afterAll(() => browser.close());

  async function check(files, size = 1000) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "polished-"));
    try {
      for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
      return await checkApp(browser, dir, size, { wait: 300 });
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  }
  const answers = ({ results }) => Object.fromEntries(Object.entries(results).map(([k, r]) => [k, r.answer]));

  test("a clean app passes everything", async () => {
    const r = await check({
      "index.html": `<meta name="viewport" content="width=device-width"><style>@media (prefers-color-scheme: dark) { body { background: #111; color: #eee } }</style>
        <h1>Hello</h1><script src="webxdc.js"></script><script>
        webxdc.setUpdateListener(() => {}); document.body.append(webxdc.selfName); webxdc.sendUpdate({ payload: 1 }, "");</script>`,
      "manifest.toml": 'name = "Hello"\nsource_code_url = "https://social.example/hello"\n',
      "icon.png": "x",
    });
    expect(new Set(Object.values(answers(r)))).toEqual(new Set(["auto"]));
    expect(r.errors).toEqual([]);
  });

  test("problems are found, and unclear things are left to the reviewer", async () => {
    const r = await check({
      "index.html": `<h1 style="width: 900px">Hello</h1><script src="https://cdn.example/lib.js"></script><script>
        new WebSocket("wss://live.example/"); throw new Error("oops")</script>`,
      "manifest.toml": 'name = "Hello"\n',
    }, 6 * 1024 * 1024);
    expect(answers(r)).toEqual({ offline: "no", state: null, identity: null, dark: "no", width: "no", manifest: "no", size: null });
    expect(r.results.offline.why).toContain("cdn.example");
    expect(r.results.offline.why).toContain("live.example");
    expect(r.results.manifest.why).toBe("missing: source_code_url, icon");
    expect(r.errors).toEqual(["oops"]);
  });

  test("sideways scrolling is found with a viewport tag, a blank screen isn't a pass", async () => {
    const wide = await check({ "index.html": `<meta name="viewport" content="width=device-width"><h1 style="width: 900px">Hello</h1>` });
    expect(wide.results.width.why).toContain("sideways");
    const blank = await check({ "index.html": `<meta name="viewport" content="width=device-width">` });
    expect(answers(blank)).toMatchObject({ offline: null, dark: null });
  });
});

test("a record keeps the reviewer's answers for the same file and starts over for a new one", () => {
  const results = { offline: { answer: "auto" }, dark: { answer: "no" }, state: { answer: null } };
  const old = { sha256: "a", checks: { offline: "no", dark: "reviewer", state: "skip", sync: "reviewer", spam: "no" } };
  const same = makeRecord(old, { version: "v1", sha256: "a", today: "2026-12-20", results });
  expect(same.checks).toMatchObject({ offline: "auto", dark: "reviewer", state: "skip", sync: "reviewer", spam: "no", mobile: null });
  const next = makeRecord(old, { version: "v2", sha256: "b", today: "2026-12-21", results });
  expect(next.checks).toMatchObject({ offline: "auto", dark: "no", state: null, sync: null, spam: null });
});

test("a Before you start note counts against the badge unless the reviewer makes an exception", () => {
  const note = "Send this app to your Saved Messages first.";
  const options = { version: "v1", sha256: "a", today: "2026-12-27", results: noteResult({ before_you_start: note }), note };
  const without = { ...options, results: noteResult({}), note: null };
  expect(makeRecord(null, options).checks["right-away"]).toBe("no");
  expect(makeRecord({ sha256: "a", note, checks: { "right-away": null } }, options).checks["right-away"]).toBe("no");
  expect(makeRecord({ sha256: "a", note, checks: { "right-away": "reviewer" } }, options).checks["right-away"]).toBe("reviewer");
  expect(makeRecord(null, without).checks["right-away"]).toBe(null);
  // a note that was added or removed since asks again
  expect(makeRecord({ sha256: "a", checks: { "right-away": "reviewer" } }, options)).toMatchObject({ note, checks: { "right-away": "no" } });
  expect(makeRecord({ sha256: "a", note, checks: { "right-away": "no" } }, without).checks["right-away"]).toBe(null);
});
