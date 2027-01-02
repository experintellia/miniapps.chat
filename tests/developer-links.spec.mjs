// A developer's website and donation link, from the developer pages over a reviewer to the store. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { axe } from "./axe.mjs";
import { BIN, signInMastodon, startStore } from "./service.mjs";
import { startWorld } from "./developer-world.mjs";

const PORT = 8311, STORE = 8316;
const H = { "x-xdcstore": "1" };
const ADA = { username: "ada", display_name: "Ada" }, EVE = { username: "eve", display_name: "Eve" }, RITA = { username: "rita", display_name: "Rita Reviewer" };
const PAGE = "github.com/example";
let w, store;

test.describe("links on a developer's page", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ baseURL: `http://127.0.0.1:${PORT}`, actionTimeout: 5000, bypassCSP: true }); // for axe
  test.beforeAll(async () => {
    w = await startWorld({ port: PORT, side: 8312, mockPorts: { mastodon: 8313, misskey: 8314, loginbot: 8315 }, env: { XDCSTORE_EXPORT_SECS: "1", XDCSTORE_SUBMIT: "" } });
    store = await startStore({ port: STORE, service: w.base });
  });
  test.afterAll(async () => { store?.stop(); await w?.stop(); });
  const fits = (page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scrolling").toBe(true);
  const published = async () => (await (await fetch(`${w.base}/public/developers.json`)).json()).developers;
  const put = (page, website, donate, account = PAGE) => page.request.put("/api/dev/links", { headers: H, data: { account, website, donate } });
  const decide = (page, over) => page.request.post("/api/claims/links", { headers: H, data: over });
  /** Proves plant-diary's account, or only its repository. */
  async function claim(page, who, way) {
    await signInMastodon(page, w, who, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    const { code, file_text } = await (await page.request.get("/api/dev/claim")).json();
    w.hosts.bio[PAGE] = code;
    w.hosts.files[`${PAGE}/plant-diary`] = file_text;
    expect((await page.request.post("/api/dev/claim", { headers: H, data: { app: "plant-diary", way } })).status()).toBe(200);
  }

  test("only for people who proved the whole account", async ({ page, request }) => {
    expect((await request.get("/api/dev/links")).status()).toBe(401);
    await signInMastodon(page, w, EVE, "/developer/links");
    await expect(page.locator("main")).toContainText("You need an app in the store first");
    expect((await put(page, "https://eve.example", "")).status()).toBe(403);
    expect((await decide(page, { user_id: 1, account: PAGE, website: "", donate: "", action: "accept" })).status()).toBe(403);
    await claim(page, EVE, "repository");
    expect((await put(page, "https://eve.example", "")).status(), "a file in one repository").toBe(403);
    await page.goto("/developer");
    await page.click("text=Website and donation link");
    await expect(page.locator("main")).toContainText("doesn't know yet that the whole account “example” is yours");
    await fits(page);
    await page.click("text=Show that it's yours");
    await page.click("text=Check now"); // with the code that is in the description already
    await expect(page.locator("h1")).toContainText("yours");
    expect((await put(page, "https://eve.example", "", "codeberg.org/example")).status(), "the same name elsewhere").toBe(403);
    expect((await put(page, "", "")).status()).toBe(200);
  });

  test("new links wait for a reviewer, and only then the store shows them", async ({ page }) => {
    await claim(page, ADA, "profile");
    await page.goto("/developer/links");
    await page.getByLabel("Website").fill("http://ada.example");
    await page.click("text=Save");
    await expect(page.locator(".err")).toHaveText("The website has to start with https://.");
    await page.getByLabel("Website").fill("ada.example");
    await page.getByLabel("Donation link").fill("https://pay.example/ada");
    await page.click("text=Save");
    await expect(page.locator(".badge")).toHaveText("Waiting for a reviewer");
    await expect(page.locator(".say")).toContainText("stays as it is");
    expect(await axe(page)).toEqual([]);
    await fits(page);
    await page.goto("/developer");
    await expect(page.locator(".arow", { hasText: "Website and donation" })).toContainText("Waiting for a reviewer");
    expect(JSON.stringify(await published())).not.toContain("ada");

    await signInMastodon(page, w, RITA, "/claims");
    expect((await (await page.request.get("/api/me")).json()).queue.links).toBe(1);
    const card = page.locator(".mcard.links");
    await expect(card).toContainText(PAGE);
    await expect(card.locator("a")).toHaveText(["https://ada.example/", "https://pay.example/ada"]);
    expect(await axe(page)).toEqual([]);
    await page.setViewportSize({ width: 320, height: 700 });
    await fits(page);
    const { waiting: [l] } = (await (await page.request.get("/api/claims")).json()).links;
    expect((await decide(page, { ...l, website: "https://other.example/", action: "accept" })).status(), "not what was looked at").toBe(409);
    await card.getByRole("button", { name: "Accept" }).click();
    await expect(card).toHaveCount(0);
    await expect(page.locator(".person", { hasText: "pay.example" })).toBeVisible();
    await expect.poll(published).toEqual({ [PAGE]: { website: "https://ada.example/", donate: "https://pay.example/ada" } });
  });

  test("the store shows them for the right account", async ({ page }) => {
    const apps = (await (await fetch(`${w.store}/apps.json`)).json()).apps.map((a) => ({ ...a, tags: [], detected_tags: [], screenshots: [], author: a.source_code_url.split("/")[3] }));
    apps.find((a) => a.id === "tile-tangle").source_code_url = "https://codeberg.org/example/tile-tangle"; // somebody else
    await page.route(`${store.base}/apps.json`, (r) => r.fulfill({ json: { apps, developers: { example: { donate: "https://old.example/give" }, "example-org": { donate: "https://old.example/org" } } } }));
    await page.goto(`${store.base}/#developer/example`);
    const rows = page.locator("#author-body .a-actions");
    await expect(rows).toHaveCount(2);
    const ours = rows.filter({ hasText: "github.com" }), theirs = rows.filter({ hasText: "codeberg.org" });
    await expect(ours.locator("a")).toHaveText(["Donate", "Website", "github.com"]);
    await expect(ours.locator("a").nth(0)).toHaveAttribute("href", "https://pay.example/ada");
    await expect(ours.locator("a").nth(1)).toHaveAttribute("href", "https://ada.example/");
    await expect(theirs.locator("a")).toHaveText(["codeberg.org"]);
    expect(await axe(page)).toEqual([]);
    await page.goto(`${store.base}/#app/plant-diary`);
    await expect(page.locator("#detail .support .donate-btn")).toHaveAttribute("href", "https://pay.example/ada");
    await expect(page.locator("#detail .support")).toContainText("Support example");
    // what the store's operator set goes on working
    await page.goto(`${store.base}/#developer/example-org`);
    await expect(page.locator("#author-body .donate-btn")).toHaveAttribute("href", "https://old.example/org");
    // nothing but https, whatever the file says
    await page.route("**/public/developers.json", (r) => r.fulfill({ json: { developers: { [PAGE]: { website: "javascript:alert(1)", donate: "http://x.example" } } } }));
    await page.goto(`${store.base}/#developer/example`);
    await page.reload();
    await expect(ours).toContainText("github.com");
    await expect(page.locator('#author-body a[href^="javascript"], #author-body a[href^="http:"]')).toHaveCount(0);
  });

  test("one person with apps on GitHub and on Codeberg sets the links of each account", async ({ page }) => {
    const other = "codeberg.org/example-org", links = { website: "https://ada-two.example/", donate: "https://pay.example/ada-two" };
    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    w.hosts.bio[other] = (await (await page.request.get("/api/dev/claim")).json()).code;
    expect((await page.request.post("/api/dev/claim", { headers: H, data: { app: "bell-box", way: "profile" } })).status()).toBe(200);
    await page.goto("/developer/links");
    await expect(page.locator("section.card h2")).toHaveText(["example-org", "example"]);
    const card = page.locator("section.card").filter({ hasText: other });
    await card.getByLabel("Website").fill(links.website);
    await card.getByLabel("Donation link").fill(links.donate);
    await card.getByText("Save").click();
    await expect(page.locator(".badge")).toHaveCount(1);
    await fits(page);
    await signInMastodon(page, w, RITA, "/claims");
    await page.locator(".mcard.links").getByRole("button", { name: "Accept" }).click();
    const first = { website: "https://ada.example/", donate: "https://pay.example/ada" };
    await expect.poll(published).toEqual({ [PAGE]: first, [other]: links });

    // different names: a page for each. The same name: one page with a row for each
    const all = (await (await fetch(`${w.store}/apps.json`)).json()).apps.map((a) => ({ ...a, tags: [], detected_tags: [], screenshots: [], author: a.source_code_url.split("/")[3] }));
    await page.route(`${store.base}/apps.json`, (r) => r.fulfill({ json: { apps: all, developers: {} } }));
    const hrefs = (row) => row.locator("a").evaluateAll((l) => l.map((a) => a.href));
    const rows = page.locator("#author-body .a-actions");
    for (const [name, l, home] of [["example", first, `https://${PAGE}`], ["example-org", links, `https://${other}`]]) {
      await page.goto(`${store.base}/#developer/${name}`);
      await expect(page.locator("#author-body .donate-btn")).toHaveAttribute("href", l.donate);
      await expect(rows).toHaveCount(1);
      expect(await hrefs(rows)).toEqual([l.donate, l.website, home]);
    }
    Object.assign(all.find((a) => a.id === "bell-box"), { source_code_url: "https://codeberg.org/example/bell-box", author: "example" });
    await page.route("**/public/developers.json", (r) => r.fulfill({ json: { developers: { [PAGE]: first, "codeberg.org/example": links } } }));
    await page.goto(`${store.base}/#developer/example`);
    await page.reload();
    await expect(page.locator("#author-body .donate-btn")).toHaveCount(2);
    expect(await hrefs(rows.nth(0))).toEqual([first.donate, first.website, `https://${PAGE}`]);
    expect(await hrefs(rows.nth(1))).toEqual([links.donate, links.website, "https://codeberg.org/example"]);
    for (const [app, l] of [["plant-diary", first], ["bell-box", links]]) {
      await page.goto(`${store.base}/#app/${app}`);
      await expect(page.locator("#detail .support .donate-btn")).toHaveAttribute("href", l.donate);
    }

    await signInMastodon(page, w, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    expect((await put(page, "", "", other)).status()).toBe(200);
    await expect.poll(published).toEqual({ [PAGE]: first });
    expect((await page.request.delete("/api/dev/apps/bell-box", { headers: H })).status()).toBe(204);
  });

  test("a no comes with its reason, a removal counts at once, and the end of the claim ends the links", async ({ page }) => {
    await signInMastodon(page, w, ADA, "/developer/links");
    await page.getByLabel("Website").fill("https://new.example");
    await page.click("text=Save");
    await expect(page.locator(".say")).toContainText("stays as it is");
    await page.click("text=Take back");
    await expect(page.locator(".badge")).toHaveCount(0);
    await expect(page.getByLabel("Website")).toHaveValue("https://ada.example/");
    await put(page, "https://new.example", "https://pay.example/ada");
    await signInMastodon(page, w, RITA, "/claims");
    await page.getByLabel("What is wrong with them?").fill("This page is empty.");
    await page.locator(".mcard.links").getByRole("button", { name: "Decline" }).click();
    await expect(page.locator(".mcard.links")).toHaveCount(0);
    await signInMastodon(page, w, ADA, "/developer/links");
    await expect(page.locator(".say")).toContainText("This page is empty.");
    expect((await published())[PAGE].website, "the old one stays").toBe("https://ada.example/");
    await page.getByLabel("Website").fill("");
    await page.click("text=Save");
    await expect(page.locator(".say")).toHaveCount(0);
    await expect.poll(published).toEqual({ [PAGE]: { website: "", donate: "https://pay.example/ada" } });

    await signInMastodon(page, w, RITA, "/claims");
    const { claims } = await (await page.request.get("/api/claims")).json();
    for (const c of claims.filter((c) => c.name === "Ada")) expect((await page.request.delete(`/api/claims/${c.user_id}/${c.app_id}`, { headers: H })).status()).toBe(204);
    await expect.poll(published).toEqual({});
    await signInMastodon(page, w, ADA, "/developer/links");
    await expect(page.locator("main")).toContainText("You need an app in the store first");
    expect((await put(page, "", "")).status()).toBe(403);
  });

  test("a reviewer takes public links off a page", async ({ page }) => {
    await signInMastodon(page, w, EVE, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    await put(page, "https://eve.example", "");
    await signInMastodon(page, w, RITA, "/claims");
    await page.locator(".mcard.links").getByRole("button", { name: "Accept" }).click();
    await expect.poll(published).toEqual({ [PAGE]: { website: "https://eve.example/", donate: "" } });
    await page.getByLabel(`Remove the links of ${PAGE}`).click();
    await page.click('dialog button[value="yes"]');
    await expect.poll(published).toEqual({});
  });
});
