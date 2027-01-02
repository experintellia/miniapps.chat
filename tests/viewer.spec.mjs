// Screenshots in full screen: opening, closing, swiping and zooming. Touches go through the
// browser's own input (CDP), so touch-action and pointer events are part of the test.
import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const SHOTS = ["screenshots/md-docs/1.webp", "screenshots/md-docs/2.webp", "screenshots/md-docs/3.webp"];
const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/apps.json", async (r) => {
    const data = await (await r.fetch()).json();
    for (const a of data.apps) a.screenshots = SHOTS;
    await r.fulfill({ json: data });
  });
});
test.afterEach(() => expect(errors, "no uncaught errors").toEqual([]));

const viewer = (page) => page.locator("#viewer");
const title = (page) => page.locator("#viewer-title");
const shot = (page, i) => page.locator("#detail .shot").nth(i);
const zoom = (page) => page.evaluate(() => shotViewer.now.z);
async function openViewer(page, i = 0, hash = "#app/md-docs") {
  await page.goto(`/${hash}`);
  await shot(page, i).click();
  await expect(viewer(page)).toBeVisible();
  await page.waitForFunction(() => shotViewer.now.imgs.every((img) => img.naturalWidth) && shotViewer.openFor > 400);
}
// each step is a list of fingers; the last one is lifted there
async function touch(page, ...steps) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await send("touchStart", steps[0]);
  for (const s of steps.slice(1)) await send("touchMove", s);
  await send("touchEnd", []);
  await cdp.detach();
}

test("opens the tapped screenshot, Back returns to the app page as it was", async ({ page }) => {
  await openViewer(page, 1, "#app/data-dealer");
  await expect(title(page)).toHaveText("2 of 3");
  await expect(title(page)).toBeFocused();
  await expect(page.locator("#detail")).toHaveJSProperty("inert", true);
  await page.goBack();
  await expect(viewer(page)).toBeHidden();
  await expect(shot(page, 1)).toBeFocused();
  await expect(page.locator("#detail")).toHaveJSProperty("inert", false);
});

test("closing keeps the scroll position and the chosen edition", async ({ page }) => {
  await page.goto("/#app/data-dealer");
  await page.locator(".seg button", { hasText: "HQ" }).click();
  await page.$eval("#detail .sheet-scroll", (e) => { e.scrollTop = 150; });
  await shot(page, 0).focus(); // scrolls the strip into view
  const y = await page.$eval("#detail .sheet-scroll", (e) => e.scrollTop);
  await page.keyboard.press("Enter");
  await page.click("#viewer-close");
  await expect(viewer(page)).toBeHidden();
  await expect(page.locator(".seg button", { hasText: "HQ" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.$eval("#detail .sheet-scroll", (e) => e.scrollTop)).toBe(y);
  await page.goForward();
  await expect(viewer(page)).toBeVisible();
  await page.reload();
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toBeHidden();
  await expect(page.locator("#detail")).toBeVisible();
});

test("swiping goes through the screenshots and stops at the ends", async ({ page }) => {
  await openViewer(page);
  await touch(page, [[300, 400]], [[250, 402]], [[60, 405]]);
  await expect(title(page)).toHaveText("2 of 3");
  await touch(page, [[300, 400]], [[250, 402]], [[60, 405]]);
  await touch(page, [[300, 400]], [[250, 402]], [[60, 405]]);
  await expect(title(page)).toHaveText("3 of 3");
  await touch(page, [[60, 400]], [[100, 402]], [[300, 405]]);
  await expect(title(page)).toHaveText("2 of 3");
  await page.click("#viewer-close");
  await expect(shot(page, 1)).toBeFocused();
  // the strip on the page has moved along
  expect(await shot(page, 1).evaluate((e) => e.getBoundingClientRect().left)).toBeLessThan(200);
});

test("pinching zooms, a finger moves the picture, and it can't leave the screen", async ({ page }) => {
  await openViewer(page);
  await touch(page, [[180, 400], [210, 400]], [[150, 400], [240, 400]], [[120, 400], [270, 400]]);
  expect(await zoom(page)).toBeCloseTo(5, 0);
  expect(await page.evaluate(() => visualViewport.scale)).toBe(1); // the picture, not the page
  await touch(page, [[100, 300]], [[150, 350]], [[380, 640]]);
  await expect(title(page)).toHaveText("1 of 3"); // moved, not swiped
  for (let i = 0; i < 6; i++) await touch(page, [[20, 200]], [[100, 300]], [[380, 640]]);
  const r = await page.evaluate(() => { const b = shotViewer.shotBox(); return { x: shotViewer.now.x, max: (b.w * shotViewer.now.z - b.W) / 2 }; });
  expect(r.x).toBeCloseTo(r.max, 0);
  // pinched smaller than the screen, it springs back
  await touch(page, [[100, 400], [300, 400]], [[180, 400], [220, 400]], [[195, 400], [205, 400]]);
  expect(await zoom(page)).toBe(1);
});

test("a double tap zooms in at that point and out again", async ({ page }) => {
  await openViewer(page);
  const doubleTap = async (x, y) => { await touch(page, [[x, y]]); await touch(page, [[x, y]]); };
  await doubleTap(100, 300);
  expect(await zoom(page)).toBeGreaterThan(2);
  expect(await page.evaluate(() => shotViewer.now.x)).toBeGreaterThan(50); // the left part is shown
  await page.waitForTimeout(350);
  await doubleTap(100, 300);
  expect(await zoom(page)).toBe(1);
});

test("dragging down closes, a short drag doesn't", async ({ page }) => {
  await openViewer(page);
  await touch(page, [[200, 300]], [[200, 315]], [[200, 330]]);
  await expect(viewer(page)).toBeVisible();
  await touch(page, [[200, 300]], [[202, 350]], [[205, 520]]);
  await expect(viewer(page)).toBeHidden();
  await expect(page.locator("#detail")).toBeVisible();
});

test("a single screenshot has no arrows or counter", async ({ page }) => {
  await page.route("**/apps.json", async (r) => {
    const data = await (await r.fetch()).json();
    for (const a of data.apps) a.screenshots = SHOTS.slice(0, 1);
    await r.fulfill({ json: data });
  });
  await openViewer(page);
  await expect(page.locator("#viewer-next")).toBeHidden();
  await expect(title(page)).toHaveCSS("opacity", "0");
});

test.describe("with mouse and keyboard", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("click zooms, a click beside the picture closes", async ({ page }) => {
    await openViewer(page);
    await page.mouse.click(640, 400);
    expect(await zoom(page)).toBeGreaterThan(2);
    await page.waitForTimeout(350);
    await page.mouse.click(640, 400);
    expect(await zoom(page)).toBe(1);
    await page.waitForTimeout(350);
    await page.mouse.dblclick(640, 400); // counts as one
    expect(await zoom(page)).toBeGreaterThan(2);
    await page.keyboard.press("0");
    await page.waitForTimeout(350);
    await page.mouse.click(200, 400);
    await expect(viewer(page)).toBeHidden();
  });

  test("a double click on a thumbnail only opens it", async ({ page }) => {
    await page.goto("/#app/md-docs");
    await shot(page, 0).dblclick();
    await page.waitForTimeout(300);
    await expect(viewer(page)).toBeVisible();
    expect(await zoom(page)).toBe(1);
  });

  test("arrows, arrow keys and zoom keys", async ({ page }) => {
    await openViewer(page);
    await expect(page.locator("#viewer-prev")).toHaveAttribute("aria-disabled", "true");
    await page.click("#viewer-next");
    await expect(title(page)).toHaveText("2 of 3");
    await expect(page.locator("#status")).toHaveText("Screenshot 2 of 3");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(title(page)).toHaveText("3 of 3");
    await page.keyboard.press("ArrowLeft");
    await expect(title(page)).toHaveText("2 of 3");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowDown"); // zoomed in: moves the picture
    expect(await page.evaluate(() => shotViewer.now.y)).toBeLessThan(0);
    await page.getByRole("button", { name: "Zoom out" }).click();
    expect(await zoom(page)).toBe(1);
  });
});

test.describe(() => {
  test.use({ bypassCSP: true }); // the page's policy would block the injected axe script
  test("axe finds nothing in the viewer", async ({ page }) => {
    await openViewer(page, 1);
    await page.addScriptTag({ path: AXE });
    const found = await page.evaluate(() => axe.run("#viewer", { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }));
    expect(found.violations.map((v) => v.id)).toEqual([]);
  });
});
