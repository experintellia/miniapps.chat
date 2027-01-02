// What the passkey specs share: a device with Chromium's virtual authenticator, and a few checks.
import { expect } from "@playwright/test";
import { axe } from "./axe.mjs";

/** A device with a screen lock. `off()` takes it away with its passkeys. */
export async function device(page, more = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...more };
  const { authenticatorId: id } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options });
  return { verified: (on) => cdp.send("WebAuthn.setUserVerified", { authenticatorId: id, isUserVerified: on }), off: () => cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: id }) };
}
export async function signInStore(page, svc, store, who) {
  await svc.mocks.asMastodon(who);
  await page.goto(`${store.base}/?beta=1#profile`);
  await page.evaluate(() => openSignIn());
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
}
/** The status of a request, without the page's own answer to a missing passkey. */
export const status = (page, url, method = "GET") => page.evaluate(([url, method]) => new Promise((done) => {
  const x = new XMLHttpRequest();
  x.open(method, url);
  x.setRequestHeader("x-xdcstore", "1");
  x.onload = () => done(x.status);
  x.send();
}), [url, method]);
/** Nothing wrong for axe, and nothing to scroll sideways. */
export async function fine(page) {
  expect(await axe(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}
