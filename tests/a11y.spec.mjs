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
    test.use({ colorScheme, bypassCSP: true }); // the page's policy would block the injected axe script
    for (const hash of ["", "#categories", "#category/game", "#profile", "#favourites", "#app/md-docs", "#app/md-docs + review notes", "#app/data-dealer + review notes", "#app/data-dealer", "#app/test-game-8", "#app/test-tool-5", "#signin", "#profile + signed in", "#account + signed in", "#my-ratings + signed in", "#name + signed in", "#polished", "#polished-apps", "#developer/carol", "#license/md-docs", "#all", "#setup", "#webxdc", "#webxdc + Watch2Gether", "#about", "#imprint", "#report", "#report/md-docs", "#terms", "#privacy", "#privacy + counted downloads", "#test"]) {
      test(hash || "Discover", async ({ page }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.addInitScript(() => { navigator.share = async () => {}; }); // shows the share buttons
        // the deploy writes this file; with it the imprint and report links and pages are filled in
        await page.route("**/operator.json", (r) => r.fulfill({ json: { name: "Example Org", address: "Example Street 1\n12345 Example Town",
          email: "hello@store.example", phone: "+49 30 1234567", dmca_email: "copyright@store.example",
          ...(hash.endsWith("counted downloads") ? { downloads_url: "https://api.store.example", service_host: "Example Hosting GmbH (Germany)" } : {}) } }));
        if (hash.endsWith("review notes")) await page.addInitScript(() => localStorage.setItem("review-notes", "on"));
        if (hash.endsWith("signed in")) {
          await page.addInitScript(() => localStorage.setItem("xs_token", "t"));
          await page.route(/\/(#.*)?$/, async (r) => r.fulfill({ contentType: "text/html", body: (await (await r.fetch()).text())
            .replace('<meta name="xdcstore-service" content="">', `<meta name="xdcstore-service" content="${new URL(r.request().url()).origin}">`)
            .replace('<meta name="xdcstore-beta" content="on">', "") }));
          const mine = hash.startsWith("#my-ratings");
          await page.route("**/api/**", (r) => { const u = r.request().url(); return r.fulfill({ json: u.endsWith("/api/me")
            ? { name: "Ann Example", handle: "@ann@social.example", instance: "social.example", role: "reviewer", show_handle: true }
            : mine && u.endsWith("/api/ratings/mine") ? { "md-docs": 4, "data-dealer": 3, "test-game-8": 5 }
            : mine && u.endsWith("/api/reviews/mine") ? { reviews: [{ id: 1, app_id: "md-docs", body: "Good for lists.", stars: 4, status: "pending",
              updated_at: 1, published: true, public_body: "Nice.", written_as: "Ann Example", public_name: "Ann" }] } : { reviews: [] } }); });
        }
        await open(page, hash.split(" + ")[0]);
        if (hash.endsWith("signed in")) await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
        if (hash.endsWith("review notes")) await expect(page.locator("#d-review")).toBeVisible();
        if (hash.endsWith("Watch2Gether")) await page.click("#open-w2g");
        await expect(page.locator("#footer-imprint")).not.toHaveAttribute("hidden");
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

  test("stays where it is when the ratings arrive", async ({ page }) => {
    await open(page);
    await app(page, "#new-row", "Test Tool 6").focus();
    await page.evaluate(() => refreshRatings());
    expect(await focused(page)).toBe("Test Tool 6");
    await page.goto("/#categories");
    await page.locator(".cat-card").nth(1).focus();
    await page.evaluate(() => refreshRatings());
    expect(await page.evaluate(() => [...document.querySelectorAll(".cat-card")].indexOf(document.activeElement))).toBe(1);
  });

  test("doesn't pull the page back to it when the ratings arrive", async ({ page }) => {
    await open(page);
    await app(page, "#new-row", "Test Tool 6").focus();
    await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
    const y = await page.evaluate(() => scrollY);
    expect(y).toBeGreaterThan(300);
    await page.evaluate(() => refreshRatings());
    expect(await page.evaluate(() => scrollY)).toBe(y);
    expect(await focused(page)).toBe("Test Tool 6");
  });

  test("stays where it is when favourites arrive", async ({ page }) => {
    await open(page, "#profile");
    await page.evaluate(() => setFavs(["test-game-0", "test-game-1", "test-game-2"]));
    await app(page, "#fav-list", "Test Game 1").focus();
    await page.evaluate(() => setFavs(["test-game-0", "test-game-1", "test-game-2", "md-docs"]));
    expect(await focused(page)).toBe("Test Game 1");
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

test("an error about a text field belongs to the field, until the next try", async ({ page }) => {
  await open(page);
  const nick = page.locator("#p-nick");
  await page.evaluate(() => showError($("#p-nick"), "Not saved: too long"));
  await expect(nick).toHaveAttribute("aria-invalid", "true");
  await expect(nick).toHaveAccessibleDescription(/^Not saved: too long/);
  await page.evaluate(() => showError($("#p-nick"), ""));
  await expect(nick).toHaveAttribute("aria-invalid", "false");
  await expect(nick).toHaveAttribute("aria-describedby", "p-nick-hint");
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

for (const [link, sheet] of [["#open-about", "about"], ["#footer-imprint a", "imprint"], ["#footer-report button", "problem"], ["#open-privacy", "privacy"]]) {
  test(`the footer's ${sheet} page takes the focus and gives it back`, async ({ page }) => {
    await page.route("**/operator.json", (r) => r.fulfill({ json: { name: "Example Org", dmca_email: "copyright@store.example" } }));
    await open(page);
    await page.locator(link).press("Enter");
    await expect(page.locator(`#${sheet}-title`)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(link)).toBeFocused();
  });
}
