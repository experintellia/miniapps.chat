// /passkey: adding, seeing and removing passkeys, and for the team using one to get to their pages (?next=…).
"use strict";

const main = document.querySelector("#main");
const params = new URLSearchParams(location.search);
// only ever a page of this service
const next = (() => {
  try {
    const u = new URL(params.get("next") || "", location.origin);
    return params.get("next")?.startsWith("/") && u.origin === location.origin ? u.pathname + u.search + location.hash : null; // browsers keep the #… through a redirect
  } catch { return null; }
})();
let state, recovered = false; // with the backup code, just now

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}
const say = (t) => { document.querySelector("#status").textContent = t; };
async function api(path, method = "GET", body) {
  const res = await fetch(path, { method, headers: { "x-xdcstore": "1", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) })
    .catch(() => { throw new Error("Couldn't reach the store. Are you online?"); });
  if (res.status === 401) { signInAgain(); return new Promise(() => {}); }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "That didn't work. Please try again."), { status: res.status, data });
  return data;
}
/** A full sign-in, then back here. `lost`: to go on with the backup code. */
function signInAgain(lost) {
  const q = new URLSearchParams({ ...(next && { next }), ...(lost && { lost: "1" }) });
  location.href = `/login?next=${encodeURIComponent(`/passkey${q.size ? `?${q}` : ""}`)}`;
}
/** A button that shows below itself what went wrong. */
function button(label, cls, fn) {
  const err = el("p", { class: "err", role: "alert", hidden: true });
  const b = el("button", { type: "button", class: `btn ${cls}`, onclick: async () => {
    b.disabled = true;
    err.hidden = true;
    try { await fn(); } catch (e) {
      // the sign-in got too old while this page was open: show what to do now
      if (e.data?.sign_in || e.data?.passkey === "add") return load();
      err.textContent = e.message;
      err.hidden = false;
    }
    b.disabled = false;
  } }, label);
  return [b, err];
}
function show(title, text, ...kids) {
  const h = el("h1", { tabindex: "-1" }, title);
  const again = !!main.querySelector("h1");
  main.replaceChildren(h, text && el("p", { class: "muted" }, text), ...kids.flat().filter(Boolean));
  if (again) h.focus();
}
const go = () => location.replace(next || (!state.team ? "/passkey" : state.role === "reviewer" ? "/review" : "/moderate"));
const date = (t) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

async function load() {
  try { state = await api("/api/passkeys"); } catch (e) { return show("Passkeys", e.message); }
  if (!state.works) return show("Passkeys don't work here yet", !state.team ? "This server's address can't have passkeys." : "The team pages stay closed until this server has an https address. Whoever runs the server finds the details in its log.");
  if (!state.team) return state.passkeys.length ? manage() : offer();
  // ones from before the role don't open the team pages by themselves
  if (!state.passkeys.some((k) => k.team)) return first();
  if (params.get("lost") && !state.open) return lost();
  if (!state.open) return ask();
  if (next) return go();
  manage();
}

function first() {
  const why = el("p", {}, "A passkey is your fingerprint, face or screen lock, or a security key. Nobody can review or moderate with your sign-in alone.");
  if (!state.just_signed_in) {
    return show("Add a passkey", "Reviewing and moderating need a passkey from now on.",
      el("section", { class: "auth-card" }, why, el("p", { class: "fine" }, "To be sure it's you, sign in once more with Delta Chat or your Fediverse server. You do this only the first time."),
        button("Sign in again", "primary big", () => signInAgain())));
  }
  show("Add a passkey", "Reviewing and moderating need a passkey from now on.",
    el("section", { class: "auth-card" }, why, button("Add passkey", "primary big", add)),
    state.passkeys.length ? el("section", { class: "auth-card" }, el("p", {}, el("b", {}, "You already have passkeys"), el("br"), "They only sign you in so far. Use one of them here, and it also opens the team pages. Remove the ones you don't know."),
      el("ul", { class: "keys" }, state.passkeys.map(row)), button("Use one of these", "big", async () => {
        const { backup_code: code } = await passkeys.confirm();
        if (code) return backup(code);
        await load();
      })) : null);
}
/** The same for everyone who doesn't help run the store. */
function offer() {
  const why = el("p", {}, "A passkey is your fingerprint, face or screen lock, or a security key. Then you don't need Delta Chat or your Fediverse server to sign in. That way keeps working too.");
  if (state.never) {
    return show("Passkeys", "Your kind of Fediverse server can't confirm safely enough that it's you, so you can't add a passkey. Please keep signing in as before.");
  }
  if (!state.just_signed_in) {
    return show("Add a passkey", "Sign in with one tap next time.",
      el("section", { class: "auth-card" }, why, el("p", { class: "fine" }, "To be sure it's you, sign in once more with Delta Chat or your Fediverse server."), button("Sign in again", "primary big", () => signInAgain())));
  }
  show("Add a passkey", "Sign in with one tap next time.", el("section", { class: "auth-card" }, why, button("Add passkey", "primary big", add)));
}
async function add() {
  const added = await passkeys.add();
  if (!added) return; // cancelled
  const { backup_code: code } = added;
  if (code) return backup(code);
  await load();
  say("Passkey added.");
}
function backup(code) {
  const id = el("code", { class: "identity", id: "backup" }, code);
  const copy = button("Copy", "", async () => {
    try { await navigator.clipboard.writeText(code); say("Copied."); copy[0].textContent = "Copied"; } catch { getSelection().selectAllChildren(id); }
  });
  show("Keep this backup code", "If you lose your passkey, you can add a new one with it. It works once.",
    el("section", { class: "auth-card" }, id, copy, el("p", { class: "fine" }, "You won't see it again. Keep it in a password manager or on paper, and give it to nobody."),
      recovered ? el("p", { class: "fine" }, "Your lost passkey still counts. Remove it under “Passkeys” at the top of the team pages.") : null,
      button("I saved it", "primary big", () => (next ? go() : load()))));
}
function ask() {
  show("Confirm it's you", "Reviewing and moderating need your passkey. It then counts for 12 hours.",
    el("section", { class: "auth-card" }, button("Use passkey", "primary big", async () => { await passkeys.confirm(); await load(); })),
    el("p", { class: "fine after" }, "Your passkey is on another phone? Choose that in your browser's window and scan the QR code. ",
      el("button", { type: "button", class: "link inline", onclick: lost }, "I lost my passkey")));
}
function lost() {
  if (!state.just_signed_in) {
    return show("Lost your passkey?", "You can add a new one with your backup code.",
      el("section", { class: "auth-card" }, el("p", {}, "First sign in once more, then type the code."), button("Sign in again", "primary big", () => signInAgain(true))),
      noCode());
  }
  const input = el("input", { id: "code", autocomplete: "off", autocapitalize: "off", spellcheck: "false", required: true });
  const [send, err] = button("Continue", "primary big", async () => {
    await api("/api/passkeys/backup/use", "POST", { code: input.value });
    recovered = true;
    show("Add a new passkey", "The backup code is used up. You get a new one with the new passkey.",
      el("section", { class: "auth-card" }, button("Add passkey", "primary big", add)));
  });
  show("Lost your passkey?", "Type the backup code you got with your first passkey.",
    el("form", { class: "auth-card", onsubmit: (e) => { e.preventDefault(); send.click(); } }, el("label", { for: "code" }, "Backup code"), input, send, err), noCode());
}
const noCode = () => el("p", { class: "fine after" }, "No backup code either? Whoever runs the server can reset your passkeys.");

/** A passkey in a list, with its buttons to rename and remove it. */
function row(k) {
  const last = k.team && state.passkeys.filter((x) => x.team).length === 1;
  const [b, err] = button("Remove", "danger", async () => {
    await api(`/api/passkeys/${k.id}`, "DELETE");
    await load();
    say("Passkey removed.");
  });
  b.setAttribute("aria-label", `Remove: ${k.name}`);
  const li = el("li", {}, el("div", {}, el("b", {}, k.name), el("p", { class: "fine" }, `Added ${date(k.created_at)}, last used ${date(k.used_at || k.created_at)}`),
    k.alone ? null : el("p", { class: "fine" }, "May not work for signing in by itself. To change that, add it once more, then remove this one."),
    state.team && !k.team ? el("p", { class: "fine" }, "From before your role. It doesn't open the team pages.") : null,
    el("button", { type: "button", class: "link inline rename", "aria-label": `Rename: ${k.name}`, onclick: () => rename(k, li) }, "Rename"), err), last && state.team ? null : b);
  return li;
}
/** The name in a field, in place of its row. */
function rename(k, li) {
  const field = el("input", { value: k.name, maxlength: 60, required: true, autocomplete: "off", "aria-label": "Name of this passkey" });
  const back = () => { const r = row(k); form.replaceWith(r); r.querySelector(".rename").focus(); };
  const [save, err] = button("Save", "primary", async () => {
    const name = field.value.trim();
    if (!name) { field.focus(); throw new Error("Please type a name."); }
    if (name !== k.name) k.name = (await api(`/api/passkeys/${k.id}`, "PUT", { name })).name;
    back();
    say("Name saved.");
  });
  const form = el("li", { class: "renaming" }, field, save, el("button", { type: "button", class: "btn", onclick: back }, "Cancel"), err);
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) save.click();
    if (e.key === "Escape") back();
  });
  li.replaceWith(form);
  field.select();
}

function manage() {
  const last = state.passkeys.filter((k) => k.team).length === 1;
  const gone = el("details", { class: "fine after" }, el("summary", {}, "Delete my account"),
    el("p", {}, "This deletes your account with its ratings, reviews, favourites and passkeys, here and in the store. It can't be undone."),
    button("Delete my account", "danger", async () => {
      await api("/api/me", "DELETE");
      location.href = "/login";
    }));
  if (!state.team) {
    const may = state.can_add ? null : el("p", { class: "fine after" }, "Changes need one of your passkeys. Lost them, or you don't know one of them? ",
      el("button", { type: "button", class: "link inline", onclick: () => signInAgain() }, "Sign in again"), " with Delta Chat or your Fediverse server, then you can remove it.");
    return show("Passkeys", "For signing in to the store with one tap.",
      el("section", { class: "auth-card" }, el("ul", { class: "keys" }, state.passkeys.map(row)), button("Add another passkey", "primary big", add)),
      el("p", { class: "fine after" }, "Removing a passkey signs you out in all your other browsers and devices. Delta Chat or your Fediverse account still works for signing in."), may);
  }
  show("Passkeys", "For signing in, and for reviewing and moderating. Removing one signs you out in all your other browsers and devices.",
    last ? el("p", { class: "notice" }, "Add a second passkey on another device, so you can still get in if you lose this one.") : null,
    el("section", { class: "auth-card" }, el("ul", { class: "keys" }, state.passkeys.map(row)), button("Add another passkey", "primary big", add)),
    el("section", { class: "auth-card" }, el("p", {}, el("b", {}, "Backup code"), el("br"), state.backup ? "You have one. A new one replaces it." : "You have none at the moment."),
      button("Make a new code", "big", async () => backup((await api("/api/passkeys/backup", "POST")).backup_code))),
    gone);
}
load();
