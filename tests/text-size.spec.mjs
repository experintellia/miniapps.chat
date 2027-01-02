// The installed app on a phone: text follows the phone's text size, and in return the page doesn't zoom.
// What only a phone can show: that iOS changes the size of -apple-system-body with the setting, and that
// iOS doesn't zoom. Chromium has the real thing for Android, set with a command line switch.
import { test, expect, devices, chromium } from "@playwright/test";

const ANDROID = devices["Pixel 7"].userAgent.replace(/Chrome\/\d+/, "Chrome/146");
const installed = (page) => page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
const open = async (page, hash = "") => {
  await page.goto(`/${hash}`);
  await expect(page.locator("#new-row .tile").first()).toBeAttached();
};
const state = (page) => page.evaluate(() => ({ text: getComputedStyle(document.body).fontSize,
  zoom: !document.querySelector("meta[name=viewport]").content.includes("user-scalable=no") }));
// what the phone does when the text size is changed in its settings
const setPhoneText = (page, px) => page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, px);
// two fingers moving apart, as real input
const pinch = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((x, id) => ({ x, y: 500, id })) });
  await send("touchStart", [180, 210]);
  for (let d = 10; d <= 120; d += 10) await send("touchMove", [180 - d, 210 + d]);
  await send("touchEnd", []);
  await cdp.detach();
  await page.waitForTimeout(200);
  return page.evaluate(() => visualViewport.scale);
};

test.use({ userAgent: ANDROID });

test("a browser tab zooms, and its text keeps its size", async ({ page }) => {
  await open(page);
  await setPhoneText(page, 32);
  expect(await state(page)).toEqual({ text: "16px", zoom: true });
  expect(await pinch(page)).toBeGreaterThan(1.5);
});

test("the installed app doesn't zoom, on the page or in an app page", async ({ page }) => {
  await installed(page);
  await open(page);
  expect(await state(page)).toEqual({ text: "16px", zoom: false });
  expect(await pinch(page)).toBe(1);
  await open(page, "#app/md-docs");
  expect(await pinch(page)).toBe(1);
});

test("screenshots still zoom in the installed app", async ({ page }) => {
  await installed(page);
  await page.route("**/apps.json", async (r) => {
    const data = await (await r.fetch()).json();
    for (const a of data.apps) a.screenshots = ["screenshots/md-docs/1.webp"];
    await r.fulfill({ json: data });
  });
  await open(page, "#app/md-docs");
  await page.locator(".shot").first().click();
  await expect(page.locator("#viewer")).toBeVisible();
  await page.waitForTimeout(400); // the viewer fades in
  expect(await pinch(page)).toBe(1); // the picture zooms, not the page
  await expect(page.locator("#viewer")).toHaveClass(/zoomed/);
});

for (const [name, userAgent] of [["Chrome before 146", ANDROID.replace("Chrome/146", "Chrome/145")],
  ["Firefox", "Mozilla/5.0 (Android 16; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0"]]) {
  test.describe(name, () => {
    test.use({ userAgent });
    test("can't follow the text size, so the installed app still zooms", async ({ page }) => {
      await installed(page);
      await open(page);
      expect((await state(page)).zoom).toBe(true);
    });
  });
}

test("Chrome on Android applies the phone's text size", async ({ baseURL }) => {
  const browser = await chromium.launch({ ...test.info().project.use.launchOptions, args: ["--blink-settings=accessibilityFontScaleFactor=2"] });
  const page = await browser.newPage({ ...devices["Pixel 7"], userAgent: ANDROID, baseURL, serviceWorkers: "block" });
  await installed(page);
  await open(page);
  expect(await state(page)).toEqual({ text: "32px", zoom: false });
  await browser.close();
});

test.describe("iPhone", () => {
  test.use({ userAgent: devices["iPhone 14"].userAgent });
  test("the normal text size of iOS, 17px, changes nothing", async ({ page }) => {
    await installed(page);
    await page.addInitScript(() => { // Chromium doesn't know the font
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (...a) => a[1] === "-apple-system-body" || supports(...a);
      Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 });
    });
    await open(page);
    await setPhoneText(page, 17);
    expect(await state(page)).toEqual({ text: "16px", zoom: false });
    await setPhoneText(page, 23);
    expect(await state(page)).toEqual({ text: "22px", zoom: false });
  });
});

test("the layout adapts when the size changes while the store is open", async ({ page }) => {
  await installed(page);
  await open(page);
  const root = page.locator("html");
  await setPhoneText(page, 22);
  await expect(root).toHaveClass(/large-text/);
  await expect(root).not.toHaveClass(/huge-text/);
  await setPhoneText(page, 32);
  await expect(root).toHaveClass(/huge-text/);
  await setPhoneText(page, 14);
  await expect(root).not.toHaveClass(/large-text/);
  expect((await state(page)).text).toBe("15px"); // at most 1px smaller
});

for (const [px, width] of [[22, 390], [32, 390], [52, 390], [22, 320], [52, 320]]) {
  test(`nothing is cut off at the side with ${px}px text, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await installed(page);
    await page.route("**/operator.json", (r) => r.fulfill({ json: { name: "Example Org", address: "Example Street 1", email: "hello@store.example" } }));
    for (const hash of ["", "#categories", "#category/game", "#profile", "#signin", "#app/md-docs", "#app/data-dealer", "#app/test-game-8", "#polished", "#developer/carol", "#all", "#setup", "#webxdc", "#about", "#terms", "#privacy", "#report"]) {
      await page.goto("about:blank");
      await open(page, hash);
      await setPhoneText(page, px);
      await expect(page.locator("html")).toHaveClass(/large-text/);
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
      const cut = await page.evaluate(() => {
        const sheet = [...document.querySelectorAll(".sheet:not([hidden])")].pop() || document.body;
        return [...sheet.querySelectorAll("*")].filter((e) => e.checkVisibility() && !e.closest("svg, .visually-hidden, .hero-bg, .hero-card:not(:first-child), .row-track, .shots")
          && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())
          && (e.getBoundingClientRect().right > innerWidth + 1 || (e.clientWidth && getComputedStyle(e).overflowX !== "visible" && e.scrollWidth > e.clientWidth + 2)))
          .map((e) => e.textContent.trim().slice(0, 40));
      });
      expect.soft(cut, hash).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), hash).toBe(width);
    }
  });
}
