// Signing in from the store and on the service's own pages, against the real service binary and mock
// Fediverse servers and a mock deltachat-loginbot (tests/mock-providers.mjs). Needs XDCSTORE_BIN.
import http from "node:http";
import { test, expect, request as newRequest } from "@playwright/test";
import { BIN, startService, startStore } from "./service.mjs";

const PORT = 8201, STORE = 4181;
let svc, store;

test.describe("login", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: 8202, misskey: 8203, loginbot: 8204 },
      env: { XDCSTORE_TRUST_PROXY: "1", XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE}`, XDCSTORE_MODERATORS: "fedi:@mo@127.0.0.1:8202", XDCSTORE_REVIEWERS: "fedi:@rey@127.0.0.1:8203" } });
    store = await startStore({ port: STORE, service: svc.base });
  });
  test.afterAll(async () => { store?.stop(); await svc?.stop(); });

  test("sign in with Delta Chat from the store, keyed by the key fingerprint", async ({ page, request }) => {
    await page.goto(`${store.base}/#profile`);
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#p-signin-soon")).toBeHidden();
    await page.click("#p-signin-dc");
    await expect(page.locator("#signin")).toBeVisible();
    await page.click("#si-dc");
    // back in the store, on the screen we left from, with the token out of the address
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    await expect(page.locator("#signin-card .signin-text")).toContainText("Simon");
    await expect(page.locator("#signin-card .signin-text")).toContainText("Delta Chat");
    expect(page.url()).not.toContain("xs_token");
    const token = await page.evaluate(() => localStorage.getItem("xs_token"));
    const me = await (await request.get(`${svc.base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json();
    expect(me.identity).toBe("dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567");
  });

  test("a second relay on the same Delta Chat key is the same person", async ({ request }) => {
    // the loginbot reports the same fingerprint whatever relay the profile uses
    await svc.mocks.asDeltaChat({ username: "Simon (2nd relay)" });
    await request.get(`${svc.base}/auth/deltachat?next=/account`);
    const me = await (await request.get(`${svc.base}/api/me`)).json();
    expect(me).toMatchObject({ identity: "dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567", name: "Simon (2nd relay)" });
  });

  test("sign in with Mastodon from an app page, then sign out", async ({ page }) => {
    await svc.mocks.asMastodon({ username: "ann", display_name: "Ann Example" });
    await page.goto(`${store.base}/#app/md-docs`);
    await expect(page.locator("#detail")).toBeVisible();
    await page.evaluate(() => openSignIn());
    // the privacy policy is one tap away, and Back returns to signing in
    await page.click('#signin a[href="#privacy"]');
    await expect(page.locator("#privacy")).toBeVisible();
    await page.goBack();
    await expect(page.locator("#signin")).toBeVisible();
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await expect(page.locator("#detail")).toBeVisible(); // back on the app page
    expect(page.url()).toMatch(/#app\/md-docs$/);
    await page.click("#detail-back");
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#signin-card .signin-text")).toContainText("@ann@127.0.0.1:8202");
    expect(svc.mocks.state.revoked).toBeGreaterThan(0); // the server's token was given back
    await page.click("#p-signout");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();
  });

  test("the app is registered once per server", async ({ request }) => {
    const before = svc.mocks.state.apps;
    await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/account`);
    await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/account`);
    expect(svc.mocks.state.apps).toBe(before);
  });

  test("Misskey and forks sign in with MiAuth", async ({ page }) => {
    await page.goto(`${svc.base}/login`);
    await expect(page.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", `http://127.0.0.1:${STORE}/#privacy`);
    await page.fill('input[name="instance"]', `@kai@${svc.mocks.misskey}`);
    await page.click("text=Continue");
    await expect(page).toHaveURL(`${svc.base}/account`);
    await expect(page.locator("main")).toContainText("@kai@127.0.0.1:8203");
  });

  test("a server that can't be reached comes back as a message", async ({ page }) => {
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", "127.0.0.1:1");
    await page.click("#si-fedi button");
    await expect(page.locator("#signin-error")).toContainText("Couldn't sign in with 127.0.0.1:1");
  });

  test("a moderator sees their tools in the profile", async ({ page }) => {
    await svc.mocks.asMastodon({ username: "mo", display_name: "Mo Derator" });
    await page.goto(`${store.base}/`);
    await page.evaluate(() => openSignIn());
    await page.fill("#si-instance", svc.mocks.mastodon);
    await page.click("#si-fedi button");
    await page.click(".tabbar [data-tab=profile]");
    await expect(page.locator("#p-staff")).toBeVisible();
    await expect(page.locator("#p-staff-list")).toContainText("Moderate reviews");
    await expect(page.locator("#p-staff-list")).not.toContainText("Review submissions");
  });

  test("logins only return to the store's origins", async ({ request }) => {
    const res = await request.get(`${svc.base}/auth/deltachat?return_to=https://evil.example/`, { maxRedirects: 0 });
    const state = new URL(res.headers().location).searchParams.get("state");
    const cb = await request.get(`${svc.base}/auth/deltachat/callback?code=x&state=${state}`, { maxRedirects: 0 });
    expect(cb.headers().location || "").not.toContain("evil.example");
  });

  test("next only ever leads to a page on this service", async ({ request }) => {
    for (const next of ["//evil.example/x", "/\t/evil.example/x", "/\n/evil.example/x", "/\\evil.example/x", "/\\/evil.example", "https://evil.example/"]) {
      const enc = encodeURIComponent(next);
      // where the finished login goes
      const res = await request.get(`${svc.base}/auth/deltachat?next=${enc}`, { maxRedirects: 0 });
      const state = new URL(res.headers().location).searchParams.get("state");
      const cb = await request.get(`${svc.base}/auth/deltachat/callback?code=x&state=${state}`, { maxRedirects: 0 });
      expect(cb.headers().location, next).not.toContain("evil.example");
      // and the sign-in page's form
      const page = await (await request.get(`${svc.base}/login?next=${enc}`)).text();
      expect(page, next).not.toContain("evil.example");
    }
  });

  test("a login only finishes in the browser that started it", async ({ request }) => {
    // someone starts a login with their own account and hands the callback link to someone else
    const attacker = await newRequest.newContext();
    const res = await attacker.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/account`, { maxRedirects: 0 });
    expect(res.headers()["set-cookie"]).toMatch(/xs_login=[0-9a-f]{64}; Path=\/auth; HttpOnly; SameSite=Lax/);
    const authorize = await attacker.get(res.headers().location, { maxRedirects: 0 });
    const callback = authorize.headers().location;
    await attacker.dispose();
    const cb = await request.get(callback, { maxRedirects: 0 });
    expect(cb.headers()["set-cookie"]).toContain("another%20browser");
    expect(cb.headers()["set-cookie"] || "").not.toContain("xs_session");
    // the same for Delta Chat
    const other = await newRequest.newContext();
    const dc = await other.get(`${svc.base}/auth/deltachat?next=/account`, { maxRedirects: 0 });
    const state = new URL(dc.headers().location).searchParams.get("state");
    await other.dispose();
    const dcb = await request.get(`${svc.base}/auth/deltachat/callback?code=x&state=${state}`, { maxRedirects: 0 });
    expect(dcb.headers()["set-cookie"]).toContain("another%20browser");
  });

  test.describe("attacks", () => {
    // another client, so the tests above don't use up its sign-ins
    test.use({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.9" } });

    test("a hostile server never gets the code of somebody's real server", async ({ request }) => {
      // the hostile server knows the public id of our app on the real one, and sends people to the consent page there
      const probe = await newRequest.newContext();
      const real = new URL((await probe.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}`, { maxRedirects: 0 })).headers().location);
      await probe.dispose();
      const seen = [];
      const evil = http.createServer(async (req, res) => {
        let body = ""; for await (const c of req) body += c;
        seen.push(`${req.url} ${body}`);
        const json = (v) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
        if (req.url.startsWith("/oauth/authorize")) {
          const to = new URL(real);
          to.searchParams.set("state", new URL(req.url, "http://x").searchParams.get("state"));
          res.writeHead(302, { location: to.href });
          return res.end();
        }
        if (req.url === "/api/v1/apps") return json({ client_id: "evil", client_secret: "evil" });
        json({});
      });
      await new Promise((r) => evil.listen(8205, "127.0.0.1", r));
      try {
        const page = await request.get(`${svc.base}/auth/fediverse?instance=127.0.0.1:8205&next=/account`);
        expect(await page.text()).toContain("another server than the one you signed in with");
        expect(seen.some((s) => s.startsWith("/oauth/authorize"))).toBe(true);
        expect(seen.filter((s) => s.includes("code-"))).toEqual([]);
        expect((await request.get(`${svc.base}/api/me`)).status()).toBe(401);
      } finally { evil.close(); }
    });

    test("MiAuth logins never open the staff tools", async ({ request }) => {
      // an ordinary account signs in, but without a role even if it gets one later
      await svc.mocks.asMisskey({ username: "kai" });
      await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.misskey}&next=/account`);
      expect(await (await request.get(`${svc.base}/api/me`)).json()).toMatchObject({ identity: "fedi:@kai@127.0.0.1:8203", role: "user" });
      await request.post(`${svc.base}/logout`);
      // a reviewer is turned away
      await svc.mocks.asMisskey({ username: "rey" });
      const res = await request.get(`${svc.base}/auth/fediverse?instance=${svc.mocks.misskey}&next=/review`);
      expect(await res.text()).toContain("sign in from a Misskey-type server");
      expect((await request.get(`${svc.base}/api/submissions`)).status()).toBe(401);
    });

    test("the store only takes a token it asked for", async ({ page, request }) => {
      const res = await request.get(`${svc.base}/auth/deltachat?return_to=${encodeURIComponent(`${store.base}/`)}&nonce=abc123`, { maxRedirects: 0 });
      const cb = (await request.get(res.headers().location, { maxRedirects: 0 })).headers().location;
      const link = (await request.get(cb, { maxRedirects: 0 })).headers().location;
      expect(link).toMatch(/#xs_token=[0-9a-f]{64}&n=abc123$/);
      for (const l of [link, link.replace(/&n=.*/, "")]) {
        await page.goto("about:blank");
        await page.goto(l);
        await expect(page.locator("#signin-error")).toContainText("wasn't started here");
        expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();
      }
    });

    test("the sign-in page doesn't show text from its address", async ({ request }) => {
      expect(await (await request.get(`${svc.base}/login?error=Call+this+number`)).text()).not.toContain("Call this number");
    });
  });
});
