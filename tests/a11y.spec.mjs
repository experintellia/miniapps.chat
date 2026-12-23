// Accessibility of the store page: axe-core on every screen, and what axe can't see, above all where
// the keyboard focus goes.
import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  return e.getAttribute("aria-label") || (e === document.body ? "nothing" : e.textContent.trim());
});
const open = async (page, hash = "") => {
  await page.goto(`/${hash}`);
  await expect(page.locator("#new-row .tile").first()).toBeAttached();
};
const app = (page, scope, name) => page.locator(`${scope} .open-app`, { hasText: name }).first();

for (const colorScheme of ["light", "dark"]) {
  test.describe(`axe, ${colorScheme}`, () => {
    test.use({ colorScheme });
    for (const hash of ["", "#categories", "#category/game", "#profile", "#app/md-docs", "#app/data-dealer", "#developer/carol", "#all", "#setup", "#webxdc", "#test"]) {
      test(hash || "Discover", async ({ page }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await open(page, hash);
        await page.addScriptTag({ path: AXE });
        const found = await page.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
          rules: { "label-content-name-mismatch": { enabled: true } } }));
        expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any[0]?.data?.contrastRatio || ""}`).join(", ")}`)).toEqual([]);
      });
    }
  });
}

test.describe("Focus", () => {
  test("moves into an app page, stays there, and returns to the app", async ({ page }) => {
    await open(page);
    await app(page, "#new-row", "Test Tool 5").press("Enter");
    await expect.poll(() => focused(page)).toBe("Test Tool 5");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("d-name");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement.closest("#detail"))).toBe(true);
    expect(await page.$eval("#home", (e) => e.inert)).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.activeElement.className)).toBe("open-app");
    expect(await focused(page)).toBe("Test Tool 5");
    expect(await page.$eval("#home", (e) => e.inert)).toBe(false);
  });

  test("returns through several screens, with the Back button too", async ({ page }) => {
    await open(page);
    await app(page, "#new-row", "Test Game 0").press("Enter");
    await page.locator("#detail .author-link").press("Enter");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("a-name");
    await page.locator("#author [data-close]").press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement.classList.contains("author-link"))).toBe(true);
    await page.locator("#detail-back").press("Enter");
    await expect.poll(() => focused(page)).toBe("Test Game 0");
  });

  test("goes to the category's title and back to its card", async ({ page }) => {
    await open(page, "#categories");
    await page.locator(".cat-card").nth(1).press("Enter");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("cat-title");
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll(".cat-card")].indexOf(document.activeElement))).toBe(1);
  });

  test("stays on a tab button, and returns to the search button", async ({ page }) => {
    await open(page);
    await page.locator("[data-tab=profile]").press("Enter");
    expect(await focused(page)).toBe("Profile");
    await page.locator("#search-open").press("Enter");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("search");
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("search-open");
  });

  test("stays on the edition that was chosen", async ({ page }) => {
    await open(page, "#app/data-dealer");
    await page.locator(".seg button", { hasText: "HQ" }).press("Enter");
    expect(await focused(page)).toBe("HQ");
    expect(await page.evaluate(() => document.activeElement.getAttribute("aria-pressed"))).toBe("true");
  });

  test("isn't hidden under the dock", async ({ page }) => {
    await open(page);
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      const hidden = await page.evaluate(() => {
        const e = document.activeElement;
        if (e.closest("#dock")) return false;
        const r = (e.closest(".tile, .hero-card") || e).getBoundingClientRect();
        return r.bottom > document.querySelector("#dock").getBoundingClientRect().top || r.top < 0;
      });
      expect(hidden, `Tab ${i + 1}: ${await focused(page)}`).toBe(false);
    }
  });
});

test("search results, copying and the page title are announced", async ({ page }) => {
  await open(page);
  await page.click("#search-open");
  await page.fill("#search", "idle");
  await expect(page.locator("#status")).toHaveText("1 result");
  await page.goto("/#setup");
  await expect(page).toHaveTitle("Use this store in Delta Chat · xdc store");
  await page.click("#copy-url");
  await expect(page.locator("#status")).toHaveText(/Copied|Selected/);
});

test("enlarged text doesn't overlap on picks and app facts", async ({ page }) => {
  await open(page, "#app/md-docs");
  // what Android's text size setting does: every font grows, the layout stays in px
  const grow = () => page.evaluate(() => {
    const all = [...document.querySelectorAll("body *")].map((e) => [e, parseFloat(getComputedStyle(e).fontSize)]);
    for (const [e, px] of all) e.style.fontSize = `${px * 2}px`;
  });
  await grow();
  const overlaps = (a, b) => page.evaluate(([a, b]) => {
    const [x, y] = [a, b].map((s) => document.querySelector(s).getBoundingClientRect());
    return x.bottom > y.top + 1;
  }, [a, b]);
  expect(await overlaps(".d-stats > div:nth-child(2) small", ".d-stats > div:nth-child(2) b")).toBe(false);
  await page.click("#detail-back");
  expect(await overlaps(".hero-card .hero-title", ".hero-card .hero-foot")).toBe(false);
});

test("the page title uses the store's name from index.html", async ({ page }) => {
  await page.route(/\/(#.*)?$/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/<title>.*?<\/title>/, "<title>Example store</title>") });
  });
  await open(page, "#setup");
  await expect(page).toHaveTitle("Use this store in Delta Chat · Example store");
  await page.keyboard.press("Escape");
  await expect(page).toHaveTitle("Example store");
});
