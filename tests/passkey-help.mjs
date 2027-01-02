// What the passkey specs share: a device with Chromium's virtual authenticator, and a few checks.
import { expect } from "@playwright/test";
import { axe } from "./axe.mjs";

/** A device with a screen lock. `off()` takes it away with its passkeys. */
export async function device(page, more = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...more };
  const { authenticatorId: id } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options });
  // answers that say the person wasn't checked
  const unchecked = () => cdp.send("WebAuthn.setResponseOverrideBits", { authenticatorId: id, isBadUV: true });
  return { unchecked, verified: (on) => cdp.send("WebAuthn.setUserVerified", { authenticatorId: id, isUserVerified: on }), off: () => cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: id }) };
}
export async function signInStore(page, svc, store, who) {
  await svc.mocks.asMastodon(who);
  await page.goto(`${store.base}/?beta=1#profile`);
  await page.evaluate(() => openSignIn());
  await page.fill("#si-instance", svc.mocks.mastodon);
  await page.click("#si-fedi button");
  await expect(page.locator("#signin-card")).toHaveClass(/signed-in/);
}
/** A password manager's window, like those of extensions: an element in the page, with "Save" to go on. A click next to it
    cancels. */
export const managerWindow = (page) => page.evaluate(() => {
  for (const f of ["create", "get"]) {
    const real = navigator.credentials[f].bind(navigator.credentials);
    navigator.credentials[f] = async (o) => {
      const w = document.createElement("div");
      w.id = "manager";
      w.style.cssText = "position:fixed;top:8px;right:8px;width:160px;padding:20px;background:#fff;z-index:2147483647";
      w.innerHTML = `<button type="button">Save</button>`;
      document.documentElement.append(w);
      const saved = await new Promise((done) => {
        w.firstChild.onclick = () => done(true);
        window.addEventListener("click", (e) => { if (!w.contains(e.target)) done(false); }, true);
      });
      w.remove();
      return saved ? real(o) : null;
    };
  }
});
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
