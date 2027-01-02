// Signing in with a passkey alone, with Chromium's virtual authenticator, like passkeys.spec.mjs. Needs XDCSTORE_BIN.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { device, fine, signInStore as inStore, status } from "./passkey-help.mjs";
import { BIN, signInMastodon, startService, startStore } from "./service.mjs";

const PORT = 8361, STORE = 4253, SVC = `http://localhost:${PORT}`;
const ANN = { username: "ann", display_name: "Ann Example" }, EVE = { username: "eve", display_name: "Eve" }, MIA = { username: "mia", display_name: "Mia" }, KIM = { username: "kim", display_name: "Kim" };
let svc, store;
const signInStore = (page, who) => inStore(page, svc, store, who);
const signInHere = (page, who, next) => signInMastodon(page, { base: SVC, mocks: svc.mocks }, who, next);
const sql = (q) => execFileSync("python3", ["-c", "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute(sys.argv[2]); c.commit()", path.join(svc.dir, "data", "xdcstore.sqlite"), q]);
const queue = (page) => status(page, "/api/submissions");

test.describe("signing in with a passkey alone", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });
  test.use({ bypassCSP: true }); // for axe

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: 8362, misskey: 8363, loginbot: 8364 },
      env: { XDCSTORE_PUBLIC_URL: SVC, XDCSTORE_STAFF_PASSKEYS: "1", XDCSTORE_REVIEWERS: "fedi:@kim@127.0.0.1:8362", XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}` } });
    store = await startStore({ port: STORE, service: SVC });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("somebody without a role adds a passkey and signs in with it alone, in the store too", async ({ page, browser }) => {
    await device(page);
    await signInStore(page, ANN);
    await page.click("#p-account-row");
    await page.click("#p-passkeys");
    await page.fill('input[name="instance"]', svc.mocks.mastodon);
    await page.click("text=Continue");
    await expect(page.getByRole("heading", { name: "Add a passkey" })).toBeVisible();
    await fine(page);
    await page.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.locator(".keys li")).toHaveCount(1); // and no backup code: there is the old way
    await expect(page.locator("main")).not.toContainText("May not work for signing in by itself");
    await fine(page);
    await page.getByRole("button", { name: "Sign out" }).click();

    await page.goto(`${store.base}/#profile`);
    await page.evaluate(() => openSignIn());
    await page.click("#si-passkey"); // asks at once, and comes back signed in
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    await expect(page.locator("#signin-card")).toContainText("Ann Example");
    await page.goto(`${SVC}/passkey`);
    await expect(page.locator(".keys li")).toHaveCount(1);
    await page.getByRole("button", { name: "Sign out" }).click();
    await fine(page);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    // no role: nothing of the team
    await page.goto(`${SVC}/account`);
    expect(await queue(page)).toBe(403);

    // an answer works once, and only in the browser that asked
    await page.goto(`${SVC}/login`);
    const ask = (headers) => page.request.post(`${SVC}/api/passkeys/signin`, { headers });
    expect((await ask({})).status()).toBe(403);
    const answer = await page.evaluate(async () => {
      const sent = [];
      const keep = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = async (o) => { const c = await keep(o); sent.push(c); return c; };
      await passkeys.signIn("/developer");
      const c = sent[0], r = c.response, t = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      return { id: c.id, rawId: t(c.rawId), type: "public-key", extensions: {}, response: { authenticatorData: t(r.authenticatorData), clientDataJSON: t(r.clientDataJSON), signature: t(r.signature), userHandle: t(r.userHandle) } };
    });
    const finish = (ctx) => ctx.request.post(`${SVC}/api/passkeys/signin/finish`, { headers: { "x-xdcstore": "1" }, data: { next: "/", credential: answer } });
    expect((await finish(page)).status()).toBe(410);
    const other = await browser.newContext();
    expect((await finish(other)).status()).toBe(410);
    await other.request.post(`${SVC}/api/passkeys/signin`, { headers: { "x-xdcstore": "1" } });
    expect((await finish(other)).status()).toBe(422); // another question
    await other.close();
  });

  // both in one test, for the limit of 20 sign-ins
  test("passkeys are named by model or connection and can be renamed; without a role, a fresh sign-in throws out a passkey somebody else has added, and ends its sessions", async ({ page, browser }) => {
    const thief = await (await browser.newContext()).newPage();
    await device(thief, { transport: "usb" });
    await signInHere(thief, EVE, "/passkey");
    await expect(thief.getByRole("button", { name: "Add passkey" })).toBeVisible(); // the scripts have run
    const names = await thief.evaluate(() => {
      const name = (id, ways, { manager, long, ...more } = {}) => {
        const data = [...Array(37).fill(7), ...id.replaceAll("-", "").match(/../g).map((x) => parseInt(x, 16)), ...Array(long ? 300 : 20).fill(1)];
        const size = long ? [0x59, data.length >> 8, data.length & 255] : [0x58, data.length];
        const attestationObject = new Uint8Array([0xa1, 0x68, ...new TextEncoder().encode("authData"), ...size, ...data]).buffer;
        // some password managers leave out the two functions
        return passkeyName({ response: { attestationObject, ...(!manager && { getAuthenticatorData: () => new Uint8Array(data).buffer, getTransports: () => ways }) }, ...more }).split(" on ")[0];
      };
      const one = "bada5566-a7aa-401f-bd96-45619a55120d", none = "00000000-0000-0000-0000-000000000000";
      return [name(one, ["internal"]), name(one, [], { manager: true }), name(one, [], { manager: true, long: true }), name("8876631b-d4a0-427f-5773-0ec71c9e0279", ["usb"]),
        name(none, ["nfc", "usb"]), name(none, ["hybrid"]), name(none, ["internal", "hybrid"]), name(none, [], { manager: true }), passkeyName({ response: {} }).split(" on ")[0]];
    });
    expect(names).toEqual(["1Password, added", "1Password, added", "1Password, added", "Solo, added", "Security key (USB, NFC), added", "Phone or tablet, added", "Made", "Made", "Made"]);
    await thief.getByRole("button", { name: "Add passkey" }).click();
    await expect(thief.locator(".keys li")).toHaveCount(1);
    await expect(thief.locator(".keys b")).toHaveText(/^Security key \(USB\), added on /);
    await thief.getByRole("button", { name: /^Rename/ }).click();
    const field = thief.getByLabel("Name of this passkey");
    await expect(field).toBeFocused();
    await fine(thief);
    await field.fill(" ");
    await field.press("Enter");
    await expect(thief.getByRole("alert")).toHaveText("Please type a name.");
    await field.fill("Blue key <b>");
    await field.press("Enter");
    await expect(thief.locator(".keys b")).toHaveText("Blue key <b>");
    await thief.reload();
    await expect(thief.locator(".keys b")).toHaveText("Blue key <b>");
    await thief.getByRole("button", { name: /^Rename/ }).click();
    await field.press("Escape");
    await expect(thief.getByRole("button", { name: "Rename: Blue key <b>" })).toBeFocused();
    expect((await thief.request.put(`${SVC}/api/passkeys/99`, { headers: { "x-xdcstore": "1" }, data: { name: "x" } })).status()).toBe(404);
    expect((await thief.request.put(`${SVC}/api/passkeys/99`, { data: { name: "x" } })).status()).toBe(403);
    await thief.goto(`${SVC}/auth/passkey?next=%2Fpasskey`);
    await expect(thief).toHaveURL(`${SVC}/passkey`); // signed in with it
    await signInHere(page, EVE, "/passkey");
    await page.getByRole("button", { name: /^Remove/ }).click();
    await expect(page.getByRole("heading", { name: "Add a passkey" })).toBeVisible();
    expect(await status(thief, "/api/me")).toBe(401);
    await thief.goto(`${SVC}/login`);
    await thief.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(thief.locator("#passkey-error")).toContainText("This passkey doesn't sign in here");
    await thief.context().close();
  });

  test("an account whose server only has MiAuth can't add one", async ({ page }) => {
    await device(page);
    await page.goto(`${SVC}/login?next=%2Fpasskey`);
    await page.fill('input[name="instance"]', svc.mocks.misskey);
    await page.click("text=Continue");
    await expect(page).toHaveURL(`${SVC}/passkey`);
    await expect(page.locator("main")).toContainText("you can't add a passkey");
    await fine(page);
    expect(await status(page, "/api/passkeys/add", "POST")).toBe(403);
  });

  test("a passkey from before a role opens the team pages only after a full sign-in", async ({ page }) => {
    await device(page);
    await signInHere(page, MIA, "/passkey");
    await page.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.locator(".keys li")).toHaveCount(1);
    sql("UPDATE users SET role = 'moderator' WHERE name = 'Mia'");
    expect(await queue(page)).toBe(403);
    // signed in with it alone: still not, and nothing can be added or removed
    await page.goto(`${SVC}/auth/passkey?next=%2Fmoderate`);
    await expect(page).toHaveURL(`${SVC}/passkey?next=%2Fmoderate`);
    await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
    expect(await status(page, "/api/reviews/queue")).not.toBe(200);
    for (const [url, method] of [["/api/passkeys/add", "POST"], ["/api/passkeys/confirm", "POST"], ["/api/passkeys/1", "DELETE"], ["/api/passkeys/backup/use", "POST"]]) expect(await status(page, url, method), url).not.toBe(200);
    expect((await page.request.put(`${SVC}/api/passkeys/1`, { headers: { "x-xdcstore": "1" }, data: { name: "x" } })).status()).toBe(403);
    await signInHere(page, MIA, "/passkey?next=%2Fmoderate");
    await expect(page.locator("main")).toContainText("You already have passkeys");
    await fine(page);
    await page.getByRole("button", { name: "Use one of these" }).click();
    await expect(page.getByRole("heading", { name: "Keep this backup code" })).toBeVisible();
    await page.getByRole("button", { name: "I saved it" }).click();
    await expect(page).toHaveURL(`${SVC}/moderate`);
    // from now on one tap is enough
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.goto(`${SVC}/auth/passkey?next=%2Fmoderate`);
    await expect(page).toHaveURL(`${SVC}/moderate`);
    await expect(page.locator("h1")).toHaveText("Reviews");
  });

  test("a passkey that can't check the person works everywhere, one that was checked before doesn't without it", async ({ page }) => {
    const checked = (on) => sql(`UPDATE passkeys SET data = replace(data, '"user_verified":${!on}', '"user_verified":${on}')`);
    // like 1Password's add-on on Linux
    await page.addInitScript(() => {
      for (const [f, demand] of [["create", (q) => q.authenticatorSelection.userVerification], ["get", (q) => q.userVerification]]) {
        const real = navigator.credentials[f].bind(navigator.credentials);
        navigator.credentials[f] = async (o) => (demand(o.publicKey) === "required" ? null : real(o));
      }
    });
    await (await device(page)).unchecked();
    await signInHere(page, KIM, "/passkey");
    await page.getByRole("button", { name: "Add passkey" }).click();
    await page.getByRole("button", { name: "I saved it" }).click();
    checked(false); // Chromium's device can't do this part
    expect(await queue(page)).toBe(200);
    await page.getByRole("button", { name: "Sign out" }).click();
    // by itself too
    await page.goto(`${SVC}/login?next=%2Freview`);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expect(page).toHaveURL(`${SVC}/review`);
    expect(await queue(page)).toBe(200);
    // but changing passkeys needs a new full sign-in, so nobody takes over with a minute at their password manager
    const change = (button) => page.getByRole("button", { name: button }).click();
    for (const what of ["Add another passkey", "Make a new code"]) {
      await page.goto(`${SVC}/passkey`);
      await change(what);
      await expect(page.getByRole("dialog")).toContainText("Sign in again first");
    }
    await fine(page);
    for (const url of ["/api/passkeys/1", "/api/me"]) expect(await status(page, url, "DELETE"), url).toBe(403);
    // the same for giving roles
    await page.goto(`${SVC}/moderate`);
    await page.getByRole("tab", { name: "People" }).click();
    await page.fill("input[type=search]", "Ann");
    const ann = page.locator(".person", { hasText: "Ann Example" });
    await ann.locator("select").selectOption("moderator");
    await ann.getByRole("button", { name: /^Save role/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Sign in again first");
    await change("Cancel");
    await expect(page.locator(".toast")).toContainText("Please sign in again first");
    await page.reload();
    await page.getByRole("tab", { name: "People" }).click();
    await page.fill("input[type=search]", "Ann");
    await expect(ann.locator("select")).toHaveValue("user");
    await page.goto(`${SVC}/passkey`);
    await change("Make a new code");
    await change("Sign in again");
    await page.fill('input[name="instance"]', svc.mocks.mastodon);
    await page.click("text=Continue");
    await change("Use passkey");
    await change("Make a new code");
    await expect(page.locator("#backup")).toBeVisible();

    // as if it had been checked when it was added: now it has to be every time
    checked(true);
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
    await signInHere(page, KIM, "/passkey");
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator(".err")).toContainText("Your password manager didn't give us a passkey");
    expect(await queue(page)).toBe(403);
  });
});
