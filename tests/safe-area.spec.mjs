// The space for the status bar. Delta Chat and ArcaneChat on Android report it although they already leave it free.
import { test, expect } from "@playwright/test";

const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/144.0 Mobile Safari/537.36";

/** Where the title, the dock and the bar of an app's page are when the phone reports these insets. */
async function places(browser, userAgent, insets) {
  const context = await browser.newContext({ viewport: { width: 411, height: 651 }, ...(userAgent && { userAgent }) });
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets });
  await page.goto("./");
  await expect(page.locator(".tile").first()).toBeVisible();
  const at = await page.evaluate(() => ({
    title: document.querySelector(".top h1").getBoundingClientRect().top,
    dock: innerHeight - document.querySelector(".tabbar").getBoundingClientRect().bottom,
  }));
  await page.locator(".tile .open-app").first().click();
  await expect(page.locator(".sheet-bar:visible").first()).toBeVisible();
  at.bar = await page.locator(".sheet-bar:visible").first().evaluate((e) => parseFloat(getComputedStyle(e).paddingTop));
  await context.close();
  return at;
}

const NONE = { top: 0, bottom: 0 }, BARS = { top: 80, bottom: 24 };

test("Delta Chat's picker on Android: no empty space for bars the app already leaves free", async ({ browser }) => {
  expect(await places(browser, ANDROID, BARS)).toEqual(await places(browser, ANDROID, NONE));
});

test("everywhere else the page keeps clear of the status bar", async ({ browser }) => {
  const without = await places(browser, null, NONE), withBars = await places(browser, null, BARS);
  expect(withBars.title - without.title).toBe(80);
  expect(withBars.bar - without.bar).toBe(80);
  expect(withBars.dock - without.dock).toBe(24);
});

test("the small store behind a list's link does the same", async ({ browser }) => {
  const top = async (userAgent) => {
    const context = await browser.newContext({ viewport: { width: 411, height: 651 }, ...(userAgent && { userAgent }) });
    const page = await context.newPage();
    await (await context.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets: BARS });
    await page.goto("./list/");
    const at = await page.locator("h1").evaluate((e) => e.getBoundingClientRect().top);
    await context.close();
    return at;
  };
  expect(await top(null) - await top(ANDROID)).toBe(80);
});
