// The guided submit page: it must only offer a pull request for a valid file, and the file it
// proposes must pass the same checks CI runs (site/submit/schema.js).
import { test, expect } from "@playwright/test";
import { validate } from "../site/submit/schema.js";

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/submit/");
  await page.fill('input[name="dev_name"]', "Ada");
  await page.click("#dev-save");
});
test.afterEach(() => expect(errors, "no uncaught errors").toEqual([]));

async function fill(page) {
  await page.fill('input[name="app_id"]', "shared-list");
  await page.fill('input[name="repo"]', "https://github.com/someone/shared-list");
  await page.fill('input[name="subtitle"]', "A shared shopping list");
  await page.fill('textarea[name="description"]', "Add items together, everyone in the chat sees them.");
  await page.selectOption("#category", "organisation");
  await page.fill('input[name="license"]', "MIT");
  await page.check('input[name="rights_confirmed"]');
}

test("offers the pull request only once the file is valid", async ({ page }) => {
  const link = page.locator("#open-pr");
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#problems li").first()).toBeVisible();
  await fill(page);
  await page.locator(".behaviour", { hasText: "Shared with everyone" }).click();
  await page.locator(".behaviour", { hasText: "Live" }).first().click();
  await page.locator(".chip", { hasText: "Finance" }).click();
  await expect(page.locator("#problems li")).toHaveCount(0);
  await expect(link).toHaveAttribute("aria-disabled", "false");

  const url = new URL(await link.getAttribute("href"));
  expect(url.origin + url.pathname).toBe("https://github.com/experintellia/miniapps.chat-data/new/main");
  expect(url.searchParams.get("filename")).toBe("catalog/shared-list.json");
  const file = JSON.parse(url.searchParams.get("value"));
  expect(file).toEqual({
    repo: "someone/shared-list", author: "Ada", subtitle: "A shared shopping list",
    description: "Add items together, everyone in the chat sees them.", category: "organisation",
    tags: ["finance"], behaviour: ["collaborative", "realtime"], license: "MIT", rights_confirmed: true,
  });
  expect(validate(file, "shared-list")).toEqual([]);
});

test("the Before you start note is optional, goes into the file and survives a reload", async ({ page }) => {
  await fill(page);
  await expect(page.locator("#preview")).not.toContainText("before_you_start");
  await page.getByLabel("Before you start").fill("Send this app to your Saved Messages first.");
  await expect(page.locator("#preview")).toContainText('"before_you_start": "Send this app to your Saved Messages first."');
  await expect(page.locator("#problems li")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Before you start")).toHaveValue("Send this app to your Saved Messages first.");
});

test("asks for the developer profile once, before the first app", async ({ page }) => {
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#dev")).toBeVisible();
  await expect(page.locator("#form")).toBeHidden();
  await page.click("#dev-save"); // the name is required
  await expect(page.locator("#form")).toBeHidden();
  await page.fill('input[name="dev_name"]', "Ada Dev");
  await page.fill('input[name="dev_url"]', "https://codeberg.org/ada");
  await page.click("#dev-save");
  await expect(page.locator("#dev-summary")).toContainText("Submitting as Ada Dev");
  await page.reload();
  await expect(page.locator("#form")).toBeVisible();
  await expect(page.locator("#preview")).toContainText('"author_url": "https://codeberg.org/ada"');
});

test("Codeberg releases are a recommended source too", async ({ page }) => {
  await fill(page);
  await page.check('input[name="source"][value="codeberg"]');
  await expect(page.locator(".source-card", { hasText: "Codeberg releases" })).toContainText("Recommended");
  await page.fill('input[name="repo"]', "https://codeberg.org/someone/shared-list");
  await expect(page.locator("#preview")).toContainText('"forge": "codeberg.org"');
  await expect(page.locator("#preview")).toContainText('"repo": "someone/shared-list"');
  await expect(page.locator("#problems li")).toHaveCount(0);
});

test("games get game behaviours, apps get app behaviours", async ({ page }) => {
  await expect(page.locator(".behaviour")).toHaveCount(5);
  await expect(page.locator(".behaviour", { hasText: "Take turns" })).toHaveCount(0);
  await page.selectOption("#category", "game");
  await expect(page.locator('input[name="kind"][value="game"]')).toBeChecked();
  await expect(page.locator(".behaviour", { hasText: "Take turns" })).toHaveCount(1);
  await expect(page.locator(".behaviour", { hasText: "Shared with everyone" })).toHaveCount(0);
  await expect(page.locator(".bgroup h3")).toHaveText(["Playing together", "Extras"]);
});

test("uses the store's behaviour labels and explains what each needs", async ({ page }) => {
  await expect(page.locator(".behaviour")).toHaveCount(5);
  await expect(page.locator(".behaviour", { hasText: "Shared with everyone" })).toContainText("uses webxdc.sendUpdate");
  await expect(page.locator(".behaviour", { hasText: "Needs others online" })).toContainText("uses webxdc.joinRealtimeChannel");
});

test("explains problems in plain words", async ({ page }) => {
  await fill(page);
  // "Just for you" and sharing exclude each other, so ticking one unticks the other
  await page.locator(".behaviour", { hasText: "Just for you" }).click();
  await page.locator(".behaviour", { hasText: "Shared with everyone" }).click();
  await expect(page.locator('input[value="solo"]')).not.toBeChecked();
  await expect(page.locator('input[value="collaborative"]')).toBeChecked();
  await page.fill('input[name="app_id"]', "Bad Id");
  await expect(page.locator("#problems")).toContainText("The file name must be the app id");
  await expect(page.locator("#open-pr")).toHaveAttribute("aria-disabled", "true");
});

test("a direct .xdc link needs the source code link", async ({ page }) => {
  await fill(page);
  await page.check('input[name="source"][value="url"]');
  await expect(page.locator('input[name="repo"]')).toBeHidden();
  await page.fill('input[name="xdc_url"]', "https://codeberg.org/someone/app/releases/download/v1/app.xdc");
  await expect(page.locator("#problems")).toContainText('"Source code"');
  await page.fill('input[name="source_code_url"]', "https://codeberg.org/someone/app");
  await expect(page.locator("#problems li")).toHaveCount(0);
});

test("leads to what is missing, for keyboard and screen reader too", async ({ page }) => {
  await expect(page.locator("#form legend").first()).toBeFocused(); // after "Save and continue"
  await fill(page);
  await page.fill('input[name="repo"]', "nonsense");
  await expect(page.locator("#problems")).toContainText('"GitHub repository" must look like');
  await page.locator("#open-pr").press("Enter");
  const repo = page.locator('input[name="repo"]');
  await expect(repo).toBeFocused();
  await expect(repo).toHaveAttribute("aria-invalid", "true");
  await expect(repo).toHaveAccessibleName("GitHub repository");
  await expect(repo).toHaveAccessibleDescription(/must look like/);
  await expect(page.locator("#problems-count")).toHaveText("1 thing still to fix");
  await repo.fill("someone/shared-list");
  await expect(repo).not.toHaveAttribute("aria-invalid");
});

test("says why the profile can't be saved", async ({ page }) => {
  await page.click("#dev-edit");
  await expect(page.locator("#dev legend")).toBeFocused();
  await page.fill('input[name="dev_name"]', "   ");
  await page.click("#dev-save");
  await expect(page.locator('input[name="dev_name"]')).toBeFocused();
  expect(await page.$eval('input[name="dev_name"]', (e) => e.validationMessage)).toContain("Enter your name");
  await page.fill('input[name="dev_name"]', "Ada");
  await page.fill('input[name="dev_url"]', "http://example.org");
  await page.click("#dev-save");
  await expect(page.locator('input[name="dev_url"]')).toBeFocused();
  await page.fill('input[name="dev_url"]', "https://example.org");
  await page.click("#dev-save");
  await expect(page.locator("#form")).toBeVisible();
});

test("keeps a draft when the page is reloaded", async ({ page }) => {
  await fill(page);
  await page.reload();
  await expect(page.locator('input[name="app_id"]')).toHaveValue("shared-list");
  await expect(page.locator("#category")).toHaveValue("organisation");
});

test("fits a small phone: no sideways scrolling, big enough buttons", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await fill(page);
  for (const source of ["repo", "codeberg", "url"]) {
    await page.locator(`.source-card:has(input[value="${source}"])`).click();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    expect(wide, `no overflow with source ${source}`).toBe(false);
  }
  await page.locator('.source-card:has(input[value="repo"])').click();
  for (const el of await page.locator(".btn:visible, .kind span, .behaviour").all()) {
    const box = await el.boundingBox();
    expect(box.height, await el.textContent()).toBeGreaterThanOrEqual(44);
  }
});

test("needs a licence and the promise that the developer may publish the app", async ({ page }) => {
  await fill(page);
  await page.locator(".behaviour", { hasText: "Shared with everyone" }).click();
  await expect(page.locator("#problems li")).toHaveCount(0);
  await page.uncheck('input[name="rights_confirmed"]');
  await expect(page.locator("#problems")).toContainText('"Permission to publish"');
  await page.check('input[name="rights_confirmed"]');
  await page.fill('input[name="license"]', "my own licence");
  await expect(page.locator("#problems")).toContainText("SPDX");
  await page.fill('input[name="license"]', "GPL-3.0-or-later");
  await expect(page.locator("#problems li")).toHaveCount(0);
  const file = JSON.parse((await page.locator("#preview").textContent()).replace(/^[^\n]*\n\n/, ""));
  expect(file).toMatchObject({ license: "GPL-3.0-or-later", rights_confirmed: true });
});

test("says that a submission stays public, before the form and at the button", async ({ page }) => {
  await expect(page.locator("#permanent")).toContainText("public and stays public");
  await expect(page.locator("#permanent a")).toHaveAttribute("href", "../#privacy");
  await expect(page.locator("#permanent-hint")).toBeVisible();
  await expect(page.locator("#accept-row")).toBeHidden();
});

test("an upload needs the confirmation that it stays public", async ({ page }) => {
  await page.route((u) => u.pathname === "/submit/", async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace('name="xdcstore-service" content=""', 'name="xdcstore-service" content="https://api.store.example"') });
  });
  await page.reload();
  await fill(page);
  await page.check('input[name="source"][value="upload"]');
  await page.setInputFiles('input[name="xdc_file"]', "tests/fixtures/shared-list.xdc");
  await expect(page.locator("#permanent-hint")).toBeHidden();
  await expect(page.locator("#upload")).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#problems")).toContainText("stays public");
  await page.getByLabel("stay in its history").check();
  await expect(page.locator("#problems li")).toHaveCount(0);
  await expect(page.locator("#upload")).toHaveAttribute("aria-disabled", "false");
});

test.describe("other Forgejo servers", () => {
  // the page as the deploy writes it for a store with two servers in its list
  const open = async (page, servers) => {
    await page.route("**/submit/", async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: (await res.text()).replace('name="xdcstore-forgejo-servers" content="codeberg.org"', `name="xdcstore-forgejo-servers" content="${servers}"`) });
    });
    await page.goto("/submit/");
  };
  const repo = (page) => page.locator('input[name="repo"]');
  const paste = async (page, link) => { await repo(page).fill(link); await repo(page).blur(); };

  test("the form follows a pasted link to a server on the store's list", async ({ page }) => {
    await open(page, "codeberg.org forge.example");
    await fill(page);
    await expect(page.locator(".source-card", { hasText: "Forgejo releases" })).toContainText("The same for Codeberg and forge.example. On another Forgejo server?");
    await paste(page, "https://forge.example/ada/app/releases");
    await expect(page.locator('input[name="source"][value="codeberg"]')).toBeChecked();
    await expect(page.locator('select[name="forge"]')).toHaveValue("forge.example");
    await expect(page.locator("#preview")).toContainText('"repo": "ada/app",\n  "forge": "forge.example"');
    await expect(page.locator("#problems li")).toHaveCount(0);
    await page.reload(); // the draft keeps it
    await expect(page.locator('select[name="forge"]')).toHaveValue("forge.example");
    await page.selectOption('select[name="forge"]', "codeberg.org");
    await expect(page.locator("#preview")).toContainText('"forge": "codeberg.org"');
    await paste(page, "https://github.com/ada/app");
    await expect(page.locator('input[name="source"][value="repo"]')).toBeChecked();
    await expect(page.locator("#preview")).not.toContainText('"forge"');
  });

  test("says which servers work and what to do with an app on another one", async ({ page }) => {
    await fill(page);
    await paste(page, "https://git.example/ada/app");
    await expect(page.locator("#problems li")).toHaveText([/^"Codeberg repository" is on git\.example, but this store reads releases only from github\.com, codeberg\.org\./]);
    await expect(page.locator("#open-pr")).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("#forge-row")).toBeHidden(); // nothing to choose from
    await page.reload(); // the draft doesn't turn it into an app on Codeberg
    await expect(repo(page)).toHaveValue("https://git.example/ada/app");
    await expect(page.locator("#problems li")).toHaveCount(1);
    await expect(page.locator("#forge-help")).toContainText("This store reads releases from codeberg.org.");
    expect(new URL(await page.locator("#ask-server").getAttribute("href")).pathname).toBe("/experintellia/miniapps.chat-data/issues/new");
    await page.click("#use-link");
    await expect(page.locator('input[name="xdc_url"]')).toBeFocused();
    await page.keyboard.type("https://git.example/ada/app/releases/download/v1/app.xdc");
    await page.fill('input[name="source_code_url"]', "https://git.example/ada/app");
    await expect(page.locator("#problems li")).toHaveCount(0);
  });
});
