// A developer's website and donation link, from the developer pages over a reviewer to the store. Needs XDCSTORE_BIN.
import { test, expect } from "@playwright/test";
import { axe } from "./axe.mjs";
import { BIN, signInMastodon, startStore } from "./service.mjs";
import { startWorld } from "./developer-world.mjs";

const PORT = 8321, STORE = 8326;
const H = { "x-xdcstore": "1" };
const ADA = { username: "ada", display_name: "Ada" }, EVE = { username: "eve", display_name: "Eve" }, RITA = { username: "rita", display_name: "Rita Reviewer" };
const PAGE = "github.com/example";
let w, store;

test.describe("links on a developer's page", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ baseURL: `http://127.0.0.1:${PORT}`, actionTimeout: 5000, bypassCSP: true }); // for axe
  test.beforeAll(async () => {
    w = await startWorld({ port: PORT, side: 8322, mockPorts: { mastodon: 8323, misskey: 8324, loginbot: 8325 }, env: { XDCSTORE_EXPORT_SECS: "1", XDCSTORE_SUBMIT: "" } });
    store = await startStore({ port: STORE, service: w.base });
  });
  test.afterAll(async () => { store?.stop(); await w?.stop(); });
  const fits = (page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scrolling").toBe(true);
  /** Everybody signs in once, because the service allows only so many sign-ins. */
  const sessions = {};
  async function signIn(page, who, next) {
    const known = sessions[who.username];
    if (!known) {
      await page.context().clearCookies(); // a new sign-in in the same browser would end the one before
      await signInMastodon(page, w, who, next);
      await expect(page).toHaveURL(w.base + next);
      sessions[who.username] = await page.context().cookies();
      return;
    }
    await page.context().clearCookies();
    await page.context().addCookies(known);
    await page.goto(w.base + next);
  }
  const published = async () => (await (await fetch(`${w.base}/public/developers.json`)).json()).developers;
  const put = (page, website, donate, account = PAGE) => page.request.put("/api/dev/links", { headers: H, data: { account, website, donate } });
  const decide = (page, over) => page.request.post("/api/claims/links", { headers: H, data: over });
  /** Proves plant-diary's account, or only its repository. */
  async function claim(page, who, way) {
    await signIn(page, who, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    const { code, file_text } = await (await page.request.get("/api/dev/claim")).json();
    w.hosts.bio[PAGE] = code;
    w.hosts.files[`${PAGE}/plant-diary`] = file_text;
    expect((await page.request.post("/api/dev/claim", { headers: H, data: { app: "plant-diary", way } })).status()).toBe(200);
  }

  test("only for people who proved the whole account", async ({ page, request }) => {
    expect((await request.get("/api/dev/links")).status()).toBe(401);
    await signIn(page, EVE, "/developer/links");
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
    await expect(page.locator(".say")).toContainText("visitors don't see them");
    expect(await axe(page)).toEqual([]);
    await fits(page);
    await page.goto("/developer");
    await expect(page.locator(".arow", { hasText: "Website and donation" })).toContainText("Waiting for a reviewer");
    expect(JSON.stringify(await published())).not.toContain("ada");

    await signIn(page, RITA, "/claims");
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
    await expect(page.locator("#author-body .a-part h2")).toHaveText([PAGE, "codeberg.org/example"]);
    await expect(page.locator("#author-body .a-part").nth(1).locator(".chart > li")).toContainText(["Tile Tangle"]);
    const ours = page.locator("#author-body .a-part").filter({ hasText: PAGE }).locator(".a-part-head"), theirs = page.locator("#author-body .a-part").filter({ hasText: "codeberg.org" }).locator(".a-part-head");
    await expect(ours.locator("a")).toHaveText([PAGE, "Donate", "Website"]);
    await expect(ours.locator("a").nth(1)).toHaveAttribute("href", "https://pay.example/ada");
    await expect(ours.locator("a").nth(2)).toHaveAttribute("href", "https://ada.example/");
    // the operator's link is for the name, so it goes to neither
    await expect(page.locator('#author-body a[href^="https://old.example"]')).toHaveCount(0);
    await expect(theirs.locator("a")).toHaveText(["codeberg.org/example"]);
    expect(await axe(page)).toEqual([]);
    await page.goto(`${store.base}/#app/plant-diary`);
    await expect(page.locator("#detail .support .donate-btn")).toHaveAttribute("href", "https://pay.example/ada");
    await expect(page.locator("#detail .support")).toContainText("Support example");
    await page.goto(`${store.base}/#app/tile-tangle`);
    await expect(page.locator("#detail h1, #detail h2").first()).toContainText("Tile Tangle");
    await expect(page.locator("#detail .donate-btn")).toHaveCount(0);
    // what the store's operator set goes on working
    await page.goto(`${store.base}/#developer/example-org`);
    await expect(page.locator("#author-body .donate-btn")).toHaveAttribute("href", "https://old.example/org");
    // nothing but https, whatever the file says
    await page.route("**/public/developers.json", (r) => r.fulfill({ json: { developers: { [PAGE]: { website: "javascript:alert(1)", donate: "http://x.example" } } } }));
    await page.goto(`${store.base}/#developer/example`);
    await page.reload();
    await expect(page.locator("#author-body .a-actions")).toContainText("github.com");
    await expect(page.locator('#author-body a[href^="javascript"], #author-body a[href^="http:"]')).toHaveCount(0);
  });

  test("one person with apps on GitHub and on Codeberg enters the links once, or different ones", async ({ page }) => {
    const other = "codeberg.org/example-org", first = { website: "https://ada.example/", donate: "https://pay.example/ada" }, second = { website: "https://ada-two.example/", donate: "https://pay.example/ada-two" };
    await signIn(page, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    w.hosts.bio[other] = (await (await page.request.get("/api/dev/claim")).json()).code;
    expect((await page.request.post("/api/dev/claim", { headers: H, data: { app: "bell-box", way: "profile" } })).status()).toBe(200);
    const accept = async (count) => {
      await signIn(page, RITA, "/claims");
      const cards = page.locator(".mcard.links");
      await expect(cards).toHaveCount(1);
      await expect(cards.locator("h3")).toHaveText(count === 2 ? `${other}, ${PAGE}` : other);
      if (count === 2) { // one that fails can be tried again
        let calls = 0;
        await page.route("**/api/claims/links", (r) => (++calls === 2 ? r.abort() : r.continue()));
        await cards.getByRole("button", { name: "Accept" }).click();
        await expect(cards.locator(".warn")).not.toBeEmpty();
      }
      await cards.getByRole("button", { name: "Accept" }).click();
      await expect(cards).toHaveCount(0);
      await signIn(page, ADA, "/developer/links");
    };
    const cards = page.locator("section.card");

    // the account that came later gets the links that are there
    await page.goto("/developer/links");
    await expect(cards.locator("h2")).toHaveText(["For all your accounts"]);
    await expect(cards).toContainText(`${other} has no links yet`);
    await expect(page.getByLabel("Website")).toHaveValue(first.website);
    expect(await axe(page)).toEqual([]);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".badge")).toHaveText("Waiting for a reviewer");
    await accept(1);
    await expect.poll(published).toEqual({ [PAGE]: first, [other]: first });

    // new ones for both: one thing to look at for the reviewer; taking back leaves both as they were
    await page.getByLabel("Website").fill(second.website);
    await page.getByRole("button", { name: "Save" }).click();
    await page.click("text=Take back");
    await expect(page.locator(".badge")).toHaveCount(0);
    await expect(page.getByLabel("Website")).toHaveValue(first.website);
    await page.getByLabel("Website").fill(second.website);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".badge")).toHaveCount(1);
    await accept(2);
    const both = { ...first, website: second.website };
    await expect.poll(published).toEqual({ [PAGE]: both, [other]: both });

    // different ones
    await page.click("text=Use different links for each account");
    await expect(cards.locator("h2")).toHaveText(["example-org", "example"]);
    await cards.nth(0).getByLabel("Donation link").fill(second.donate);
    await cards.nth(0).getByText("Save").click();
    await expect(page.locator(".badge")).toHaveCount(1);
    await accept(1);
    await expect(cards.locator("h2")).toHaveText(["example-org", "example"]);
    await fits(page);
    await expect.poll(published).toEqual({ [PAGE]: both, [other]: second });

    // the store: a page for each name
    const all = (await (await fetch(`${w.store}/apps.json`)).json()).apps.map((a) => ({ ...a, tags: [], detected_tags: [], screenshots: [], author: a.source_code_url.split("/")[3] }));
    await page.route(`${store.base}/apps.json`, (r) => r.fulfill({ json: { apps: all, developers: {} } }));
    const hrefs = (row) => row.locator("a").evaluateAll((l) => l.map((a) => a.href));
    const rows = page.locator("#author-body .a-actions");
    for (const [name, l, home] of [["example", both, `https://${PAGE}`], ["example-org", second, `https://${other}`]]) {
      await page.goto(`${store.base}/#developer/${name}`);
      await expect(page.locator("#author-body .donate-btn")).toHaveAttribute("href", l.donate);
      await expect(rows).toHaveCount(1);
      expect(await hrefs(rows)).toEqual([l.donate, l.website, home]);
    }
    // the same name on both with the same links: one row
    const two = "codeberg.org/example";
    Object.assign(all.find((a) => a.id === "bell-box"), { source_code_url: `https://${two}/bell-box`, author: "example" });
    let developers = { [PAGE]: first, [two]: first };
    await page.route("**/public/developers.json", (r) => r.fulfill({ json: { developers } }));
    await page.goto(`${store.base}/#developer/example`);
    await page.reload();
    await expect(rows.locator("a")).toHaveText(["Donate", "Website", "github.com", "codeberg.org"]);
    await expect(rows).toHaveCount(1);
    await expect(page.locator("#author-body .a-part")).toHaveCount(0);
    // with different links: a part with its own apps for each
    developers = { [PAGE]: first, [two]: second };
    await page.reload();
    await expect(page.locator("#author-body .a-part h2")).toHaveText([PAGE, two]);
    await expect(rows).toHaveCount(2);
    expect(await hrefs(rows.nth(0))).toEqual([first.donate, first.website]);
    expect(await hrefs(rows.nth(1))).toEqual([second.donate, second.website]);
    await expect(page.locator("#author-body .a-part").nth(1)).toContainText("Bell Box");
    await expect(page.locator("#author-body .a-part").nth(0)).not.toContainText("Bell Box");
    expect(await axe(page)).toEqual([]);
    await page.setViewportSize({ width: 320, height: 700 });
    await fits(page);
    for (const [app, l] of [["plant-diary", first], ["bell-box", second]]) {
      await page.goto(`${store.base}/#app/${app}`);
      await expect(page.locator("#detail .support .donate-btn")).toHaveAttribute("href", l.donate);
    }

    await signIn(page, ADA, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    expect((await put(page, "", "", other)).status()).toBe(200);
    expect((await page.request.delete("/api/dev/apps/bell-box", { headers: H })).status()).toBe(204);
    await put(page, first.website, first.donate);
    await signIn(page, RITA, "/claims");
    await page.locator(".mcard.links").getByRole("button", { name: "Accept" }).click();
    await expect.poll(published).toEqual({ [PAGE]: first });
  });

  test("a no comes with its reason, a removal counts at once, and the end of the claim ends the links", async ({ page }) => {
    await signIn(page, ADA, "/developer/links");
    await page.getByLabel("Website").fill("https://new.example");
    await page.click("text=Save");
    await expect(page.locator(".say")).toContainText("visitors don't see them");
    await page.click("text=Take back");
    await expect(page.locator(".badge")).toHaveCount(0);
    await expect(page.getByLabel("Website")).toHaveValue("https://ada.example/");
    await put(page, "https://new.example", "https://pay.example/ada");
    await signIn(page, RITA, "/claims");
    await page.getByLabel("What is wrong with them?").fill("This page is empty.");
    await page.locator(".mcard.links").getByRole("button", { name: "Decline" }).click();
    await expect(page.locator(".mcard.links")).toHaveCount(0);
    await signIn(page, ADA, "/developer/links");
    await expect(page.locator(".say")).toContainText("This page is empty.");
    expect((await published())[PAGE].website, "the old one stays").toBe("https://ada.example/");
    // removing counts at once, also together with a new link that waits
    await put(page, "", "https://new.example");
    await expect.poll(published).toEqual({ [PAGE]: { website: "", donate: "https://pay.example/ada" } });
    await put(page, "", "https://pay.example/ada");
    await page.reload();
    await expect(page.locator(".say")).toHaveCount(0);
    await expect.poll(published).toEqual({ [PAGE]: { website: "", donate: "https://pay.example/ada" } });

    await signIn(page, RITA, "/claims");
    const { claims } = await (await page.request.get("/api/claims")).json();
    for (const c of claims.filter((c) => c.name === "Ada")) expect((await page.request.delete(`/api/claims/${c.user_id}/${c.app_id}`, { headers: H })).status()).toBe(204);
    await expect.poll(published).toEqual({});
    await signIn(page, ADA, "/developer/links");
    await expect(page.locator("main")).toContainText("You need an app in the store first");
    expect((await put(page, "", "")).status()).toBe(403);
  });

  test("a reviewer takes public links off a page", async ({ page }) => {
    await signIn(page, EVE, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    await put(page, "https://eve.example", "");
    await signIn(page, RITA, "/claims");
    await page.locator(".mcard.links").getByRole("button", { name: "Accept" }).click();
    await expect.poll(published).toEqual({ [PAGE]: { website: "https://eve.example/", donate: "" } });
    await page.getByLabel(`Remove the links of ${PAGE}`).click();
    await page.click('dialog button[value="yes"]');
    await expect.poll(published).toEqual({});
  });

  test("a reviewer's yes counts for the account the app is in", async ({ page }) => {
    await signIn(page, { username: "bob", display_name: "Bob" }, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    const other = "codeberg.org/example-org";
    expect((await page.request.post("/api/dev/claim/ask", { headers: H, data: { app: "bell-box", note: "I made it." } })).status()).toBe(204);
    expect((await put(page, "https://bob.example", "", other)).status()).toBe(403);
    await signIn(page, RITA, "/claims");
    const card = page.locator(".mcard", { hasText: "I made it." });
    await expect(card).toContainText(`a donation link for everything from ${other}`);
    await card.getByRole("button", { name: "It's theirs" }).click();
    await expect(page.locator(".person", { hasText: "Bob" })).toContainText(`Decided by a reviewer for ${other}`);
    await signIn(page, { username: "bob", display_name: "Bob" }, "/developer");
    await expect(page.locator("h1")).toHaveText("Your apps");
    expect((await put(page, "https://bob.example", "", other)).status()).toBe(200);
    expect((await put(page, "https://bob.example", "")).status()).toBe(403);
    await signIn(page, RITA, "/claims");
    await expect(page.locator(".mcard.links")).toContainText(`A reviewer confirmed that they own ${other}.`);
    await fits(page);
  });
});
