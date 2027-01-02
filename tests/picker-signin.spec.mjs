// Signing in inside Delta Chat's app picker, where the store can't be returned to: with a typed code
// (server/src/login/handoff.rs). The picker is a context with the web view's user agent in which addresses of
// other sites never load, and the browser is a second context. Needs XDCSTORE_BIN.
import { test, expect, devices } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";
import fs from "node:fs";
import { axe as check } from "./axe.mjs";

const PORT = 8331, STORE = 4189, MASTODON = 8332;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0 Mobile Safari/537.36";
const phone = { ...devices["iPhone 14"], defaultBrowserType: undefined, serviceWorkers: "block" };
let svc, store, people = 0;

/** The store in Delta Chat: `opened` has the addresses it sent to the browser. */
async function picker(browser, userAgent = IPHONE) {
  const context = await browser.newContext({ ...phone, userAgent }), opened = [];
  await context.route((u) => u.origin !== store.base, (r) => {
    if (!r.request().isNavigationRequest()) return r.continue();
    opened.push(r.request().url());
    return r.abort("aborted");
  });
  const page = await context.newPage();
  await page.goto(`${store.base}/#profile`);
  await page.waitForFunction(() => allApps.length > 0);
  return { context, page, opened };
}
const api = (path, data) => fetch(`${svc.base}/api/signin${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `192.0.2.${++people}` }, body: JSON.stringify(data) });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// put in through the debugger, because these pages keep their real CSP here (the copy button's script has to pass it)
const AXE = fs.readFileSync(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const axe = async (page) => { await page.evaluate(AXE); return check(page); };
const other = (code) => String((Number(code) + 1) % 1e6).padStart(6, "0");

test.describe("signing in inside Delta Chat", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: MASTODON, misskey: 8333, loginbot: 8334 },
      env: { XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_TRUST_PROXY: "1", XDCSTORE_REVIEWERS: `fedi:@ann@127.0.0.1:${MASTODON}` } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("Delta Chat: the code from the chat, after the store was closed meanwhile", async ({ browser }) => {
    await svc.mocks.asDeltaChat({ ask: true, confirmed: true, username: "Simon" });
    svc.mocks.state.joined = false;
    const { context, page, opened } = await picker(browser);
    await page.evaluate(() => { location.hash = "#app/md-docs"; });
    await page.click('#ratings [aria-label="4 stars"]');
    await page.click("#si-dc");
    await expect(page.locator("#si-code")).toBeVisible();
    await expect.poll(() => opened).toEqual(["https://i.delta.chat/"]); // Playwright leaves out what is after #
    await expect(page.locator("#si-code-open")).toHaveAttribute("href", "https://i.delta.chat/#0123&g=sign-in");
    expect(await axe(page)).toEqual([]);
    expect(await fits(page)).toBe(true);
    // nobody joined yet: the same answer as for a wrong code
    await page.fill("#si-digits", svc.mocks.state.botCode);
    await page.click("#si-code-send");
    await expect(page.locator("#signin-error")).toContainText("not the right code");
    svc.mocks.state.joined = true;
    await page.close();
    await svc.restart(); // an update of the service meanwhile
    const again = await context.newPage();
    await again.goto(store.base);
    await expect(again.locator("#si-code")).toBeVisible();
    // pasting the bot's whole message finds the code
    await again.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text", " 246 810 is your code to sign in to store.example.\n\nType it only on login.example");
      document.querySelector("#si-digits").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(again.locator("#si-digits")).toHaveValue("246810");
    // the bot is away for a moment: that doesn't end the sign-in
    svc.mocks.state.botAway = true;
    await again.click("#si-code-send");
    await expect(again.locator("#signin-error")).toContainText("Please try again");
    await expect(again.locator("#si-digits")).toHaveValue("246810");
    svc.mocks.state.botAway = false;
    await again.click("#si-code-send");
    // signed in, back on the app, and the rating that was started is there
    await expect(again.locator('#ratings .r-stars [aria-label="4 stars"]')).toHaveAttribute("aria-pressed", "true");
    expect(await again.evaluate(() => [me.name, localStorage.getItem("xs_signin")])).toEqual(["Simon", null]);
    await context.close();
  });

  test("Fediverse: the code from the browser, copied, with a favourite that syncs", async ({ browser }) => {
    await svc.mocks.asMastodon({ username: "ann", display_name: "Ann" });
    const { context, page, opened } = await picker(browser);
    await page.evaluate(() => { setFavs(["md-docs"]); openSignIn(); });
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await expect.poll(() => opened.length).toBe(1);
    const web = await browser.newContext({ ...phone, permissions: ["clipboard-read", "clipboard-write"] }), tab = await web.newPage();
    await tab.goto(opened[0]);
    // no code before the person asked for it, so opening a link isn't enough
    await expect(tab.locator("h1")).toHaveText("Sign in inside Delta Chat?");
    await expect(tab.locator("#code")).toHaveCount(0);
    expect(await axe(tab)).toEqual([]);
    await svc.restart();
    await tab.click("text=Show my code");
    await expect(tab.locator("#code")).toHaveText(/^\d{3} \d{3}$/);
    expect(await axe(tab)).toEqual([]);
    const code = (await tab.textContent("#code")).replace(" ", "");
    await tab.reload();
    await expect(tab.locator("#code")).toHaveText(`${code.slice(0, 3)} ${code.slice(3)}`);
    expect(tab.url()).toBe(`${svc.base}/auth/code`);
    await svc.restart();
    await tab.click("#copy");
    await expect(tab.locator("#copy")).toHaveText("Copied");
    expect(await tab.evaluate(() => navigator.clipboard.readText())).toBe(code);
    // the browser itself isn't signed in, and the link is used up
    expect((await web.cookies()).map((c) => c.name)).not.toContain("xs_session");
    const late = await browser.newContext(), stranger = await late.newPage();
    await stranger.goto(opened[0]);
    await expect(stranger.locator("h1")).toHaveText("That didn't work");

    await page.fill("#si-digits", ` ${code.slice(0, 3)} ${code.slice(3)} `);
    await page.click("#si-code-send");
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    await expect(page.locator("#fav-where")).toContainText("Synced");
    const token = await page.evaluate(() => localStorage.getItem("xs_token"));
    const get = (path) => fetch(svc.base + path, { headers: { authorization: `Bearer ${token}` } });
    expect((await (await get("/api/favourites")).json()).apps).toEqual(["md-docs"]);
    expect((await get("/api/submissions")).status).toBe(401); // a reviewer, but never the team pages
    await tab.reload();
    await expect(tab.locator("h1")).toHaveText("No code here");
    await Promise.all([context, web, late].map((c) => c.close()));
  });

  test("a code only counts with its own secret, five times, and can be cancelled", async ({ browser }) => {
    const start = async () => (await api("", { kind: "fediverse", instance: svc.mocks.mastodon })).json();
    const web = await browser.newContext(), tab = await web.newPage();
    const codeFor = async (url) => { await tab.goto(url); await tab.click("text=Show my code"); return (await tab.textContent("#code")).replace(" ", ""); };
    const mine = await start(), theirs = await start();
    expect(mine.url).not.toContain(mine.secret);
    const code = await codeFor(mine.url);
    // whether somebody used the link or not, the answer is the same
    const a = await api("/finish", { secret: theirs.secret, code }), b = await api("/finish", { secret: mine.secret, code: other(code) });
    expect([a.status, b.status]).toEqual([403, 403]);
    expect(await a.json()).toEqual(await b.json());
    // all at once: only four more are looked at
    const many = await Promise.all(Array.from({ length: 12 }, () => api("/finish", { secret: mine.secret, code: other(code) })));
    expect(many.map((r) => r.status).sort()).toEqual([...Array(4).fill(403), ...Array(8).fill(410)]);
    expect((await api("/finish", { secret: mine.secret, code })).status).toBe(410);
    const next = await start(), gone = await codeFor(next.url);
    await tab.click("text=I didn't start this");
    await expect(tab.locator("h1")).toHaveText("No code here");
    expect((await api("/finish", { secret: next.secret, code: gone })).status).toBe(410);
    await web.close();
  });

  test("Android says that it doesn't work there", async ({ browser }) => {
    const { context, page } = await picker(browser, ANDROID);
    await page.click("#p-signin-dc");
    await expect(page.locator("#si-android")).toBeVisible();
    await expect(page.locator("#si-start")).toBeHidden();
    expect(await axe(page)).toEqual([]);
    await context.close();
  });
});
