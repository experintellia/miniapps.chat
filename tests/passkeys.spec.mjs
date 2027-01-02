// One sign-in for the store and the service's pages, and passkeys for the team pages, with Chromium's virtual
// authenticator. Passkeys need a domain name, so the service runs as localhost here, and the store on 127.0.0.1 is
// another site, like a store somebody hosts elsewhere. Needs XDCSTORE_BIN.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { device, fine, managerWindow, signInStore as inStore, status } from "./passkey-help.mjs";
import { BIN, signInMastodon, startService, startStore } from "./service.mjs";

const PORT = 8351, STORE = 4251, SVC = `http://localhost:${PORT}`;
const REY = { username: "rey", display_name: "Rey Viewer" }, ANN = { username: "ann", display_name: "Ann Example" };
let svc, store;

const env = { XDCSTORE_PUBLIC_URL: SVC, XDCSTORE_STAFF_PASSKEYS: "1", XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`,
  XDCSTORE_REVIEWERS: "fedi:@rey@127.0.0.1:8352,fedi:@zoe@127.0.0.1:8352", XDCSTORE_SUBMIT: "reviewers" };

const signInStore = (page, who) => inStore(page, svc, store, who);
const signInHere = (page, who, next) => signInMastodon(page, { base: SVC, mocks: svc.mocks }, who, next);
const session = async (page) => (await page.context().cookies(SVC)).find((c) => c.name === "xs_session")?.value;
const queue = (page) => status(page, "/api/submissions");
/** From a fresh sign-in to the team pages, with a first passkey. Returns the backup code. */
async function firstPasskey(page) {
  await page.getByRole("button", { name: "Add passkey" }).click();
  await expect(page.getByRole("heading", { name: "Keep this backup code" })).toBeVisible();
  await fine(page);
  const code = await page.locator("#backup").textContent();
  await page.getByRole("button", { name: "I saved it" }).click();
  return code;
}
const reset = (who) => execFileSync(BIN, ["reset-passkeys", who], { env: { ...process.env, XDCSTORE_DATA: path.join(svc.dir, "data") } }).toString();
const sql = (q) => execFileSync("python3", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()", path.join(svc.dir, "data", "xdcstore.sqlite"), q]);
/** As if everybody had signed in and used their passkey more than 10 minutes ago. */
const old = () => sql("UPDATE sessions SET passkey_at = passkey_at - 700, created_at = created_at - 700");

test.describe("one sign-in and passkeys", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ bypassCSP: true }); // for axe

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: 8352, misskey: 8353, loginbot: 8354 }, env });
    store = await startStore({ port: STORE, service: SVC });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("signed in in the store, the developer pages open without signing in again", async ({ page }) => {
    await signInStore(page, ANN);
    await page.click("#p-dev-link");
    await expect(page).toHaveURL(`${SVC}/developer`);
    await expect(page.locator("h1")).toHaveText("Your apps");
    // a bookmark works too, through the store
    await page.context().clearCookies({ name: "xs_session" });
    await page.goto(`${SVC}/developer/claim`);
    await expect(page).toHaveURL(`${SVC}/developer/claim`);
    // signing out there ends both
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto(`${store.base}/#profile`);
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    await page.goto(`${SVC}/developer`);
    await expect(page).toHaveURL(`${SVC}/login?next=%2Fdeveloper`);
  });

  test("signed in on the developer pages, the store knows it, and signing out there ends both", async ({ page }) => {
    await signInHere(page, ANN, "/developer");
    await expect(page).toHaveURL(`${SVC}/developer`);
    await page.locator(".to-store").click();
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    await page.goto(`${SVC}/developer`);
    await expect(page.locator("h1")).toHaveText("Your apps");
    await page.goto(`${store.base}/#profile`);
    await page.click("#p-account-row");
    await page.click("#p-signout");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    await page.goto(`${SVC}/developer`);
    await expect(page).toHaveURL(`${SVC}/login?next=%2Fdeveloper`);
    // signed out everywhere: back to the store without a complaint
    await page.goto(`${store.base}/#xs_continue=quiet`);
    await expect(page).toHaveURL(`${store.base}/#profile`);
    await expect(page.locator("#signin")).toBeHidden();
  });

  test("a code opens only our pages, once, and only in the browser of its sign-in", async ({ page, browser }) => {
    await signInStore(page, ANN);
    const token = await page.evaluate(() => localStorage.getItem("xs_token"));
    const ask = (next, headers = { authorization: `Bearer ${token}` }) => page.request.post(`${SVC}/api/open`, { headers, data: { next } });
    for (const bad of ["/auth/session?return_to=x", "//evil.example/", "/login", "/passkey"]) expect((await ask(bad)).status(), bad).toBe(422);
    const url = (await (await ask("/developer")).json()).url;
    const other = await browser.newContext();
    expect((await other.request.get(url, { maxRedirects: 0 })).headers().location).toBe("/login?next=%2Fdeveloper");
    expect((await page.request.get(url, { maxRedirects: 0 })).headers().location).toBe("/login"); // used up
    await other.close();
    // signed out meanwhile
    const late = (await (await ask("/developer")).json()).url;
    await page.request.post(`${SVC}/api/logout`, { headers: { authorization: `Bearer ${token}` } });
    expect((await page.request.get(late, { maxRedirects: 0 })).headers().location).toBe("/login?next=%2Fdeveloper");
    // the cookie of our own pages gets no codes
    await signInHere(page, ANN, "/developer");
    expect((await page.request.post(`${SVC}/api/open`, { data: { next: "/developer" }, headers: { "x-xdcstore": "1" } })).status()).toBe(401);
  });

  test("a reviewer adds a passkey after one more sign-in, then gets in from the store with it", async ({ page }) => {
    await device(page);
    await signInStore(page, REY);
    await page.click("#p-staff-list a[href$='/review']");
    // the store's sign-in alone neither opens the page nor adds a passkey
    await expect(page).toHaveURL(`${SVC}/passkey?next=%2Freview`);
    expect(await queue(page)).toBe(403);
    expect(await status(page, "/api/passkeys/add", "POST")).toBe(403);
    await fine(page);
    await page.getByRole("button", { name: "Sign in again" }).click();
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.fill('input[name="instance"]', svc.mocks.mastodon);
    await page.click("text=Continue");
    await expect(page).toHaveURL(`${SVC}/passkey?next=%2Freview`);
    expect(await queue(page)).toBe(403);
    const before = await session(page);
    await firstPasskey(page);
    await expect(page).toHaveURL(`${SVC}/review`);
    expect(await queue(page)).toBe(200);
    expect(await session(page)).not.toBe(before); // whoever had the old cookie has nothing
    expect((await page.request.get(`${SVC}/api/me`, { headers: { cookie: `xs_session=${before}` } })).status()).toBe(401);

    // signed in in the store only: the passkey is all that's asked for
    await page.getByRole("button", { name: "Sign out" }).click();
    await signInStore(page, REY);
    await page.click("#p-staff-list a[href$='/moderate']");
    await expect(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page).toHaveURL(`${SVC}/moderate`);
    await expect(page.locator("h1")).toHaveText("Reviews");
    // a store token never opens the tools, also now
    await page.goto(store.base);
    const token = await page.evaluate(() => localStorage.getItem("xs_token"));
    const res = await fetch(`${SVC}/api/submissions`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
  });

  test("with a passkey there, a sign-in alone adds no other one and deletes nothing", async ({ page }) => {
    await device(page); // somebody else's
    await signInHere(page, REY, "/passkey");
    await expect(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".err")).toContainText("No passkey was used");
    for (const [url, method] of [["/api/passkeys/add", "POST"], ["/api/passkeys/backup", "POST"], ["/api/passkeys/1", "DELETE"], ["/api/me", "DELETE"]]) expect(await status(page, url, method), url).toBe(403);
    // nor with the store's token; the store says where to go
    await signInStore(page, REY);
    await page.click("#p-account-row");
    await page.click("#p-delete");
    await page.click("#p-delete-yes");
    await expect(page.locator("#account")).toContainText("Your account has a passkey");
    expect(await page.evaluate(() => !!localStorage.getItem("xs_token"))).toBe(true);
  });

  test("without a role anymore, an account with a passkey can be deleted", async ({ page }) => {
    await device(page);
    await signInHere(page, { username: "zoe", display_name: "Zoe" }, "/passkey");
    await firstPasskey(page);
    const sql = (q) => execFileSync("python3", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()", path.join(svc.dir, "data", "xdcstore.sqlite"), q]);
    sql("UPDATE sessions SET passkey_at = NULL");
    // the configuration would give the role back, so here the passkey still counts
    sql("UPDATE users SET role = 'user' WHERE name = 'Zoe'");
    expect(await status(page, "/api/me", "DELETE")).toBe(403);
    // somebody the configuration doesn't name
    sql("UPDATE users SET identity = 'fedi:@was@social.example' WHERE name = 'Zoe'");
    expect(await status(page, "/api/me", "DELETE")).toBe(204);
  });

  test("with passkeys off, somebody signed in in the store gets to the sign-in, not round in circles", async ({ browser }) => {
    const off = await startService({ port: 8355, mockPorts: { mastodon: 8356, misskey: 8357, loginbot: 8358 },
      env: { ...env, XDCSTORE_PUBLIC_URL: "http://localhost:8355", XDCSTORE_STAFF_PASSKEYS: "0", XDCSTORE_STORE_ORIGINS: "http://127.0.0.1:4252", XDCSTORE_REVIEWERS: "fedi:@rey@127.0.0.1:8356" } });
    const shop = await startStore({ port: 4252, service: "http://localhost:8355" });
    try {
      const page = await (await browser.newContext()).newPage();
      await off.mocks.asMastodon(REY);
      await page.goto(`${shop.base}/#profile`);
      await page.evaluate(() => openSignIn());
      await page.fill("#si-instance", off.mocks.mastodon);
      await page.click("#si-fedi button");
      await page.click("#p-staff-list a[href$='/review']");
      await expect(page).toHaveURL("http://localhost:8355/login?next=%2Freview");
      await page.fill('input[name="instance"]', off.mocks.mastodon);
      await page.click("text=Continue");
      await expect(page).toHaveURL("http://localhost:8355/review");
      expect(await queue(page)).toBe(200);
    } finally { shop.stop(); await off.stop(); }
  });

  test("a password manager that fails gets a clear message, and one that works a passkey", async ({ page }) => {
    reset("fedi:@rey@127.0.0.1:8352");
    // like a password manager's extension, which puts itself in front of the browser
    await page.addInitScript(() => {
      const real = {};
      for (const f of ["create", "get"]) {
        real[f] = navigator.credentials[f].bind(navigator.credentials);
        navigator.credentials[f] = async (o) => { (window.asked ??= []).push(o.publicKey); return "answer" in window ? window.answer : real[f](o); };
      }
    });
    await device(page, { defaultBackupEligibility: true, defaultBackupState: true }); // synced, as theirs are
    await signInHere(page, REY, "/passkey");
    const add = page.getByRole("button", { name: "Add passkey" });
    for (const answer of [null, {}, { id: "a", rawId: new ArrayBuffer(1), response: {} }]) {
      await page.evaluate((a) => { window.answer = a; }, answer);
      await add.click();
      await expect(page.locator(".err")).toContainText("Your password manager didn't give us a passkey");
      await expect(add).toBeEnabled();
    }
    await fine(page);
    const q = await page.evaluate(() => window.asked[0]);
    expect(q.pubKeyCredParams[0].alg).toBe(-7);
    expect(q.extensions).toEqual({ credProps: true });
    await page.evaluate(() => { delete window.answer; });
    await firstPasskey(page);
    await expect(page.locator(".keys li")).toHaveCount(1);
    await page.getByRole("button", { name: "Sign out" }).click();
    await signInHere(page, REY, "/passkey");
    await page.evaluate(() => { window.answer = null; });
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".err")).toContainText("Your password manager didn't give us a passkey");
    await page.evaluate(() => { delete window.answer; });
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".keys li")).toHaveCount(1);
  });

  test("the operator's reset, a lost passkey, the backup code, a second passkey", async ({ page }) => {
    expect(reset("fedi:@rey@127.0.0.1:8352")).toContain("Removed 1 passkey(s)");
    const first = await device(page);
    await signInHere(page, REY, "/passkey");
    const code = await firstPasskey(page);
    await expect(page.locator(".keys li")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await page.getByText("Delete my account").first().click();
    await fine(page);

    await page.getByRole("button", { name: "Sign out" }).click();
    await first.off();
    await device(page);
    await signInHere(page, REY, "/passkey");
    await fine(page);
    await page.getByRole("button", { name: "I lost my passkey" }).click();
    await fine(page);
    await page.fill("#code", "wrong");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator(".err")).toContainText("not your current backup code");
    await page.fill("#code", code.toUpperCase().replaceAll("-", " "));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Add a new passkey" })).toBeVisible();
    expect(await queue(page)).toBe(403); // the code alone opens nothing
    const second = await firstPasskey(page);
    expect(second).not.toBe(code);
    await expect(page.locator(".keys li")).toHaveCount(2);
    await page.getByRole("button", { name: /^Remove/ }).first().click();
    await expect(page.locator(".keys li")).toHaveCount(1);
    expect(await queue(page)).toBe(200);
  });

  test("adding another passkey long after the last check asks for one first, then adds it", async ({ page }) => {
    reset("fedi:@rey@127.0.0.1:8352");
    const first = await device(page);
    await signInHere(page, REY, "/passkey");
    await firstPasskey(page);
    old();
    const add = page.getByRole("button", { name: "Add another passkey" });
    await add.click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await add.click();
    await expect(page.getByRole("dialog")).toContainText("Changing your passkeys needs one you already have");
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.getByRole("dialog")).toContainText("Now the new passkey");
    await fine(page);
    await first.off(); // the new one goes on another device
    await device(page);
    const now = page.getByRole("dialog").getByRole("button", { name: "Add passkey" });
    // somebody closes the browser's window first, then tries again
    await page.evaluate(() => {
      const real = navigator.credentials.create;
      navigator.credentials.create = async () => { navigator.credentials.create = real; throw new DOMException("no", "NotAllowedError"); };
    });
    await now.click();
    await expect(page.getByRole("dialog").locator(".err")).toBeVisible();
    await now.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".keys li")).toHaveCount(2);
  });

  test("a passkey that can't check the person works everywhere, one that was checked before doesn't without it", async ({ page }) => {
    reset("fedi:@rey@127.0.0.1:8352");
    // like 1Password's add-on on Linux
    await page.addInitScript(() => {
      for (const [f, demand] of [["create", (q) => q.authenticatorSelection.userVerification], ["get", (q) => q.userVerification]]) {
        const real = navigator.credentials[f].bind(navigator.credentials);
        navigator.credentials[f] = async (o) => (demand(o.publicKey) === "required" ? null : real(o));
      }
    });
    await device(page, { hasUserVerification: false, isUserVerified: false });
    await signInHere(page, REY, "/passkey");
    await firstPasskey(page);
    expect(await queue(page)).toBe(200);
    await page.getByRole("button", { name: "Sign out" }).click();
    // by itself too
    await page.goto(`${SVC}/login?next=%2Freview`);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page).toHaveURL(`${SVC}/review`);
    expect(await queue(page)).toBe(200);

    // as if it had been checked when it was added: now it has to be every time
    sql("UPDATE passkeys SET data = replace(data, '\"user_verified\":false', '\"user_verified\":true')");
    sql("UPDATE sessions SET passkey_at = NULL");
    await page.goto(`${SVC}/passkey`);
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".err")).toContainText("needs its PIN, fingerprint or screen lock");
    expect(await queue(page)).toBe(403);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.goto(`${SVC}/login`);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.locator("#passkey-error")).toContainText("doesn't sign in here");
    // from before this rule: the browser is told to insist
    sql("UPDATE passkeys SET data = replace(data, '\"registration_policy\":\"preferred\"', '\"registration_policy\":\"required\"')");
    await signInHere(page, REY, "/passkey");
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".err")).toContainText("Your password manager didn't give us a passkey");
    expect(await queue(page)).toBe(403);
  });

  test("a password manager's window takes clicks while our own dialog is open", async ({ page }) => {
    reset("fedi:@rey@127.0.0.1:8352");
    const first = await device(page);
    await signInHere(page, REY, "/passkey");
    await firstPasskey(page);
    old();
    await managerWindow(page);
    // where a person would click, whatever lies on top there
    const save = async () => {
      const at = await page.locator("#manager button").boundingBox();
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    };
    await page.getByRole("button", { name: "Add another passkey" }).click();
    const own = page.getByRole("dialog");
    const before = await own.boundingBox();
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator("#manager")).toBeVisible();
    expect(await own.boundingBox()).toEqual(before); // it doesn't jump
    await save();
    await expect(own).toContainText("Now the new passkey");
    await first.off();
    await device(page);
    await own.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.locator("#manager")).toBeVisible();
    await page.mouse.click(5, 400); // next to it: cancelled, and ours is a modal dialog again
    await expect(own.locator(".err")).toContainText("Your password manager didn't give us a passkey");
    await expect(own.getByRole("button", { name: "Add passkey" })).toBeFocused();
    expect(await own.evaluate((d) => d.matches(":modal"))).toBe(true);
    await own.getByRole("button", { name: "Add passkey" }).click();
    await save();
    await expect(own).toHaveCount(0);
    await expect(page.locator(".keys li")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Add another passkey" })).toBeEnabled();
  });

  test("roles need a passkey from just now, asked for in place", async ({ page }) => {
    reset("fedi:@rey@127.0.0.1:8352");
    const d = await device(page);
    await signInHere(page, REY, "/passkey?next=%2Fmoderate");
    await firstPasskey(page);
    await page.getByRole("tab", { name: "People" }).click();
    await expect(page.locator(".person", { hasText: "Rey Viewer" })).toContainText("Passkey since");
    // ten minutes later; the database is the service's own, so the clock there is moved
    execFileSync("python3", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('UPDATE sessions SET passkey_at = passkey_at - 700'); c.commit()", path.join(svc.dir, "data", "xdcstore.sqlite")]);
    await page.fill("input[type=search]", "Ann");
    const ann = page.locator(".person", { hasText: "Ann Example" });
    await ann.locator("select").selectOption("moderator");
    await ann.getByRole("button", { name: /^Save role/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Confirm it's you");
    await fine(page);
    await d.verified(false); // the finger isn't recognised
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator("dialog .err")).toBeVisible();
    await d.verified(true);
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("Ann Example");
    await page.reload();
    await expect(page.locator(".person", { hasText: "Ann Example" })).toContainText("No passkey yet");
  });
});
