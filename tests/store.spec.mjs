// End-to-end tests for the store page. They run against site/ with tests/fixtures/apps.json.
import { test, expect, devices } from "@playwright/test";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors, "no uncaught errors").toEqual([]));

const tile = (page, scope, name) => page.locator(`${scope} .tile`, { hasText: name }).first();
const detailName = (page) => page.locator("#d-name");
const scrollOf = (page, sel) => page.$eval(sel, (e) => e.scrollTop);
const windowScroll = (page) => page.evaluate(() => document.scrollingElement.scrollTop);

async function open(page, hash = "") {
  await page.goto(`/${hash}`);
  await expect(page.locator("#new-row .tile").first()).toBeAttached();
}

// the features are switched on in the page itself
const withMeta = (page, metas) => page.route((u) => u.pathname === "/", async (r) => {
  const res = await r.fetch();
  let body = (await res.text()).replace(/<meta name="xdcstore-(service|submissions|beta)"[^>]*>/g, "");
  for (const [name, content] of Object.entries(metas)) body = body.replace('<meta name="theme-color"', `<meta name="${name}" content="${content}"><meta name="theme-color"`);
  await r.fulfill({ response: res, body });
});

test.describe("Discover", () => {
  test("shows picks, the New row, category rows and the all-apps link", async ({ page }) => {
    await open(page);
    await expect(page.locator("#hero .hero-card").first()).toBeVisible();
    await expect(page.locator("#new-row .tile")).toHaveCount(10);
    await expect(page.locator("#rows h2").first()).toBeVisible();
    await expect(page.locator("#new-row .rank")).toHaveCount(0); // no ranking numbers
    await page.click("#show-all");
    await expect(page.locator("#allapps")).toBeVisible();
    await expect(page.locator("#allapps .tile")).toHaveCount(13); // 14 apps, two are editions of one
  });
});

test("links from the catalog only work as https, and only the store's own scripts run", async ({ page }) => {
  const data = JSON.parse(fs.readFileSync(new URL("fixtures/apps.json", import.meta.url), "utf8"));
  const app = data.apps.find((a) => a.name === "Test Game 0");
  Object.assign(app, { source_code_url: "javascript://x.example/%0adocument.title='ran'", donate: "javascript:document.title='ran'" });
  await page.route("**/apps.json", (r) => r.fulfill({ json: data }));
  await open(page);
  await tile(page, "#new-row", "Test Game 0").click();
  await expect(detailName(page)).toHaveText("Test Game 0");
  await expect(page.locator('a[href^="javascript"]')).toHaveCount(0);
  await expect(page.locator("#detail .donate-btn")).toHaveCount(0);
  // the page's policy stops inline scripts
  await page.evaluate(() => { const a = document.createElement("a"); a.href = "javascript:void(document.title='ran')"; document.body.append(a); a.click(); });
  await page.waitForTimeout(200);
  expect(await page.title()).not.toBe("ran");
});

test("a donation link that came with one app shows on that app only", async ({ page }) => {
  const data = JSON.parse(fs.readFileSync(new URL("fixtures/apps.json", import.meta.url), "utf8"));
  data.developers = {};
  data.apps.find((a) => a.name === "Test Game 0").donate = "https://pay.example/game";
  await page.route("**/apps.json", (r) => r.fulfill({ json: data }));
  await open(page);
  await tile(page, "#new-row", "Test Game 0").click();
  await expect(page.locator("#detail .donate-btn")).toHaveAttribute("href", "https://pay.example/game");
  await page.locator("#detail .author-link").first().click();
  await expect(page.locator("#a-name")).toBeVisible();
  await expect(page.locator("#author-body .donate-btn")).toHaveCount(0);
});

test("the Before you start note is above the screenshots and description, only where an app has one", async ({ page }) => {
  await open(page, "#app/test-tool-5");
  const note = page.locator("#detail .start-note");
  await expect(note).toContainText("Before you startSend this app to your Saved Messages first.");
  expect((await note.boundingBox()).y).toBeLessThan((await page.locator("#detail .d-desc").boundingBox()).y);
  await open(page, "#app/test-tool-6");
  await expect(detailName(page)).toHaveText("Test Tool 6");
  await expect(note).toHaveCount(0);
});

test.describe("About pages", () => {
  test("Discover says what the apps are and links the explanation", async ({ page }) => {
    await open(page);
    await expect(page.locator("#view-discover header")).toContainText("Webxdc mini apps");
    await page.click("#open-webxdc");
    await expect(page.getByRole("heading", { name: "What is webxdc?" })).toBeVisible();
    await expect(page).toHaveURL(/#webxdc$/);
    await page.click("#webxdc [data-close]");
    await expect(page.locator("#discover-title")).toBeVisible();
    await expect(page.locator("#webxdc")).toBeHidden();
  });

  test("Profile opens the about page, which leads on to webxdc and back", async ({ page }) => {
    await open(page, "#profile");
    await page.click("#p-about");
    await expect(page.locator("#about")).toContainText("community-run store");
    await expect(page.locator('#about a[href="https://webxdc.org/apps/"]')).toBeVisible();
    await page.click("#about-webxdc");
    await expect(page.locator("#webxdc")).toBeVisible();
    await page.click("#webxdc [data-close]");
    await expect(page.locator("#about")).toBeVisible();
    await page.click("#about [data-close]");
    await expect(page.locator("#view-profile")).toBeVisible();
  });

  test("Watch2Gether opens a dialog about its builder", async ({ page }) => {
    await open(page, "#webxdc");
    const dialog = page.getByRole("dialog", { name: "Webxdc apps in Watch2Gether" });
    const row = page.locator("#open-w2g");
    await row.click();
    await expect(dialog.getByRole("heading")).toBeFocused(); // so a small screen starts at the top
    await expect(dialog).toContainText("Only put your own apps in the Watch2Gether store");
    await expect(dialog.getByRole("link", { name: "Open W2G Builder" })).toHaveAttribute("href", "https://builder.w2g.tv/");
    expect(await dialog.locator("img").evaluate((i) => i.decode().then(() => i.naturalWidth > 0))).toBe(true);
    // every way out closes the dialog only, not the page under it
    for (const leave of [() => page.keyboard.press("Escape"), () => dialog.getByRole("button", { name: "Close" }).click(), () => page.mouse.click(5, 5)]) {
      await leave();
      await expect(dialog).toBeHidden();
      await expect(page.locator("#webxdc")).toBeVisible();
      await expect(row).toBeFocused();
      await row.click();
      await expect(dialog).toBeVisible();
    }
    // leaving the page takes the dialog along
    await page.evaluate(() => { location.hash = "#profile"; });
    await expect(page.locator("#view-profile")).toBeVisible();
    await expect(dialog).toBeHidden();
  });

  test("the about page has its own address", async ({ page }) => {
    await open(page, "#about");
    await expect(page.getByRole("heading", { name: "About this store" })).toBeVisible();
  });
});

test.describe("Store name", () => {
  // runs the deploy step on a copy of the page
  function deploy(dir, name, base = "") {
    for (const d of ["submit", "list"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
    for (const f of ["index.html", "submit/index.html", "list/index.html", "manifest.webmanifest"]) fs.copyFileSync(path.join("site", f), path.join(dir, f));
    execFileSync("python3", ["scripts/set_store_name.py", dir], { env: { ...process.env, STORE_NAME: name, STORE_BASE_URL: base } });
    return { html: fs.readFileSync(path.join(dir, "index.html"), "utf8"), submit: fs.readFileSync(path.join(dir, "submit", "index.html"), "utf8"),
      manifest: JSON.parse(fs.readFileSync(path.join(dir, "manifest.webmanifest"), "utf8")) };
  }

  test("STORE_NAME names the page, the installed app and the about page", async ({ page }, info) => {
    fs.mkdirSync(info.outputDir, { recursive: true });
    const { html, submit, manifest } = deploy(info.outputDir, 'Tom & "Jo" <apps>');
    expect(submit).toContain("<title>Submit an app · Tom &amp; &quot;Jo&quot; &lt;apps&gt;</title>");
    expect(manifest).toMatchObject({ name: 'Tom & "Jo" <apps>', short_name: 'Tom & "Jo" <apps>', display: "standalone" });
    await page.route("http://127.0.0.1:4173/", (r) => r.fulfill({ contentType: "text/html", body: html }));
    await open(page, "#about");
    await expect(page).toHaveTitle(/Tom & "Jo" <apps>$/);
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", 'Tom & "Jo" <apps>');
    await expect(page.locator("#about")).toContainText('Tom & "Jo" <apps> is a community-run store');
  });

  test("links to the app data follow the data repository of the store", async ({ page }, info) => {
    fs.mkdirSync(path.join(info.outputDir, "submit"), { recursive: true });
    fs.copyFileSync("site/submit/index.html", path.join(info.outputDir, "submit", "index.html"));
    const run = (DATA_REPO) => execFileSync("python3", ["scripts/set_store_name.py", info.outputDir], { env: { ...process.env, DATA_REPO }, stdio: "pipe" });
    fs.copyFileSync("site/manifest.webmanifest", path.join(info.outputDir, "manifest.webmanifest"));
    fs.copyFileSync("site/index.html", path.join(info.outputDir, "index.html"));
    expect(() => run('ada/"><script>')).toThrow(/owner\/name/);
    run("ada/my-apps");
    const read = (f) => fs.readFileSync(path.join(info.outputDir, f), "utf8");
    for (const f of ["index.html", "submit/index.html"]) {
      expect(read(f)).toContain('<meta name="xdcstore-repo" content="ada/my-apps">');
      expect(read(f)).not.toContain("miniapps.chat-data");
    }
    await page.route("http://127.0.0.1:4173/", (r) => r.fulfill({ contentType: "text/html", body: read("index.html") }));
    await open(page, "#polished");
    await expect(page.locator("#polished-results")).toHaveAttribute("href", "https://github.com/ada/my-apps/blob/main/APP-REVIEWS.md");
    expect(await page.evaluate(() => DATA_REPO)).toBe("https://github.com/ada/my-apps");
  });

  test("links to the app data on a Forgejo server", async ({ page }, info) => {
    fs.mkdirSync(path.join(info.outputDir, "submit"), { recursive: true });
    for (const f of ["index.html", "submit/index.html", "manifest.webmanifest"]) fs.copyFileSync(`site/${f}`, path.join(info.outputDir, f));
    const run = (DATA_SERVER_URL) => execFileSync("python3", ["scripts/set_store_name.py", info.outputDir], { env: { ...process.env, DATA_REPO: "ada/my-apps", DATA_SERVER_URL }, stdio: "pipe" });
    expect(() => run('https://x"><script>')).toThrow(/DATA_SERVER_URL/);
    expect(() => run("http://forge.example")).toThrow(/DATA_SERVER_URL/);
    run("https://forge.example/");
    const read = (f) => fs.readFileSync(path.join(info.outputDir, f), "utf8");
    for (const f of ["index.html", "submit/index.html"]) expect(read(f)).not.toMatch(/github\.com\/(ada|https)|miniapps\.chat-data/);
    await page.route("http://127.0.0.1:4173/", (r) => r.fulfill({ contentType: "text/html", body: read("index.html") }));
    await open(page, "#polished");
    await expect(page.locator("#polished-results")).toHaveAttribute("href", "https://forge.example/ada/my-apps/src/branch/main/APP-REVIEWS.md");
    expect(await page.evaluate(() => [DATA_REPO, DATA_FILES])).toEqual(["https://forge.example/ada/my-apps", "https://forge.example/ada/my-apps/src/branch/main"]);
    // the "new file" page that takes the finished submission is GitHub's
    await page.route("http://127.0.0.1:4173/submit/", (r) => r.fulfill({ contentType: "text/html", body: read("submit/index.html") }));
    await page.goto("/submit/");
    await expect(page.locator("#copy")).toHaveCount(1);
    await expect(page.locator("#open-pr")).toBeHidden();
    await expect(page.locator("#ask-server")).toHaveAttribute("href", /^https:\/\/forge\.example\/ada\/my-apps\/issues\/new\?/);
  });

  test("the submit page lists the Forgejo servers of the store's data", async ({}, info) => {
    const data = path.join(info.outputDir, "data"), page = path.join(info.outputDir, "submit", "index.html");
    for (const d of [data, path.dirname(page)]) fs.mkdirSync(d, { recursive: true });
    for (const f of ["index.html", "manifest.webmanifest", "submit/index.html"]) fs.copyFileSync(path.join("site", f), path.join(info.outputDir, f));
    fs.writeFileSync(path.join(data, "store.json"), '{ "format": 1, "forgejo_servers": ["codeberg.org", "forge.example"] }');
    execFileSync("python3", ["scripts/set_store_name.py", info.outputDir], { env: { ...process.env, STORE_DATA: data } });
    expect(fs.readFileSync(page, "utf8")).toContain('<meta name="xdcstore-forgejo-servers" content="codeberg.org forge.example">');
  });

  test("links to the store preview with its name, address and picture", async ({}, info) => {
    fs.mkdirSync(path.join(info.outputDir, "app"), { recursive: true });
    const { html } = deploy(info.outputDir, "My store", "https://social.example/store");
    expect(html).toContain('<meta property="og:title" content="My store">');
    expect(html).toContain('<meta property="og:url" content="https://social.example/store/">');
    expect(html).toContain('<meta property="og:image" content="https://social.example/store/icons/icon-512.png">');
    expect(fs.readFileSync(path.join(info.outputDir, "list", "index.html"), "utf8")).toContain('<meta property="og:image" content="https://social.example/store/icons/icon-512.png">');
    fs.writeFileSync(path.join(info.outputDir, "app", "store.jpg"), "");
    expect(deploy(info.outputDir, "", "https://social.example/store/").html).toContain('content="https://social.example/store/app/store.jpg"');
  });

  test("without STORE_NAME a fork shows the neutral name, not someone else's", async ({ page }, info) => {
    fs.mkdirSync(info.outputDir, { recursive: true });
    const { html, manifest } = deploy(info.outputDir, "");
    expect(manifest.name).toBe("xdc store");
    expect(html).toContain("<title>xdc store</title>");
    expect(html).toContain('<meta property="og:image" content="icons/icon-512.png">');
    const text = await page.evaluate((h) => new DOMParser().parseFromString(h, "text/html").documentElement.textContent, html);
    expect(text).toContain("About this store");
    expect(text).not.toContain("miniapps.chat"); // the text; links to the source code may
  });
});

test.describe("Detail and back navigation", () => {
  test("a new app always opens at the top", async ({ page }) => {
    await open(page);
    await tile(page, "#new-row", "Test Game 0").click();
    await page.$eval("#detail .sheet-scroll", (e) => (e.scrollTop = 1500));
    await page.click("#detail-back");
    await expect(page.locator("#detail")).toBeHidden();
    await tile(page, "#new-row", "Test Tool 5").click();
    await expect(detailName(page)).toHaveText("Test Tool 5");
    expect(await scrollOf(page, "#detail .sheet-scroll")).toBe(0);
  });

  test("Back returns to the list at the same scroll position", async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.scrollTo(0, 900));
    const y = await windowScroll(page);
    expect(y).toBeGreaterThan(0);
    await page.locator("#rows .tile:visible").first().click();
    await expect(page.locator("#detail")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#detail")).toBeHidden();
    expect(await windowScroll(page)).toBe(y);
  });

  test("Back from an app opened on top of another app restores the first one and its scroll", async ({ page }) => {
    await open(page);
    await tile(page, "#new-row", "Test Game 0").click();
    await page.$eval("#detail .sheet-scroll", (e) => (e.scrollTop = 600));
    // developer page, then another of their apps (a DOM click, so the page doesn't scroll to the link first)
    await page.$eval("#detail .author-link", (e) => e.click());
    await expect(page.locator("#author")).toBeVisible();
    await tile(page, "#author", "Test Organisation 4").click();
    await expect(detailName(page)).toHaveText("Test Organisation 4");
    expect(await scrollOf(page, "#detail .sheet-scroll")).toBe(0);
    await page.click("#detail-back");
    await expect(page.locator("#author")).toBeVisible();
    await page.click("#author [data-close]");
    await expect(detailName(page)).toHaveText("Test Game 0");
    expect(await scrollOf(page, "#detail .sheet-scroll")).toBe(600);
    await page.click("#detail-back");
    await expect(page.locator("#detail")).toBeHidden();
  });

  test("category link from an app: Back walks the same way back", async ({ page }) => {
    await open(page);
    await tile(page, "#new-row", "Test Tool 5").click();
    await page.locator("#detail .d-stats .cat-link").click();
    await expect(page.locator("#view-categories")).toBeVisible();
    await expect(page.locator("#cat-title")).toContainText("Utilities");
    await tile(page, "#cat-list", "Test Tool 6").click();
    await expect(detailName(page)).toHaveText("Test Tool 6");
    await page.goBack();
    await expect(page.locator("#detail")).toBeHidden();
    await expect(page.locator("#cat-title")).toContainText("Utilities");
    await page.goBack();
    await expect(detailName(page)).toHaveText("Test Tool 5");
    await page.goBack();
    await expect(page.locator("#detail")).toBeHidden();
    await expect(page.locator("#view-discover")).toBeVisible();
  });
});

test.describe("Scrolling", () => {
  test("sheet bars stay put and only the content scrolls, without chaining to the page", async ({ page }) => {
    await open(page, "#app/md-docs");
    const bar = page.locator("#detail .sheet-bar");
    await page.waitForTimeout(400); // opening animation
    const top = (await bar.boundingBox()).y;
    await page.$eval("#detail .sheet-scroll", (e) => (e.scrollTop = 800));
    expect((await bar.boundingBox()).y).toBe(top);
    const css = await page.evaluate(() => {
      const g = (sel, p) => getComputedStyle(document.querySelector(sel))[p];
      return {
        sheet: g("#detail .sheet-scroll", "overscrollBehaviorY"),
        bar: g("#detail .sheet-bar", "touchAction"),
        tabbar: g(".tabbar", "touchAction"),
        row: g(".row-track", "overscrollBehaviorX"),
        page: g("html", "overscrollBehaviorY"),
      };
    });
    expect(css).toEqual({ sheet: "contain", bar: "none", tabbar: "none", row: "contain", page: "auto" });
  });
});

test("app page bar shows the app icon and a small Get once scrolled", async ({ page }) => {
  await open(page, "#app/md-docs");
  await expect(page.locator("#d-bar-icon")).not.toHaveClass(/show/);
  await page.locator("#detail .sheet-scroll").evaluate((e) => (e.scrollTop = 300));
  await expect(page.locator("#d-bar-icon")).toHaveClass(/show/);
  await expect(page.locator("#d-bar-icon img")).toHaveCount(1);
  await expect(page.locator("#d-get-mini")).toBeVisible();
});

test("category pages keep Back in a bar and move the title into it when scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 360 }); // the fixture category is short
  await open(page, "#category/game");
  const bar = page.locator("#cat-bar");
  await expect(bar).toBeVisible();
  await expect(bar).not.toHaveClass(/titled/);
  await page.evaluate(() => window.scrollTo(0, 200));
  await expect(bar).toHaveClass(/scrolled/);
  await expect(bar).toHaveClass(/titled/);
  await expect(page.locator("#cat-bar-title")).toHaveText("Games");
  expect((await bar.boundingBox()).y).toBe(0);
  await page.click("#cat-back");
  await expect(page.locator("#cat-grid")).toBeVisible();
  await expect(bar).toBeHidden();
});

test.describe("Escape", () => {
  test("closes an app every time, also after opening several", async ({ page }) => {
    await open(page);
    for (const name of ["Test Game 0", "Test Tool 5", "MD-Docs"]) {
      await tile(page, "#new-row", name).click();
      await expect(detailName(page)).toHaveText(name);
      await page.locator("#detail .author-link").first().focus(); // focus inside the sheet
      await page.keyboard.press("Escape");
      await expect(page.locator("#detail")).toBeHidden();
    }
  });

  test("goes from a category back to the grid, and ends a search", async ({ page }) => {
    await open(page);
    await page.click(".tabbar [data-tab=categories]");
    await page.locator(".cat-card").first().click();
    await expect(page.locator("#cat-list")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#cat-grid")).toBeVisible();

    await page.click("#search-open");
    await page.fill("#search", "tool");
    await expect(page.locator("#results")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#results")).toBeHidden();
  });

  test("works on an app opened from a link", async ({ page }) => {
    await open(page, "#app/halvsies");
    await expect(detailName(page)).toHaveText("Halvsies");
    await page.keyboard.press("Escape");
    await expect(page.locator("#detail")).toBeHidden();
    await expect(page.locator("#view-discover")).toBeVisible();
  });
});

test("an unknown app link falls back to Discover", async ({ page }) => {
  await open(page, "#app/does-not-exist");
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator("#view-discover")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});

test.describe("Tabs", () => {
  test("switching tabs is a step Back can undo", async ({ page }) => {
    await open(page, "#category/game");
    await expect(page.locator("#cat-list")).toBeVisible();
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#view-profile")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#cat-list")).toBeVisible();
    await expect(page.locator("#cat-title")).toContainText("Games");
  });

  test("tapping Categories again inside a category goes back to the grid", async ({ page }) => {
    await open(page, "#category/game");
    await expect(page.locator("#cat-list")).toBeVisible();
    await page.click(".tabbar [data-tab=categories]");
    await expect(page.locator("#cat-grid")).toBeVisible();
  });

  test("an app can be in several categories", async ({ page }) => {
    await open(page, "#category/organisation");
    await expect(tile(page, "#cat-list", "Halvsies")).toBeVisible(); // finance app tagged organisation
    await open(page, "#category/finance");
    await expect(tile(page, "#cat-list", "Halvsies")).toBeVisible();
  });
});

test.describe("Features", () => {
  test("search finds apps by name and topic", async ({ page }) => {
    await open(page);
    await page.click("#search-open");
    await page.fill("#search", "idle");
    await expect(page.locator("#results-list .tile", { hasText: "Data Dealer" })).toBeVisible();
  });

  const profileOrder = (page) => page.$$eval("main.profile > *:not([hidden])", (l) => l.map((e) => e.id === "signin-card" ? "Account" : e.id === "p-setup-end" ? "Set up" : e.querySelector("h2").textContent));
  for (const beta of ["off", "on"]) test(`Profile: order of the sections, sign-in ${beta}`, async ({ page }) => {
    if (beta === "on") await withMeta(page, { "xdcstore-service": "https://api.store.example", "xdcstore-beta": "" });
    const rest = [...(beta === "on" ? ["For developers"] : []), "Coming soon", "About", "Set up", "More"];
    await open(page, "#profile");
    // signing in comes first only when there is nothing else to show and it works
    expect(await profileOrder(page)).toEqual(beta === "on" ? ["Account", "Favourites", ...rest] : ["Favourites", "Account", ...rest]);
    await page.evaluate(() => setFavs(["md-docs"]));
    expect(await profileOrder(page)).toEqual(["Favourites", "Account", ...rest]);
    await page.evaluate(() => setFavs([]));
    expect((await profileOrder(page))[0]).toBe(beta === "on" ? "Account" : "Favourites");
  });

  test("Profile shows the newest favourites, and all of them on a page of their own", async ({ page }) => {
    await open(page, "#profile");
    const ids = await page.evaluate(() => { const l = allApps.slice(0, 6).map((a) => a.id); setFavs(l.slice(0, 4)); return l; });
    await expect(page.locator("#fav-list > li:visible")).toHaveCount(4);
    await expect(page.locator("#p-favs-all")).toBeHidden();
    const newest = await page.evaluate((l) => { setFavs(l); return allApps.find((a) => a.id === l[5]).name; }, ids);
    await expect(page.locator("#fav-list > li:visible")).toHaveCount(3); // on a phone; 4 in two columns
    await expect(page.locator("#fav-list > li").first()).toContainText(newest);
    await page.getByRole("button", { name: "Show all 6 favourites" }).click();
    await expect(page.locator("#favs-all-list > li")).toHaveCount(6);
    await expect(page).toHaveURL(/#favourites$/);
    await page.goBack();
    await expect(page.locator("#favourites")).toBeHidden();
    await expect(page.locator("#p-favs-all")).toBeFocused();
  });

  test("favourites show up in Profile and survive a reload", async ({ page }) => {
    await open(page, "#app/md-docs");
    await page.locator("#detail .fav-btn").click();
    await page.click("#detail-back");
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#fav-list .tile", { hasText: "MD-Docs" })).toBeVisible();
    await page.reload();
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#fav-list .tile", { hasText: "MD-Docs" })).toBeVisible();
  });

  test("editions switch the download", async ({ page }) => {
    await open(page, "#app/data-dealer");
    const get = page.locator("#detail .d-head a.get");
    const before = await get.getAttribute("href");
    await page.locator("#detail .seg button", { hasText: "HQ" }).click();
    await expect(get).not.toHaveAttribute("href", before);
  });

  test("a curated behaviour list counts as it is, a missing one is guessed from the code", async ({ page }) => {
    // test-game-2 calls the realtime API, but its curated list says that nothing fits
    await open(page, "#app/test-game-2");
    await expect(page.locator("#detail")).toContainText("Information");
    await expect(page.locator("#detail")).not.toContainText("Live");
    // test-tool-5 has no curated list
    await open(page, "#app/test-tool-5");
    await expect(page.locator("#detail")).toContainText("Shared with everyone");
    await expect(page.locator("#detail")).toContainText("Live");
  });

  test("licence row opens the text, and Back returns to the app", async ({ page }) => {
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .info a")).toHaveAttribute("href", "https://github.com/experintellia/md-docs/tree/v0.5.0");
    await page.locator("#detail .info button", { hasText: "MIT" }).click();
    await expect(page.locator("#license-title")).toHaveText("License of MD-Docs");
    await expect(page.locator("#license pre")).toContainText("Permission is hereby granted");
    await page.locator("#license .back").click();
    await expect(detailName(page)).toHaveText("MD-Docs");
  });

  test("an app without a recorded licence claims nothing", async ({ page }) => {
    await open(page, "#app/ordered-shopping-list");
    await expect(page.locator("#detail .info")).toContainText("LicenseSee the source code");
    await open(page, "#license/ordered-shopping-list"); // no text: falls back to the store
    await expect(page.locator("#license")).toBeHidden();
  });

  test("developer page lists all their apps", async ({ page }) => {
    await open(page, "#developer/carol");
    await expect(page.locator("#author .tile")).toHaveCount(3);
  });
});

test.describe("Rough edges", () => {
  test("a pick without a screenshot doesn't print null", async ({ page }) => {
    await open(page);
    await expect(page.locator("#hero .hero-card").first()).toHaveClass(/no-shot/); // no fixture app has one
    await expect(page.locator("#hero")).not.toContainText("null");
  });

  test("a screenshot that isn't an image is left out", async ({ page }) => {
    await page.route("**/apps.json", async (r) => {
      const data = await (await r.fetch()).json();
      for (const a of data.apps) a.screenshots = ["broken.png"];
      await r.fulfill({ json: data });
    });
    await page.route("**/broken.png", (r) => r.fulfill({ contentType: "image/png", body: "<!DOCTYPE html>" }));
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .shots img")).toHaveCount(0);
    await expect(page.locator("#hero .hero-card").first()).toHaveClass(/no-shot/);
  });

  test("says so when the apps can't be loaded, and can try again", async ({ page }) => {
    await page.route("**/apps.json", (r) => r.abort());
    await page.goto("/");
    await expect(page.locator("#load-error")).toBeVisible();
    await expect(page.locator("#show-all")).toBeHidden();
    await page.unroute("**/apps.json");
    await page.click("#load-retry");
    await expect(page.locator("#new-row .tile").first()).toBeVisible();
    await expect(page.locator("#load-error")).toBeHidden();
    await expect(page.locator("#show-all")).toBeVisible();
  });

  test("keyboard: Enter and Space open an app, Enter on its Get doesn't", async ({ page }) => {
    await open(page);
    const first = page.locator("#new-row .tile").first();
    // keep the browser from starting a real download
    await page.evaluate(() => document.addEventListener("click", (e) => { if (e.target.closest("a.get")) e.preventDefault(); }, true));
    await first.locator("a.get").press("Enter");
    await expect(page.locator("#detail")).toBeHidden();
    for (const key of ["Enter", "Space"]) {
      await first.locator(".open-app").press(key);
      await expect(page.locator("#detail")).toBeVisible();
      await page.click("#detail-back");
      await expect(page.locator("#detail")).toBeHidden();
    }
  });

  test("an unknown category link shows all categories", async ({ page }) => {
    await open(page, "#category/nonsense");
    await expect(page.locator("#cat-title")).toHaveText("Categories");
    await expect(page.locator("#cat-grid")).toBeVisible();
  });

  test("the app header fits a 320 px phone, also with Share", async ({ page }) => {
    await page.addInitScript(() => { navigator.share = async () => {}; });
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .share-btn")).toBeVisible();
    const right = await page.locator("#detail .share-btn").evaluate((e) => e.getBoundingClientRect().right);
    expect(right).toBeLessThanOrEqual(320);
  });

  test("every sheet has the same Back button", async ({ page }) => {
    await open(page);
    const wrong = await page.$$eval(".sheet .back", (bs) => bs.filter((b) => !b.classList.contains("glass") || !b.querySelector("svg") || b.textContent.trim()).length);
    expect(wrong).toBe(0);
  });
});

test.describe("Desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test("arrows reach every editor's pick and hide at the ends", async ({ page }) => {
    await open(page);
    await expect(page.locator("#hero-prev")).toBeDisabled();
    await page.click("#hero-next");
    await expect(page.locator("#hero-prev")).toBeEnabled();
    await expect(page.locator("#hero-next")).toBeDisabled(); // 3 picks, 2 visible
    await expect(page.locator("#hero .hero-card").last()).toBeInViewport({ ratio: 0.95 });
    await page.click("#hero-prev");
    await expect(page.locator("#hero-prev")).toBeDisabled();
  });

  test("a category shows six apps, and See all opens its page", async ({ page }) => {
    // every fixture app becomes a game, so there are more than six
    await page.route("**/apps.json", async (r) => {
      const data = await (await r.fetch()).json();
      for (const a of data.apps) a.category = "game";
      await r.fulfill({ json: data });
    });
    await open(page);
    await expect(page.locator("#rows .tile:visible")).toHaveCount(6);
    await page.click("#rows .see-all button");
    await expect(page.locator("#cat-title")).toHaveText("Games");
    await expect(page.locator("#cat-list .tile")).toHaveCount(13);
  });
});

test("an editor's pick opens its app wherever it is tapped, and its shadow isn't cut off", async ({ page }) => {
  await open(page);
  const card = page.locator("#hero .hero-card").first();
  const name = await card.locator("b").innerText();
  // the shadow reaches 40 px below the card (--shadow: 10px down, 30px blur)
  expect(await card.evaluate((e) => e.parentElement.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(40);
  await card.click({ position: { x: 60, y: 60 } }); // on the title at the top, not on the bar with the name
  await expect(page.locator("#detail h1")).toContainText(name);
});

test("on a phone, category rows keep all apps and there are no arrows", async ({ page }) => {
  await page.route("**/apps.json", async (r) => {
    const data = await (await r.fetch()).json();
    for (const a of data.apps) a.category = "game";
    await r.fulfill({ json: data });
  });
  await open(page);
  await expect(page.locator("#rows .tile:visible")).toHaveCount(13);
  await expect(page.locator("#rows .see-all")).toBeHidden();
  await expect(page.locator("#hero-next")).toBeHidden();
});

test.describe("Get link", () => {
  const firstGet = (page) => page.locator("#new-row a.get").first();

  test("is a plain same-page link in the browser", async ({ page }) => {
    await open(page);
    await expect(firstGet(page)).not.toHaveAttribute("target", /.+/);
  });

  test("opens the share sheet with the file in the installed iOS app", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "block" });
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { get: () => true });
      window.__shared = [];
      navigator.canShare = () => true;
      navigator.share = async (data) => { window.__shared.push(data.files.map((f) => f.name)); };
    });
    const page = await ctx.newPage();
    await open(page, "#app/md-docs");
    await page.locator("#detail .d-actions a.get").click();
    await expect.poll(() => page.evaluate(() => window.__shared)).toEqual([["md-docs.xdc"]]);
    await expect(page.locator("#detail")).toBeVisible(); // the store stays where it was
    await ctx.close();
  });

  test("stays a plain link inside Delta Chat's picker on iOS", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "block",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" });
    const page = await ctx.newPage();
    await open(page);
    await expect(firstGet(page)).not.toHaveAttribute("target", /.+/);
    await ctx.close();
  });
});

test("search field stays above the on-screen keyboard", async ({ page }) => {
  // fake a keyboard covering the bottom 300 px of the screen via the visual viewport
  await page.addInitScript(() => {
    const vv = new EventTarget();
    let h = window.innerHeight;
    Object.defineProperties(vv, { height: { get: () => h }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 } });
    Object.defineProperty(window, "visualViewport", { value: vv });
    window.__keyboard = (px) => { h = window.innerHeight - px; vv.dispatchEvent(new Event("resize")); };
  });
  await open(page);
  await page.click("#search-open");
  await page.evaluate(() => window.__keyboard(300));
  const vh = await page.evaluate(() => window.innerHeight);
  const box = await page.locator("#dock").boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(vh - 300);
  await page.evaluate(() => window.__keyboard(0));
  const after = await page.locator("#dock").boundingBox();
  expect(after.y + after.height).toBeGreaterThan(vh - 100);
});

test.describe("the keyboard in an Android app's web view", () => {
  const WV = "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/144.0 Mobile Safari/537.36";
  const width = 411, full = 651, keyboard = 293;
  /** The search field's distance to the bottom of the page, with the page this tall and this much of it covered. */
  async function search(browser, userAgent, height, covered) {
    const ctx = await browser.newContext({ userAgent, viewport: { width, height: full }, serviceWorkers: "block" });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const vv = new EventTarget();
      window.__covered = 0;
      Object.defineProperties(vv, { height: { get: () => window.innerHeight - window.__covered }, offsetTop: { get: () => 0 } });
      Object.defineProperty(window, "visualViewport", { value: vv });
    });
    await open(page);
    await page.click("#search-open");
    await page.setViewportSize({ width, height });
    await page.evaluate((px) => { window.__covered = px; window.visualViewport.dispatchEvent(new Event("resize")); }, covered);
    const box = await page.locator("#dock").boundingBox();
    await ctx.close();
    return height - box.y - box.height;
  }

  test("Delta Chat and ArcaneChat shrink the page and count the keyboard twice: the search field is right above it", async ({ browser }) => {
    const gap = await search(browser, WV, full - keyboard, keyboard);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(20);
  });

  test("an app that only shrinks the page, or only covers it, works too", async ({ browser }) => {
    expect(await search(browser, WV, full - keyboard, 0)).toBeLessThan(20);
    expect(await search(browser, WV, full, keyboard)).toBe(keyboard + 10);
  });

  test("Chrome's page height changes don't matter", async ({ browser }) => {
    expect(await search(browser, WV.replace("; wv", ""), full - 56, keyboard)).toBe(keyboard + 10);
  });
});

test("the dock stays put when iOS bounces at the top of the page or the page is zoomed", async ({ page }) => {
  await page.addInitScript(() => {
    const vv = new EventTarget();
    const now = { covered: 0, offsetTop: 0 };
    Object.defineProperties(vv, { height: { get: () => window.innerHeight - now.covered }, offsetTop: { get: () => now.offsetTop } });
    Object.defineProperty(window, "visualViewport", { value: vv });
    window.__viewport = (state) => { Object.assign(now, state); vv.dispatchEvent(new Event("scroll")); };
  });
  await open(page);
  const viewport = async (covered, offsetTop) => {
    await page.evaluate((state) => window.__viewport(state), { covered, offsetTop });
    return (await page.locator("#dock").boundingBox()).y;
  };
  const rest = await viewport(0, 0);
  expect(await viewport(0, -150)).toBe(rest); // pulled down past the top
  expect(await viewport(300, 40)).toBe(rest); // zoomed in
  await page.click("#search-open");
  expect(await viewport(0, -150)).toBe(rest);
  const lifted = await viewport(300, 0);
  expect(lifted).toBeLessThan(rest - 200);
  expect(await viewport(300, -150)).toBe(lifted); // bouncing with the keyboard open
});

test("setup page offers to install the store as a web app, and stops offering once answered", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["Desktop Chrome"], serviceWorkers: "block" });
  const page = await ctx.newPage();
  await open(page);
  await page.click("#setup-banner");
  const box = page.locator("#install-box");
  await expect(box).toBeHidden();
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt");
    e.prompt = () => {};
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(e);
  });
  await expect(box.getByRole("heading", { name: "Install the store as a web app" })).toBeVisible();
  await box.getByRole("button", { name: "Install web app" }).click();
  await expect(box).toBeHidden();
  await ctx.close();
});

test.describe("Imprint", () => {
  test("without operator details there is no imprint link", async ({ page }) => {
    await open(page);
    await expect(page.locator("#footer-imprint")).toBeHidden();
    await expect(page.locator("#p-imprint")).toBeHidden();
  });

  test("operator details from operator.json show on the imprint page", async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: {
      name: "Jane Example", address: "Example Street 1\n12345 Example City", email: "jane@example.org", phone: "+49 123 456789" } }));
    await open(page);
    await page.click("#footer-imprint a");
    await expect(page.locator("#imprint")).toBeVisible();
    await expect(page).toHaveURL(/#imprint$/);
    await expect(page.locator("#imprint-body b")).toHaveText("Jane Example");
    await expect(page.locator("#imprint-body .address")).toContainText("12345 Example City");
    await expect(page.locator('#imprint-body a[href="mailto:jane@example.org"]')).toBeVisible();
    await expect(page.locator('#imprint-body a[href="tel:+49123456789"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await page.click('.tabbar [data-tab="profile"]');
    await page.click("#p-imprint");
    await expect(page.locator("#imprint")).toBeVisible();
  });

  test("an imprint URL makes both links point there", async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: { imprint_url: "https://example.org/impressum" } }));
    await open(page);
    await expect(page.locator("#footer-imprint a")).toHaveAttribute("href", "https://example.org/impressum");
    await expect(page.locator("#p-imprint")).toHaveAttribute("href", "https://example.org/impressum");
  });

  test("a non-https imprint URL is ignored", async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: { imprint_url: "javascript:alert(1)" } }));
    await open(page);
    await expect(page.locator("#footer-imprint")).toBeHidden();
  });
});

test.describe("Problem reports and terms", () => {
  const operator = (page, json) => page.route("**/operator.json", (r) => r.fulfill({ json }));
  const mail = async (page) => {
    const url = new URL(await page.locator("#report-send").getAttribute("href"));
    return { to: url.pathname, subject: url.searchParams.get("subject"), body: url.searchParams.get("body") };
  };

  test("without any contact there is no report link, and the terms say so", async ({ page }) => {
    await open(page);
    await expect(page.locator("#footer-report")).toBeHidden();
    await expect(page.locator("#p-report")).toBeHidden();
    await page.click("#open-about");
    await page.click("#about-terms");
    await expect(page).toHaveURL(/#terms$/);
    await expect(page.locator("#terms-contact")).toContainText("hasn't set a contact address");
    await page.locator("#terms .report-link").first().click();
    await expect(page.locator("#report-none")).toBeVisible();
    await expect(page.locator("#report-form")).toBeHidden();
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .report-app")).toBeHidden();
  });

  test("the terms have rules for accounts and reviews only in a store with sign-in", async ({ page }) => {
    const terms = page.locator("#terms");
    await open(page, "#terms");
    await expect(terms).toContainText("What we don't list", { useInnerText: true });
    await expect(terms).not.toContainText("Ratings and reviews", { useInnerText: true });
    await withMeta(page, { "xdcstore-service": "https://api.store.example" });
    await page.reload();
    await expect(terms).toContainText("Ratings and reviews", { useInnerText: true });
    await expect(terms).toContainText("you don't need an account to get apps", { useInnerText: true });
  });

  test("a report becomes an email with everything filled in", async ({ page }) => {
    await operator(page, { report_email: "report@store.example", dmca_email: "copyright@store.example" });
    await open(page);
    await page.click("#footer-report button");
    await expect(page).toHaveURL(/#report$/);
    await page.click("#report-send"); // nothing filled in yet: says what is missing
    await expect(page.locator("#report-where-error")).toHaveText("Please say which app or page you mean.");
    await expect(page.locator("#report-what-error")).toHaveText("Please say what is wrong.");
    await expect(page.locator("#report-where")).toBeFocused();
    await page.selectOption("#report-topic", "privacy");
    await page.fill("#report-where", "Example app");
    await page.fill("#report-what", "Shows my address & phone\nin a screenshot");
    await expect(page.locator("#report-where-error")).toBeHidden();
    const { to, subject, body } = await mail(page);
    expect(to).toBe("report@store.example");
    expect(subject).toBe("Report: Privacy or personal data");
    expect(body).toContain("App or page: Example app\r\n");
    expect(body).toContain("Shows my address & phone\r\nin a screenshot");
    expect(body).toContain("I believe in good faith");
    await page.click("#report-copy");
    await expect(page.locator("#report-text")).toContainText("Shows my address & phone");
  });

  test("an app page starts a report about that app, also from its link", async ({ page }) => {
    await operator(page, { report_email: "report@store.example" });
    await open(page, "#app/md-docs");
    await page.click("#detail .report-app button");
    await expect(page).toHaveURL(/#report\/md-docs$/);
    await expect(page.locator("#report-where")).toHaveValue(/^MD-Docs.*#app\/md-docs$/);
    await page.fill("#report-what", "typed text");
    await page.click("#problem [data-close]");
    await expect(detailName(page)).toHaveText("MD-Docs");
    await page.goForward();
    await expect(page.locator("#report-what")).toHaveValue("typed text"); // going back doesn't lose it
    await page.reload();
    await expect(page.locator("#report-where")).toHaveValue(/#app\/md-docs$/);
  });

  test("the old copyright link opens the page with that topic and the US details", async ({ page }) => {
    await operator(page, { dmca_email: "copyright@store.example" }); // used when there is no report address
    await open(page, "#copyright");
    await expect(page.locator("#report-topic")).toHaveValue("copyright");
    await expect(page.locator("#report-us")).toBeVisible();
    await expect(page.locator("#report-email")).toHaveText("copyright@store.example");
    await page.selectOption("#report-topic", "harmful");
    await expect(page.locator("#report-us")).toBeHidden();
    await page.click("#problem .terms-link");
    await page.click("#terms [data-close]");
    await expect(page.locator("#report-topic")).toHaveValue("harmful"); // coming back keeps the choice
  });

  test("text about one app doesn't end up in a report about another", async ({ page }) => {
    await operator(page, { report_email: "report@store.example" });
    await open(page, "#report/md-docs");
    await page.fill("#report-where", "MD-Docs, the icon");
    await page.fill("#report-what", "about MD-Docs");
    await page.click("#report-copy");
    await page.click("#problem .terms-link");
    await page.locator("#terms .report-link").first().click();
    await expect(page.locator("#report-where")).toHaveValue("MD-Docs, the icon"); // same report, nothing lost
    await expect(page.locator("#report-what")).toHaveValue("about MD-Docs");
    await page.evaluate(() => { history.pushState(null, "", "#report/data-dealer"); dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    await expect(page.locator("#report-where")).toHaveValue(/^Data Dealer/);
    await expect(page.locator("#report-what")).toHaveValue("");
    await expect(page.locator("#report-text")).toBeHidden();
  });

  test("links to a removed app or with a broken address still open the page", async ({ page }) => {
    await operator(page, { report_email: "report@store.example" });
    await open(page, "#report/removed-app");
    await expect(page.locator("#report-where")).toHaveValue("removed-app");
    await page.goto("/?2#report/%E0%A4%A");
    await expect(page.locator("#problem")).toBeVisible();
    await expect(page.locator("#load-error")).toBeHidden();
  });

  test("the imprint's email is the last fallback; the terms show contact and languages", async ({ page }) => {
    await operator(page, { name: "Jane Example", email: "jane@store.example", languages: "English or German" });
    await open(page, "#profile");
    await page.click("#p-terms");
    await expect(page.locator("#terms-contact")).toContainText("jane@store.example. You can write in English or German.");
    await page.locator("#terms .report-link").first().click();
    await expect(page.locator("#report-email")).toHaveText("jane@store.example");
  });

  test("with only a copyright policy URL the page links to it; a non-https one is ignored", async ({ page }) => {
    await operator(page, { dmca_url: "https://store.example/dmca" });
    await open(page, "#profile");
    await page.click("#p-report");
    await expect(page.locator("#report-dmca-url a")).toHaveAttribute("href", "https://store.example/dmca");
    await expect(page.locator("#report-form")).toBeHidden();
    await page.unroute("**/operator.json");
    await operator(page, { dmca_url: "http://store.example/dmca" });
    await page.reload();
    await expect(page.locator("#report-none")).toBeVisible();
    await expect(page.locator("#report-dmca-url")).toBeHidden();
  });
});

test.describe("Privacy policy", () => {
  test("opens from the footer and Profile, and names no one without operator details", async ({ page }) => {
    await open(page);
    await page.click("#open-privacy");
    await expect(page.locator("#privacy")).toBeVisible();
    await expect(page).toHaveURL(/#privacy$/);
    await expect(page.locator("#operator")).toContainText("hasn't named who runs it");
    await page.keyboard.press("Escape");
    await page.click('.tabbar [data-tab="profile"]');
    await page.click("#p-privacy");
    await expect(page.locator("#privacy")).toBeVisible();
  });

  test("uses the imprint's operator details", async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: {
      name: "Jane Example", address: "Example Street 1\n12345 Example City", email: "jane@example.org", repository: "someone/store" } }));
    await open(page, "#privacy");
    await expect(page.locator("#operator b")).toHaveText("Jane Example");
    await expect(page.locator("#operator .address")).toContainText("12345 Example City");
    await expect(page.locator('#operator a[href="mailto:jane@example.org"]')).toBeVisible();
    await expect(page.locator("#privacy .policy-history")).toHaveAttribute("href", /github\.com\/someone\/store\//);
  });

  test("with only an imprint URL it points there", async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: { imprint_url: "https://example.org/impressum" } }));
    await open(page, "#privacy");
    await expect(page.locator('#operator a[href="https://example.org/impressum"]')).toBeVisible();
  });

  const policy = (page) => page.locator("#privacy");

  test("says nothing about accounts and submissions while they are off", async ({ page }) => {
    await open(page, "#privacy");
    await expect(policy(page)).toContainText("don't exist yet", { useInnerText: true });
    await expect(policy(page)).toContainText("No accounts, no cookies", { useInnerText: true });
    for (const text of ["Your account", "When you submit an app", "Our own server", "24 months", "stay public"])
      await expect(policy(page)).not.toContainText(text, { useInnerText: true });
  });

  test("covers submissions once they are open, without accounts", async ({ page }) => {
    await withMeta(page, { "xdcstore-submissions": "open" });
    await open(page, "#privacy");
    await expect(policy(page)).toContainText("This stays public, also if your app is turned down or removed later.", { useInnerText: true });
    await expect(policy(page)).toContainText("No accounts, no cookies", { useInnerText: true });
    await expect(policy(page)).not.toContainText("don't exist yet", { useInnerText: true });
    await expect(policy(page)).not.toContainText("Your account\n", { useInnerText: true });
  });

  test("covers accounts once the service is set, and names the companies from operator.json", async ({ page }) => {
    await withMeta(page, { "xdcstore-service": "https://api.store.example", "xdcstore-submissions": "open" });
    await page.route("**/operator.json", (r) => r.fulfill({ json: { service_host: "Example Hosting GmbH (Germany)", ai_provider: "Example AI Inc. (USA)" } }));
    await open(page, "#privacy");
    await expect(policy(page)).toContainText("Delete my account", { useInnerText: true });
    await expect(policy(page)).toContainText("at Example Hosting GmbH (Germany), which only processes data on our behalf", { useInnerText: true });
    await expect(policy(page)).toContainText("our own sign-in bot on our server", { useInnerText: true });
    await expect(policy(page)).toContainText("The model is run by Example AI Inc. (USA).", { useInnerText: true });
    await expect(policy(page)).not.toContainText("No accounts, no cookies", { useInnerText: true });
  });

  test("in a beta, sign-in and its policy part show for everyone; only the way to submit waits for ?beta=1", async ({ page }) => {
    await withMeta(page, { "xdcstore-service": "https://api.store.example", "xdcstore-beta": "on", "xdcstore-submissions": "open" });
    await page.goto("/#profile");
    await page.click("[data-tab=profile]");
    await expect(page.locator("#p-signin-soon")).toBeHidden();
    await expect(page.locator("#p-signin-dc")).toBeEnabled();
    expect(await page.evaluate(() => SUBMIT_SHOWN)).toBe(false);
    await expect(page.locator("#p-dev")).toBeHidden();
    await expect(page.locator("#p-soon-submit")).toBeVisible();
    await page.goto("/#privacy");
    await expect(policy(page)).toContainText("Delete my account", { useInnerText: true });
    // every visitor's browser asks our server for the ratings, signed in or not
    await expect(policy(page)).toContainText("so it receives your IP address too, also if you never sign in", { useInnerText: true });
    // the submit page can be reached without ?beta=1, so its part of the policy is there for everyone
    await expect(policy(page)).toContainText("stay public", { useInnerText: true });
    // a tester: the parameter goes from the address, and the beta stays on after reloading
    await page.goto("/?beta=1#privacy");
    await expect(page).toHaveURL(/\/#privacy$/);
    await page.reload();
    expect(await page.evaluate(() => SUBMIT_SHOWN)).toBe(true);
    await page.goto("/#profile");
    await page.click("[data-tab=profile]");
    await expect(page.locator("#p-dev-link")).toHaveAttribute("href", "https://api.store.example/developer");
    await expect(page.locator("#p-dev-text")).toContainText("Submit new ones");
    await expect(page.locator("#p-soon-submit")).toBeHidden();
    // and off again, without signing out
    await page.evaluate(() => localStorage.setItem("xs_token", "t"));
    await page.goto("/?beta=0#profile");
    expect(await page.evaluate(() => [SUBMIT_SHOWN, localStorage.getItem("xs_token")])).toEqual([false, "t"]);
  });

  test("a first visit asks the service only for the public ratings, and the store works while it is down", async ({ page }) => {
    await withMeta(page, { "xdcstore-service": "https://api.store.example", "xdcstore-beta": "on" });
    const asked = [];
    await page.route("https://api.store.example/**", (r) => { asked.push(new URL(r.request().url()).pathname); return r.abort("connectionrefused"); });
    for (const hash of ["", "#profile", "#privacy", "#app/md-docs"]) {
      await page.goto(`/${hash}`);
      await page.waitForLoadState("networkidle");
    }
    expect([...new Set(asked)].sort()).toEqual(["/public/developers.json", "/public/ratings.json"]);
    // the app page still shows, with its stars to tap
    await expect(page.locator("#d-name")).toBeVisible();
    await expect(page.locator("#ratings .r-stars button")).toHaveCount(5);
  });
});

test("the platform test opens from the About page, and Back returns there", async ({ page }) => {
  await page.goto("/#about");
  await page.click("#about-test");
  await expect(page).toHaveURL(/#test$/);
  await expect(page.locator("#test-title")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#about-title")).toBeVisible();
  await expect(page.locator("#test")).toBeHidden();
});

test.describe("Sharing a link", () => {
  // a share sheet that works, or is closed or fails with this error
  const withShare = (page, error) => page.addInitScript((name) => {
    window.__shared = [];
    navigator.share = async (data) => { window.__shared.push(data); if (name) throw new DOMException("x", name); };
  }, error);
  const shared = (page) => page.evaluate(() => window.__shared);
  const buttonsHidden = async (page) => {
    await expect(page.locator("#share-store")).toBeHidden();
    await page.click("[data-tab=profile]");
    await expect(page.locator("#p-about")).toBeVisible();
    await expect(page.locator("#p-share")).toBeHidden();
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .fav-btn")).toBeVisible();
    await expect(page.locator("#detail .share-btn")).toHaveCount(0);
  };

  test("opens the share sheet with the store's own link, from Discover and Profile", async ({ page }) => {
    await withShare(page);
    await open(page, "#profile");
    await page.click("#p-share");
    await page.click("[data-tab=discover]");
    await page.getByRole("button", { name: "Share this store" }).click();
    // one text with the link in it: as separate things they become two messages in Delta Chat on iOS
    const data = { title: "xdc store", text: "Games, polls, shared lists and other small apps to use together in a chat:\nhttp://127.0.0.1:4173/" };
    await expect.poll(() => shared(page)).toEqual([data, data]);
  });

  test("closing the share sheet or a failing one breaks nothing", async ({ context }) => {
    for (const error of ["AbortError", "NotAllowedError"]) {
      const p = await context.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e));
      await withShare(p, error);
      await open(p);
      await p.click("#share-store");
      await p.click("#share-store");
      await expect.poll(async () => (await shared(p)).length).toBe(2);
      expect(errors).toEqual([]);
    }
  });

  test("without a share sheet there are no share buttons", async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, "share", { value: undefined }); });
    await open(page);
    await buttonsHidden(page);
  });

  // the page the build writes for an app (scripts/app_pages.py)
  const appPage = (id) => execFileSync("python3", ["-c", "import sys; sys.path.insert(0, 'scripts'); import app_pages; print(app_pages.page({'id': sys.argv[1], 'name': 'X', 'subtitle': 'Y'}, None))", id]).toString();
  const withAppPages = (target) => target.route("**/app/*/", (r) =>
    r.fulfill({ contentType: "text/html", body: appPage(new URL(r.request().url()).pathname.split("/")[2]) }));

  test("an app page shares the link to that app, with the chosen edition", async ({ page }) => {
    await withShare(page);
    await withAppPages(page);
    await open(page, "#app/md-docs");
    await page.getByRole("button", { name: "Share MD-Docs" }).click();
    await expect.poll(() => shared(page)).toEqual([{ title: "MD-Docs", text: "MD-Docs: Write markdown together, live\nhttp://127.0.0.1:4173/app/md-docs/" }]);
    await open(page, "#app/data-dealer");
    await page.locator(".seg button", { hasText: "HQ" }).click();
    await page.click("#detail .share-btn");
    const url = await page.evaluate(() => window.__shared.at(-1).text.split("\n")[1]);
    expect(url).toBe("http://127.0.0.1:4173/app/data-dealer-hq/");
    await open(page, "#profile");
    await page.goto(url);
    await expect(page.locator(".seg button", { hasText: "HQ" })).toHaveAttribute("aria-pressed", "true");
  });

  test("a shared link opens the app, and Back leaves the store again", async ({ page }) => {
    await withAppPages(page);
    await page.goto("/style.css"); // where the person came from
    await page.goto("/app/md-docs/");
    await expect(detailName(page)).toHaveText("MD-Docs");
    await expect(page).toHaveURL("http://127.0.0.1:4173/#app/md-docs");
    await page.goBack();
    await expect(page).toHaveURL(/style\.css$/);
  });

  test("a shared link to an app that isn't listed any more opens the store", async ({ page }) => {
    // GitHub Pages answers with 404.html
    await page.route("**/app/gone/", (r) => r.fulfill({ status: 404, contentType: "text/html", body: fs.readFileSync("site/404.html") }));
    await page.goto("/app/gone/");
    await expect(page).toHaveURL("http://127.0.0.1:4173/");
    await expect(page.locator("#new-row .tile").first()).toBeVisible();
  });

  test("Delta Chat's app picker has no share buttons, even with a share sheet", async ({ browser }) => {
    const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36" });
    const page = await context.newPage();
    await withShare(page);
    await open(page);
    await buttonsHidden(page);
    await context.close();
  });
});

test.describe("Loading", () => {
  const PNG = fs.readFileSync("site/icons/icon-192.png");
  // every app gets an icon and a small copy of it; returns the addresses that were asked for
  async function withIcons(page) {
    const asked = [];
    await page.route("**/apps.json", async (r) => {
      const data = await (await r.fetch()).json();
      for (const a of data.apps) Object.assign(a, { icon: `apps/${a.id}.png`, thumb: `apps/${a.id}.thumb.webp` });
      await r.fulfill({ json: data });
    });
    await page.route(/\/apps\/.*\.(png|webp)$/, (r) => {
      asked.push(new URL(r.request().url()).pathname);
      return r.fulfill({ body: PNG, contentType: "image/png" });
    });
    return asked;
  }

  test("lists use the small icons, the app page the original", async ({ page }) => {
    const asked = await withIcons(page);
    await open(page);
    await expect(page.locator("#hero .icon").first()).toHaveAttribute("src", /\.thumb\.webp$/);
    expect(asked.filter((p) => p.endsWith(".png"))).toEqual([]);
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .d-head .icon")).toHaveAttribute("src", "apps/md-docs.png");
  });

  test("the app page keeps the small icon when the original can't be loaded", async ({ page }) => {
    await withIcons(page);
    await page.route("**/apps/md-docs.png", (r) => r.abort());
    await open(page, "#app/md-docs");
    await expect(page.locator("#detail .d-head .icon")).toHaveAttribute("src", "apps/md-docs.thumb.webp");
  });

  test("icons load only when they come near the screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 400 });
    await withIcons(page);
    await open(page);
    const last = page.locator("#rows .tile .icon").last();
    await expect(page.locator("#hero .icon").first()).toHaveAttribute("src", /thumb/);
    await expect(last).not.toHaveAttribute("src");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toHaveAttribute("src", /thumb/);
  });

  test("asks for the catalog once", async ({ page }) => {
    const asked = [];
    page.on("request", (r) => { if (/(apps|polished)\.json$/.test(r.url())) asked.push(new URL(r.url()).pathname); });
    await open(page);
    expect(asked.sort()).toEqual(["/apps.json", "/polished.json"]);
  });

  test("the page doesn't jump when the apps arrive", async ({ page }) => {
    await page.route("**/apps.json", async (r) => { await new Promise((ok) => setTimeout(ok, 500)); await r.continue(); });
    await page.addInitScript(() => {
      window.__shift = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shift += e.value; }).observe({ type: "layout-shift", buffered: true });
    });
    await open(page);
    await expect(page.locator("#footer")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__shift)).toBeLessThan(0.02);
  });

  test("works offline after a single visit", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await open(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    await open(page);
    await expect(page.locator("#load-error")).toBeHidden();
    await ctx.close();
  });

  test("a shared app link opens offline too", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await open(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    await page.goto("/app/md-docs/");
    await expect(detailName(page)).toHaveText("MD-Docs");
    await expect(page).toHaveURL("http://127.0.0.1:4173/#app/md-docs");
    await ctx.close();
  });

  test("offline, the pictures seen on the first visit are still there", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 14"], serviceWorkers: "allow" });
    const page = await ctx.newPage();
    // on the context: the service worker's requests don't belong to a page
    await withIcons(ctx);
    await open(page);
    const first = page.locator("#hero .icon").first();
    await expect(first).toHaveAttribute("src", /thumb/);
    const src = await first.getAttribute("src");
    await expect.poll(() => page.evaluate(async (u) => !!(await caches.match(u)), src), { timeout: 10_000 }).toBe(true);
    await ctx.setOffline(true);
    await open(page);
    await expect(first).toHaveJSProperty("naturalWidth", 192);
    await ctx.close();
  });
});

test("the page's security policy allows exactly its own inline scripts", async ({ page }) => {
  const html = fs.readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const allowed = csp.match(/'sha256-[^']+'/g) || [];
  const inline = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)].map((m) => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
  expect(allowed, "update the hashes in the Content-Security-Policy of site/index.html").toEqual(inline);
  await page.goto("/");
  expect(await page.evaluate(() => typeof window.early)).toBe("object"); // the inline script ran
});

test("only a page that opens slides in, and Back shows the one below at once", async ({ page }) => {
  await page.goto("/#app/md-docs");
  await expect(page.locator("#detail")).toBeVisible();
  await page.evaluate(() => {
    // the state right after each screen change, before any frame is drawn
    window.look = () => [...document.querySelectorAll(".sheet:not([hidden])")].map((s) => [s.id, s.getAnimations().length > 0, s.inert]);
    window.afterBack = () => new Promise((r) => { addEventListener("popstate", () => r(look()), { once: true }); back(); });
  });
  for (const id of ["signin", "problem"]) {
    // the app page stays under the new one, so the home page doesn't show through
    expect(await page.evaluate((s) => { showSheet(s); return look(); }, id)).toEqual(expect.arrayContaining([["detail", false, true], [id, true, false]]));
    await expect(page.locator("#detail")).toBeHidden();
    expect(await page.evaluate(() => afterBack())).toEqual([["detail", false, false]]);
  }
  // back before the new page has finished sliding in
  expect(await page.evaluate(() => { showSheet("signin"); return afterBack(); })).toEqual([["detail", false, false]]);
  await page.waitForTimeout(350);
  await expect(page.locator("#detail")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => showSheet("signin"));
  await expect(page.locator("#detail")).toBeHidden();
  await expect(page.locator("#signin")).toBeVisible();
});

test("only the platform test downloads an app to share", async ({ page }) => {
  await page.addInitScript(() => { navigator.share = async () => {}; });
  const apps = [];
  await page.route("**/*.xdc", (r) => { apps.push(r.request().url()); return r.fulfill({ body: "x" }); });
  await page.goto("/");
  await expect(page.locator("#new-row .tile").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(apps).toEqual([]);
  await page.goto("/#test");
  await expect(page.locator("#share-lab-buttons button")).toHaveCount(5);
  await page.goBack();
  await page.goForward();
  await expect(page.locator("#test-title")).toBeVisible();
  await expect(page.locator("#share-lab-buttons button")).toHaveCount(5);
  expect(apps).toHaveLength(1);
});

test("stars that arrive later show in the lists that are there, which stay where they were swiped to", async ({ page }) => {
  await page.goto("/");
  const tile = page.locator("#rows .tile", { hasText: "Test Game 1" }).first();
  await expect(tile).toBeAttached();
  const before = await tile.elementHandle();
  const id = await tile.getAttribute("data-app");
  const swiped = await page.evaluate(() => { const t = document.querySelector("#new-row .row-track"); t.scrollTo({ left: 300, behavior: "instant" }); return t.scrollLeft; });
  expect(swiped).toBeGreaterThan(0);
  const rate = (r) => page.evaluate(([id, r]) => { ratings = r ? { [id]: r } : {}; refreshRatings(); }, [id, r]);
  await rate({ count: 2, average: 4.5, histogram: [0, 0, 0, 1, 1] });
  await expect(tile.locator(".tile-rating")).toContainText("4.5 (2)");
  await rate({ count: 3, average: 4, histogram: [0, 0, 1, 1, 1] });
  await expect(tile.locator(".tile-rating")).toHaveCount(1);
  await expect(tile.locator(".tile-rating")).toContainText("4.0 (3)");
  expect(await tile.evaluate((e, b) => e === b, before)).toBe(true);
  expect(await page.evaluate(() => document.querySelector("#new-row .row-track").scrollLeft)).toBe(swiped);
  await rate(null);
  await expect(tile.locator(".tile-rating")).toHaveCount(0);
});

test("the list of a category stays as it is while an app from it is open, and changes with the category", async ({ page }) => {
  await page.goto("/#category/game");
  const first = page.locator("#cat-list .tile").first();
  await expect(first).toBeVisible();
  const before = await first.elementHandle();
  const names = () => page.locator("#cat-list .open-app").allTextContents();
  const games = await names();
  await first.locator(".open-app").click();
  await expect(page.locator("#detail")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#detail")).toBeHidden();
  expect(await first.evaluate((e, b) => e === b, before)).toBe(true);
  await page.click("#cat-back");
  await page.locator(".cat-card", { hasText: "Docs & Notes" }).click();
  await expect(page.locator("#cat-title")).toContainText("Docs & Notes");
  expect(await names()).not.toEqual(games);
  await expect(page.locator("#cat-list .open-app", { hasText: "MD-Docs" })).toBeVisible();
});
