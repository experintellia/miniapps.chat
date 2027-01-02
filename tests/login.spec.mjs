// Signing in from the store and on the service's own pages, against the real service binary and mock
// Fediverse servers and a mock deltachat-loginbot (tests/mock-providers.mjs). Needs XDCSTORE_BIN.
import http from "node:http";
import { test, expect, request as newRequest } from "@playwright/test";
import { BIN, signInMastodon, startService, startStore, startHere } from "./service.mjs";

const PORT = 8201, STORE = 4181, BETA_STORE = 4184;
let svc, store;

test.describe("login", () => {
  test.skip(!BIN, "set XDCSTORE_BIN to the xdcstore binary");
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    svc = await startService({ port: PORT, mockPorts: { mastodon: 8202, misskey: 8203, loginbot: 8204 },
      // each request in the log: to see whether a request that hangs reached the service
      env: { RUST_LOG: "info,xdcstore::requests=debug", XDCSTORE_TRUST_PROXY: "1", XDCSTORE_STORE_ORIGINS: `http://127.0.0.1:${STORE},http://127.0.0.1:${BETA_STORE}`, XDCSTORE_MODERATORS: "fedi:@Mo@127.0.0.1:8202",
        // written the way people copy them: a fingerprint in lower case with spaces
        XDCSTORE_REVIEWERS: "fedi:@rey@127.0.0.1:8203,dc:cccc cccc cccc cccc cccc cccc cccc cccc cccc cccc" } });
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

  test("in a beta, everyone can sign in, and leaving the beta keeps the sign-in", async ({ page }) => {
    const beta = await startStore({ port: BETA_STORE, service: svc.base, beta: "on" });
    try {
      await page.goto(`${beta.base}/#profile`);
      await page.click(".tabbar [data-tab=profile]");
      await page.click("#p-signin-dc");
      await page.click("#si-dc");
      await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
      await page.goto(`${beta.base}/?beta=1#profile`);
      await page.goto(`${beta.base}/?beta=0#profile`);
      await page.click(".tabbar [data-tab=profile]");
      await expect(page.locator("#signin-card .signin-text")).toContainText("Simon");
    } finally { beta.stop(); }
  });

  test("the service's pages show the store's icon", async ({ page, request }) => {
    const res = await page.goto(`${svc.base}/login`);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", `${store.base}/icons/favicon.png`);
    expect(res.headers()["content-security-policy"]).toContain(`img-src 'self' ${store.base} `);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", `${store.base}/icons/apple-touch-icon.png`);
    // and at the addresses browsers and password managers try by themselves
    for (const [path, file] of [["favicon.ico", "favicon.png"], ["apple-touch-icon.png", "apple-touch-icon.png"], ["apple-touch-icon-precomposed.png", "apple-touch-icon.png"]]) {
      const icon = await request.get(`${svc.base}/${path}`);
      expect(icon.url()).toBe(`${store.base}/icons/${file}`);
      expect(icon.status()).toBe(200);
      expect(icon.headers()["content-type"]).toBe("image/png");
    }
  });

  test("a second relay on the same Delta Chat key is the same person", async ({ request }) => {
    // the loginbot reports the same fingerprint whatever relay the profile uses
    await svc.mocks.asDeltaChat({ username: "Simon (2nd relay)" });
    await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=/account`);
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
    await page.click("#p-account-row");
    await page.click("#p-signout");
    await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
    expect(await page.evaluate(() => localStorage.getItem("xs_token"))).toBeNull();
  });

  test("the service's pages and the sign-in at a server show the store's own name", async ({ browser }) => {
    expect(svc.mocks.state.clientName).toBe("127.0.0.1"); // without XDCSTORE_NAME: the domain of the store
    const named = await startService({ port: 8205, mockPorts: { mastodon: 8206, misskey: 8207, loginbot: 8208 },
      env: { XDCSTORE_NAME: "Tom & <Jo>", XDCSTORE_REVIEWERS: "fedi:@rey@127.0.0.1:8206" } });
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`${named.base}/login`);
      await expect(page).toHaveTitle("Sign in · Tom & <Jo>");
      await page.fill('input[name="instance"]', named.mocks.misskey);
      const miauth = page.waitForRequest((r) => r.url().includes("/miauth/"));
      await page.click("text=Continue");
      expect(new URL((await miauth).url()).searchParams.get("name")).toBe("Tom & <Jo>");
      await signInMastodon(page, named, { username: "rey", display_name: "Rey" }, "/moderate");
      expect(named.mocks.state.clientName).toBe("Tom & <Jo>");
      await expect(page).toHaveTitle("Waiting · Moderation · Tom & <Jo>");
      for (const [url, title] of [["/moderate", "Waiting · Moderation"], ["/downloads", "Downloads"], ["/review", "Submissions"], ["/claims", "Claims"]]) {
        await page.goto(`${named.base}${url}`);
        await expect(page).toHaveTitle(`${title} · Tom & <Jo>`);
        await expect(page.locator(".brand")).toHaveText("Tom & <Jo> team");
      }
      await page.goto(`${named.base}/developer`);
      await expect(page).toHaveTitle("Your apps · Tom & <Jo>");
      await expect(page.locator(".brand")).toHaveText("Tom & <Jo> developers");
      await page.goto(`${named.base}/developer/submit`);
      await expect(page).toHaveTitle("Submit an app · Tom & <Jo>");
    } finally { await named.stop(); }
  });

  test("the app is registered once per server", async ({ request }) => {
    const before = svc.mocks.state.apps;
    await request.get(`${svc.base}/auth/fediverse?start=${await startHere(request, svc.base)}&instance=${svc.mocks.mastodon}&next=/account`);
    await request.get(`${svc.base}/auth/fediverse?start=${await startHere(request, svc.base)}&instance=${svc.mocks.mastodon}&next=/account`);
    expect(svc.mocks.state.apps).toBe(before);
  });

  test("Misskey and forks sign in with MiAuth", async ({ page }) => {
    await page.goto(`${svc.base}/login`);
    await expect(page.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", `http://127.0.0.1:${STORE}/#privacy`);
    await page.fill('input[name="instance"]', `@kai@${svc.mocks.misskey}`);
    await page.click("text=Continue");
    // no staff role: back to the store, signed in there too
    await expect(page).toHaveURL(`${store.base}/#profile`);
    await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    const me = await page.evaluate(async (svc) => (await fetch(`${svc}/api/me`, { headers: { authorization: `Bearer ${localStorage.getItem("xs_token")}` } })).json(), svc.base);
    expect(me.identity).toBe("fedi:@kai@127.0.0.1:8203");
  });

  test.describe("back to the store", () => {
    test("people without a role who sign in on the service end up signed in in the store", async ({ page }) => {
      const beta = await startStore({ port: BETA_STORE, service: svc.base, beta: "on" });
      try {
        await svc.mocks.asMastodon({ username: "ren", display_name: "Ren" });
        await page.goto(`${svc.base}/login`);
        await page.fill('input[name="instance"]', svc.mocks.mastodon);
        await page.click("text=Continue");
        // to the first store origin, then a token for this session
        await expect(page).toHaveURL(`${store.base}/#profile`);
        await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
        await expect(page.locator("#signin-card .signin-text")).toContainText("Ren");
        // signed in on both sides; signing out in the store is enough
        expect((await page.request.get(`${svc.base}/api/me`)).status()).toBe(200);
        await page.click("#p-account-row");
        await page.click("#p-signout");
        await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
        expect((await page.request.get(`${svc.base}/api/me`)).status()).toBe(401);
        // so a later #xs_continue asks to sign in again
        await page.goto(`${beta.base}/#xs_continue`);
        await expect(page.locator("#signin")).toBeVisible();
        await expect(page.locator("#signin-error")).toContainText("signed out");
        await expect(page.locator("#signin-card")).not.toHaveClass(/signed-in/);
      } finally { beta.stop(); }
    });

    test("a store token that ran out is replaced by the service's session", async ({ page }) => {
      await svc.mocks.asMastodon({ username: "ren", display_name: "Ren" });
      await page.goto(`${store.base}/`);
      await page.evaluate(() => localStorage.setItem("xs_token", "ran-out"));
      await page.goto(`${svc.base}/login`);
      await page.fill('input[name="instance"]', svc.mocks.mastodon);
      await page.click("text=Continue");
      await expect(page).toHaveURL(`${store.base}/#profile`);
      await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
      expect(await page.evaluate(() => localStorage.getItem("xs_token"))).not.toBe("ran-out");
    });

    test("a link from elsewhere can't start a sign-in that ends on the service's pages", async ({ page }) => {
      // the sender's own server approves at once; the person who clicks must not end up in the sender's account
      await svc.mocks.asMastodon({ username: "mallory", display_name: "Mallory Attacker" });
      await page.goto(`${store.base}/`);
      await page.evaluate((href) => { const a = document.createElement("a"); a.href = href; a.textContent = "win"; document.body.prepend(a); },
        `${svc.base}/auth/fediverse?instance=${svc.mocks.mastodon}&next=/`);
      await page.click("text=win");
      await expect(page).toHaveURL(`${svc.base}/login?next=%2F`);
      expect((await page.request.get(`${svc.base}/api/me`)).status()).toBe(401);
      // /login open in two tabs: both buttons work
    await svc.mocks.asMastodon({ username: "ren", display_name: "Ren" });
    const one = await page.context().newPage(), two = await page.context().newPage();
    await one.goto(`${svc.base}/login`);
    await two.goto(`${svc.base}/login`);
    await one.fill('input[name="instance"]', svc.mocks.mastodon);
    await one.click("text=Continue");
    await expect(one).toHaveURL(`${store.base}/#profile`);
    await two.fill('input[name="instance"]', svc.mocks.mastodon);
    await two.click("text=Continue");
    await expect(two).toHaveURL(`${store.base}/#profile`);
    // nor with a made-up start value (both tabs stay open, because closing them here sometimes hung in CI)
      // its own timeout, well inside the test's: if it hangs, the error shows how far the request got
      const forged = await page.request.get(`${svc.base}/auth/deltachat?next=/&start=${"a".repeat(64)}`, { maxRedirects: 0, timeout: 5_000 });
      expect(forged.headers().location).toBe("/login?next=%2F");
    });

    test("sent to sign in from a staff page, people without a role learn it and find their identity", async ({ page }) => {
      await page.goto(`${svc.base}/login?next=/moderate`);
      await page.click("text=Sign in with Delta Chat");
      await expect(page).toHaveURL(`${svc.base}/account`);
      await expect(page.locator("main")).toContainText("your account doesn't have a role");
      await expect(page.locator("main .identity")).toHaveText("dc:8A1D2C3B4E5F60718293A4B5C6D7E8F901234567");
      await expect(page.getByRole("link", { name: "Back to the store" })).toHaveAttribute("href", `${store.base}/#xs_continue`);
      await page.getByRole("link", { name: "Back to the store" }).click();
      await expect(page).toHaveURL(`${store.base}/#profile`);
      await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
    });

    test("a store tab only gets a token of a session that exists, and only on a store origin", async ({ request, page }) => {
      const out = await request.get(`${svc.base}/auth/session?return_to=${encodeURIComponent(`${store.base}/`)}&nonce=abc`, { maxRedirects: 0 });
      expect(out.headers().location).toMatch(/#xs_error=.*&n=abc$/);
      // a store token can't be swapped for new ones there
      await page.goto(`${store.base}/`);
      await page.evaluate(() => openSignIn());
      await page.click("#si-dc");
      await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
      const token = await page.evaluate(() => localStorage.getItem("xs_token"));
      const swap = await request.get(`${svc.base}/auth/session?return_to=${encodeURIComponent(`${store.base}/`)}&nonce=abc`,
        { maxRedirects: 0, headers: { authorization: `Bearer ${token}` } });
      expect(swap.headers().location).not.toContain("xs_token");
      const elsewhere = await request.get(`${svc.base}/auth/session?return_to=https://evil.example/&nonce=abc`, { maxRedirects: 0 });
      expect(elsewhere.headers().location).toBe("/account");
    });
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
    // not a store origin: like a login for this service's pages, which only our /login can start
    const link = await request.get(`${svc.base}/auth/deltachat?return_to=https://evil.example/`, { maxRedirects: 0 });
    expect(link.headers().location).toBe("/login?next=%2F");
    const res = await request.get(`${svc.base}/auth/deltachat?return_to=https://evil.example/&start=${await startHere(request, svc.base)}`, { maxRedirects: 0 });
    const state = new URL(res.headers().location).searchParams.get("state");
    const cb = await request.get(`${svc.base}/auth/deltachat/callback?code=x&state=${state}`, { maxRedirects: 0 });
    expect(cb.headers().location || "").not.toContain("evil.example");
  });

  test("next only ever leads to a page on this service", async () => {
    // its own client: the tests above used up many of this one's sign-ins
    const request = await newRequest.newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.13" } });
    for (const next of ["//evil.example/x", "/\t/evil.example/x", "/\n/evil.example/x", "/\\evil.example/x", "/\\/evil.example", "https://evil.example/"]) {
      const enc = encodeURIComponent(next);
      // where the finished login goes
      const res = await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=${enc}`, { maxRedirects: 0 });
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
    // their own client: the tests above used up many of this one's sign-ins
    const attacker = await newRequest.newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.12" } });
    const res = await attacker.get(`${svc.base}/auth/fediverse?start=${await startHere(attacker, svc.base)}&instance=${svc.mocks.mastodon}&next=/account`, { maxRedirects: 0 });
    expect(res.headers()["set-cookie"]).toMatch(/xs_login=[0-9a-f]{64}; Path=\/auth; HttpOnly; SameSite=Lax/);
    const authorize = await attacker.get(res.headers().location, { maxRedirects: 0 });
    const callback = authorize.headers().location;
    await attacker.dispose();
    const cb = await request.get(callback, { maxRedirects: 0 });
    expect(cb.headers()["set-cookie"]).toContain("another%20browser");
    expect(cb.headers()["set-cookie"] || "").not.toContain("xs_session");
    // the same for Delta Chat
    const other = await newRequest.newContext({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.12" } });
    const dc = await other.get(`${svc.base}/auth/deltachat?start=${await startHere(other, svc.base)}&next=/account`, { maxRedirects: 0 });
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
      const real = new URL((await probe.get(`${svc.base}/auth/fediverse?start=${await startHere(probe, svc.base)}&instance=${svc.mocks.mastodon}`, { maxRedirects: 0 })).headers().location);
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
        const page = await request.get(`${svc.base}/auth/fediverse?start=${await startHere(request, svc.base)}&instance=127.0.0.1:8205&next=/account`);
        expect(await page.text()).toContain("another server than the one you signed in with");
        expect(seen.some((s) => s.startsWith("/oauth/authorize"))).toBe(true);
        expect(seen.filter((s) => s.includes("code-"))).toEqual([]);
        expect((await request.get(`${svc.base}/api/me`)).status()).toBe(401);
      } finally { evil.close(); }
    });

    test("MiAuth logins never open the staff tools", async ({ request }) => {
      // an ordinary account signs in, but without a role even if it gets one later
      await svc.mocks.asMisskey({ username: "kai" });
      await request.get(`${svc.base}/auth/fediverse?start=${await startHere(request, svc.base)}&instance=${svc.mocks.misskey}&next=/account`);
      expect(await (await request.get(`${svc.base}/api/me`)).json()).toMatchObject({ identity: "fedi:@kai@127.0.0.1:8203", role: "user" });
      await request.post(`${svc.base}/logout`);
      // a reviewer is turned away
      await svc.mocks.asMisskey({ username: "rey" });
      const res = await request.get(`${svc.base}/auth/fediverse?start=${await startHere(request, svc.base)}&instance=${svc.mocks.misskey}&next=/review`);
      expect(await res.text()).toContain("can't use this kind of sign-in");
      expect((await request.get(`${svc.base}/api/submissions`)).status()).toBe(401);
    });

    test.describe("with fresh sign-in limits", () => {
    test.use({ extraHTTPHeaders: { "x-forwarded-for": "192.0.2.10" } });

    test("Delta Chat logins never open the staff tools", async ({ request }) => {
      // the bot's invite link can be passed on, so whoever scans it may not be the person at this browser
      await svc.mocks.asDeltaChat({ id: "C".repeat(40), username: "Rey on Delta Chat" });
      const res = await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=/review`);
      expect(await res.text()).toContain("can't use this kind of sign-in");
      expect((await request.get(`${svc.base}/api/submissions`)).status()).toBe(401);
      // from the store it's an ordinary store session, though the config (in another spelling) names the key
      const s = await request.get(`${svc.base}/auth/deltachat?return_to=${encodeURIComponent(`${store.base}/`)}&nonce=n1`, { maxRedirects: 0 });
      const cb = (await request.get(s.headers().location, { maxRedirects: 0 })).headers().location;
      const token = (await request.get(cb, { maxRedirects: 0 })).headers().location.match(/xs_token=([0-9a-f]+)/)[1];
      const me = await (await request.get(`${svc.base}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json();
      expect(me).toMatchObject({ identity: `dc:${"C".repeat(40)}`, role: "reviewer" });
      expect((await request.get(`${svc.base}/api/submissions`, { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
      await svc.mocks.asDeltaChat({ id: "8A1D2C3B4E5F60718293A4B5C6D7E8F901234567", username: "Simon" });
    });

    test("a Delta Chat login the bot confirmed in this browser opens the staff tools", async ({ request }) => {
      // the bot had the code from the chat typed into this browser, and says so in its answer
      await svc.mocks.asDeltaChat({ id: "C".repeat(40), username: "Rey on Delta Chat", confirmed: true });
      await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=/review`);
      expect((await request.get(`${svc.base}/api/submissions`)).status()).toBe(200);
      await request.post(`${svc.base}/logout`);
      // anything but exactly true is not a confirmation
      await svc.mocks.asDeltaChat({ confirmed: "true" });
      const res = await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=/review`);
      expect(await res.text()).toContain("can't use this kind of sign-in");
      await svc.mocks.asDeltaChat({ id: "8A1D2C3B4E5F60718293A4B5C6D7E8F901234567", username: "Simon", confirmed: null });
    });

    test("a Delta Chat code works only once", async ({ request }) => {
      // the owner signs in; the callback address (with the code) ends up somewhere others can read it
      const owner = await newRequest.newContext();
      const start = await owner.get(`${svc.base}/auth/deltachat?start=${await startHere(owner, svc.base)}&next=/account`, { maxRedirects: 0 });
      const cb = (await owner.get(start.headers().location, { maxRedirects: 0 })).headers().location;
      await owner.get(cb);
      expect((await (await owner.get(`${svc.base}/api/me`)).json()).name).toBe("Simon");
      await owner.dispose();
      // someone else starts a login and puts the old code into their own callback
      const code = new URL(cb).searchParams.get("code");
      const res = await request.get(`${svc.base}/auth/deltachat?start=${await startHere(request, svc.base)}&next=/account`, { maxRedirects: 0 });
      const state = new URL(res.headers().location).searchParams.get("state");
      const again = await request.get(`${svc.base}/auth/deltachat/callback?state=${state}&code=${code}`);
      expect(await again.text()).toContain("already used");
      expect((await request.get(`${svc.base}/api/me`)).status()).toBe(401);
    });

    test("a server that forgot our app gets a new registration", async ({ request }) => {
      // its own service: registrations per server are limited, and the tests above used them up
      const own = await startService({ port: 8206, mockPorts: { mastodon: 8207, misskey: 8208, loginbot: 8209 } });
      try {
        const signIn = async () => request.get(`${own.base}/auth/fediverse?start=${await startHere(request, own.base)}&instance=${own.mocks.mastodon}&next=/account`);
        const apps = async () => (await (await request.get(`http://${own.mocks.mastodon}/_stats`)).json()).apps;
        await signIn();
        expect(await apps()).toBe(1);
        await request.post(`${own.base}/logout`);
        await request.post(`http://${own.mocks.mastodon}/_forget`);
        expect(await (await signIn()).text()).toContain("forgot this store");
        // the next try registers again and works
        await signIn();
        expect((await (await request.get(`${own.base}/api/me`)).json()).identity).toBe("fedi:@ann@127.0.0.1:8207");
        expect(await apps()).toBe(2);
      } finally { await own.stop(); }
    });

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
