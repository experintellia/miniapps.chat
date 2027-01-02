// "Sign in with a passkey" on /login and /auth/passkey. data-next: where to go then. data-auto: ask right away.
"use strict";

(() => {
  const b = document.querySelector("#use-passkey"), err = document.querySelector("#passkey-error");
  async function signIn(asked) {
    b.disabled = true;
    err.hidden = true;
    try { location.href = await passkeys.signIn(b.dataset.next); } catch (e) {
      // not when the browser only wants a tap first, or there is no passkey: the button says enough
      if (asked || e.status) { err.textContent = e.message; err.hidden = false; }
      b.disabled = false;
    }
  }
  b.addEventListener("click", () => signIn(true));
  if ("auto" in b.dataset) signIn(false);
  // back from the next page, which some browsers show as it was left
  addEventListener("pageshow", (e) => { if (e.persisted) b.disabled = false; });
})();
