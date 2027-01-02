// Passkeys: signing in, adding one, and using one on the team pages. A request that needs a passkey (again) is answered with the header x-passkey: then this
// asks for it right there and sends the request once more, so nothing somebody typed is lost.
"use strict";

const passkeys = (() => {
  const send = window.fetch.bind(window);
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const text = (b) => (b ? btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : undefined);

  async function post(path, body) {
    const res = await send(path, { method: "POST", headers: { "x-xdcstore": "1", "content-type": "application/json" }, body: body && JSON.stringify(body) })
      .catch(() => { throw new Error("Couldn't reach the store. Are you online?"); });
    const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "That didn't work. Please try again."), { status: res.status, data });
    return data;
  }
  /** Password managers put their window into the page. While one of our dialogs is open as a modal one, nothing else on
      the page takes clicks, so their "Save" would do nothing, or count as a click next to the window, which cancels.
      So our dialogs step back while `ask` runs: still there, but not modal. */
  async function besides(ask) {
    const open = [...document.querySelectorAll("dialog:modal")], focus = document.activeElement;
    if (!open.length) return ask();
    // closing is the only way from modal to not modal and back; nobody should hear of it
    const close = (d) => { d.addEventListener("close", (e) => e.stopImmediatePropagation(), { capture: true, once: true }); d.close(); };
    const rest = [...document.querySelectorAll("main, header")].filter((x) => !x.inert && !open.some((d) => x.contains(d)));
    for (const d of open) { close(d); d.classList.add("besides"); d.show(); }
    for (const x of rest) x.inert = true;
    try { return await ask(); } finally {
      for (const x of rest) x.inert = false;
      for (const d of open) {
        d.classList.remove("besides");
        if (d.open) { close(d); d.showModal(); }
      }
      if (focus?.isConnected) focus.focus();
    }
  }
  /** The browser's own dialog, or the one of a password manager. Their errors say nothing useful to people. Password
      managers put themselves in front of the browser, and when they fail some answer with nothing, or only a part:
      `parts` are the ones needed. */
  async function device(ask, parts) {
    if (!window.PublicKeyCredential) throw new Error("This browser can't use passkeys. Please try another one.");
    let c;
    try { c = await besides(ask); } catch (e) {
      if (e?.name === "InvalidStateError") throw new Error("This device already has a passkey for your account.");
      throw new Error("No passkey was used. Please try again.");
    }
    if (!c?.id || !c.rawId || !parts.every((p) => c.response?.[p])) {
      throw new Error("Your password manager didn't give us a passkey. Try again, or close its window and use this device or a security key instead.");
    }
    return c;
  }
  /** Uses a passkey of this account; throws if that didn't work out. Resolves to { backup_code } like add() */
  async function confirm() {
    const { publicKey: q } = await post("/api/passkeys/confirm");
    q.challenge = bytes(q.challenge);
    for (const c of q.allowCredentials) c.id = bytes(c.id);
    return post("/api/passkeys/confirm/finish", await get(q));
  }
  /** The answer of a passkey to the question `q`. */
  async function get(q) {
    const c = await device(() => navigator.credentials.get({ publicKey: q }), ["authenticatorData", "clientDataJSON", "signature"]);
    const r = c.response;
    return { id: c.id, rawId: text(c.rawId), type: "public-key", extensions: {},
      response: { authenticatorData: text(r.authenticatorData), clientDataJSON: text(r.clientDataJSON), signature: text(r.signature), userHandle: text(r.userHandle) } };
  }
  /** Signs in with a passkey alone. Resolves to the address to go to. */
  async function signIn(next) {
    const { publicKey: q } = await post("/api/passkeys/signin");
    q.challenge = bytes(q.challenge);
    return (await post("/api/passkeys/signin/finish", { next, credential: await get(q) })).url;
  }
  /** Makes a passkey. Resolves to { backup_code }, or to null if the person cancels our own dialog */
  async function add() {
    const ask = async () => (await post("/api/passkeys/add")).publicKey;
    let q;
    try { q = await ask(); } catch (e) {
      if (e.data?.passkey === "sign-in") { await signInFirst(); return null; }
      if (e.data?.passkey !== "confirm") throw e;
      // the last time was too long ago: first the one they have, then the new one. Some browsers only ask again after
      // another tap, so there is a button for that
      if (!(await dialog("Changing your passkeys needs one you already have."))) return null;
      // a new question for each tap: one can't be used twice, and it gets too old after a few minutes
      return step("Now the new passkey", "Your browser asks where to save it.", "Add passkey", async () => create(await ask()));
    }
    return create(q);
  }
  async function create(q) {
    q.challenge = bytes(q.challenge);
    q.user.id = bytes(q.user.id);
    for (const c of q.excludeCredentials || []) c.id = bytes(c.id);
    const c = await device(() => navigator.credentials.create({ publicKey: q }), ["attestationObject", "clientDataJSON"]);
    let alone = null; // whether the device can offer it without knowing whose it is, if the browser tells
    try { alone = c.getClientExtensionResults().credProps.rk ?? null; } catch {}
    return post("/api/passkeys/add/finish", { name: here(), alone, credential: { id: c.id, rawId: text(c.rawId), type: "public-key", extensions: {},
      response: { attestationObject: text(c.response.attestationObject), clientDataJSON: text(c.response.clientDataJSON) } } });
  }
  /** What the passkey is called in the list: where it was made. */
  function here() {
    const ua = navigator.userAgent;
    const os = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/CrOS/, "Chromebook"], [/Mac OS X/, "Mac"], [/Windows/, "Windows"], [/Linux/, "Linux"]].find(([r]) => r.test(ua));
    return `Made on ${os ? os[1] : "an unknown device"}`;
  }

  /** A dialog with one thing to do. Resolves to what `act` resolves to, or to null if the person cancels. */
  function step(title, body, label, act) {
    return new Promise((done) => {
      const d = document.createElement("dialog");
      d.setAttribute("aria-labelledby", "pk-title");
      d.setAttribute("aria-describedby", "pk-text");
      d.innerHTML = `<h2 id="pk-title"></h2><p id="pk-text"></p>
        <p class="err" role="alert" hidden></p><div class="mactions"><button type="button" class="btn">Cancel</button><button type="button" class="btn primary"></button></div>`;
      d.querySelector("h2").textContent = title;
      d.querySelector("p").textContent = body;
      const [cancel, use] = d.querySelectorAll("button"), err = d.querySelector(".err");
      use.textContent = label;
      let result = null;
      cancel.onclick = () => d.close();
      use.onclick = async () => {
        use.disabled = true;
        err.hidden = true;
        try { result = await act(); d.close(); } catch (e) {
          if (e.status === 401) { location.reload(); return; }
          err.textContent = e.message;
          err.hidden = false;
        }
        use.disabled = false;
        use.focus(); // not on Cancel, for whoever tries again with Enter
      };
      d.onclose = () => { d.remove(); done(result); };
      document.body.append(d);
      d.showModal();
      use.focus();
    });
  }
  let open = null; // one dialog, also when several requests need it at once
  /** Resolves to true once a passkey was used, to false if the person cancels. */
  function dialog(why = "This needs your passkey. What you typed stays here.") {
    open ??= step("Confirm it's you", why, "Use passkey", confirm).then((r) => { open = null; return !!r; });
    return open;
  }
  /** Their passkey works, but the device didn't check who it is, and this needs more. Goes away to sign in, or the
      person cancels. */
  function signInFirst() {
    return step("Sign in again first", "Your passkey didn't check that it's you (with a PIN, fingerprint or screen lock). So that nobody can take over your account, this also needs a new sign-in with Delta Chat or your Fediverse server.",
      "Sign in again", () => { location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; return new Promise(() => {}); });
  }
  window.fetch = async (what, init) => {
    const res = await send(what, init);
    const need = res.headers.get("x-passkey");
    if (need === "add") location.href = `/passkey?next=${encodeURIComponent(location.pathname + location.search)}`;
    if (need === "sign-in") await signInFirst();
    return need === "confirm" && (await dialog()) ? send(what, init) : res;
  };
  return { confirm, add, signIn };
})();
