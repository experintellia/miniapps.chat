// Who manages which app: requests that wait for a reviewer, and every claim that counts. Names and notes are
// written by other people, so they only ever go into the page as text.
"use strict";

const $ = (s) => document.querySelector(s);
const main = $("#main");
let apps = {};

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
/** What to show instead of a browser's or a proxy's words. */
const trouble = (status) => (status ? "The store didn't answer properly. Please try again in a few minutes." : "Couldn't reach the store. Are you online?");
async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, { method, headers: { "x-xdcstore": "1", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }).catch(() => { throw new Error(trouble()); });
  if (res.status === 401) { location.href = "/login?next=/claims"; throw new Error("signed out"); }
  if (res.status === 403 && !res.headers.get("x-passkey")) throw new Error("Only reviewers can see this.");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || trouble(res.status));
  return data;
}
const PROOF = { profile: "Code in the description of", repository: "File in", reviewer: "Decided by a reviewer", submission: "Sent the app, submission" };
const who = (c) => `${c.name || "Unnamed account"} (${c.identity.replace(/^fedi:/, "").replace(/^dc:/, "Delta Chat ")})`;
const day = (t) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const https = (u) => (typeof u === "string" && u.startsWith("https://") ? u : null);
/** A question in the page's own dialog: resolves to true if the answer is yes. */
function sure(title, text, yes) {
  return new Promise((done) => {
    const d = el("dialog", { "aria-labelledby": "sure-title", onclose: () => { done(d.returnValue === "yes"); d.remove(); } },
      el("h2", { id: "sure-title" }, title), el("p", {}, text),
      el("form", { method: "dialog", class: "mactions" }, el("button", { class: "btn", value: "no" }, "Cancel"), el("button", { class: "btn danger", value: "yes" }, yes)));
    document.body.append(d);
    d.showModal();
  });
}
function title(id) {
  const a = apps[id] || {};
  return [a.icon ? el("img", { class: "app-icon-s", src: a.icon, alt: "", width: 40, height: 40 }) : el("span", { class: "app-icon-s blank", "aria-hidden": "true" }, (a.name || id)[0].toUpperCase()), a.name || id];
}
/** Does it, then draws the lists again; the error stays at the button's row. */
async function run(row, said, fn) {
  const err = row.querySelector(".warn");
  err.textContent = "";
  try { await fn(); await show(); $("#status").textContent = said; $("h1").focus(); } catch (e) { err.textContent = e.message; }
}
/** "github.com/ada" from a link to a repository. */
function accountOf(source) {
  const [, account] = /^https:\/\/([^/]+\/[^/]+)\/[^/]/.exec(source || "") || [];
  return account;
}
function request(r) {
  const [ic, name] = title(r.app_id);
  const card = el("article", { class: "card mcard" },
    el("div", { class: "mhead" }, ic, el("div", {}, el("h2", { class: "app" }, name), el("span", { class: "muted small" }, `${who(r)} · ${day(r.created_at)}`))),
    el("p", { class: "body" }, r.note),
    el("ul", { class: "facts small" }, [
      https(r.source) ? el("li", {}, "Source code: ", el("a", { href: r.source, target: "_blank", rel: "noopener" }, r.source.replace("https://", ""))) : el("li", {}, "The store knows no link to its source code."),
      r.taken_from_them ? el("li", { class: "bad" }, "A reviewer took this app away from this account before.")
        : r.taken_before ? el("li", { class: "bad" }, "A reviewer took this app away from somebody before, so nobody gets it without you.") : null,
      r.declined_before ? el("li", { class: "bad" }, "An earlier request of this account was declined.") : null,
      el("li", {}, r.managers.length ? `Managed now by ${r.managers.map(who).join(", ")}.` : "Nobody manages it now."),
      accountOf(r.source) ? el("li", {}, `With your yes, they can also set a website and a donation link for everything from ${accountOf(r.source)}.`) : null,
    ]), el("p", { class: "warn", role: "alert" }),
    el("div", { class: "mactions" },
      el("button", { class: "btn", onclick: () => run(card, "Declined", () => api(`/api/claims/requests/${r.id}`, { method: "POST", body: { grant: false } })) }, "Decline"),
      el("button", { class: "btn primary", onclick: () => run(card, "Accepted", () => api(`/api/claims/requests/${r.id}`, { method: "POST", body: { grant: true } })) }, "It's theirs")));
  return card;
}
function claim(c) {
  const [ic, name] = title(c.app_id);
  const row = el("li", { class: "person" }, ic, el("div", {}, el("b", {}, name), " ", c.proof === "submission" ? el("span", { class: "badge warn" }, "Not proven") : null, el("p", { class: "muted small" }, who(c)),
    el("p", { class: "muted small" }, `${PROOF[c.proof] || c.proof}${c.proof === "reviewer" && c.source ? " for" : ""} ${c.source.replace("https://", "")} · ${day(c.created_at)}`), el("p", { class: "warn", role: "alert" })),
  el("button", { class: "btn danger", "aria-label": `Take away ${name} from ${c.name || "this account"}`, onclick: async () => {
    if (!await sure(`Take ${name} away?`, `${c.name || "This account"} doesn't see its numbers anymore and can't send changes. From then on, nobody gets this app without a reviewer.`, "Take away")) return;
    run(row, "Taken away", () => api(`/api/claims/${c.user_id}/${encodeURIComponent(c.app_id)}`, { method: "DELETE" }));
  } }, "Take away"));
  return row;
}
// ---------- links on developers' pages ----------
/** A link in full, so nothing about it is hidden. */
const link = (label, u, now) => el("li", {}, `${label}: `, https(u) ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, u) : "none",
  now === undefined || now === u ? null : now ? ` (now ${now})` : u ? " (new)" : null);
const decideLinks = async (l, action, note = "") => {
  const left = l.accounts;
  while (left.length) { // what is done stays done when one fails, so trying again goes on from there
    await api("/api/claims/links", { method: "POST", body: { user_id: l.user_id, account: left[0], website: l.website, donate: l.donate, action, note } });
    left.shift();
  }
};
/** The same links that one person set for several accounts are one thing to look at. */
function together(links) {
  const all = new Map();
  for (const l of links) {
    const key = JSON.stringify([l.user_id, l.website, l.donate, l.now, l.proof]);
    if (all.has(key)) all.get(key).accounts.push(l.account); else all.set(key, { ...l, accounts: [l.account] });
  }
  return [...all.values()].map((l) => ({ ...l, account: l.accounts.join(", ") }));
}
function newLinks(l) {
  const id = `note-${l.user_id}-${l.account.replace(/[^a-z0-9]/g, "-")}`;
  const note = el("textarea", { id, rows: 2, maxlength: 500 });
  const card = el("article", { class: "card mcard links" },
    el("div", { class: "mhead" }, el("div", {}, el("h3", { class: "app" }, l.account), el("span", { class: "muted small" }, `${who(l)} · ${day(l.at)}`))),
    el("ul", { class: "facts small" }, link("Website", l.website, l.now?.website || ""), link("Donation link", l.donate, l.now?.donate || ""),
      el("li", {}, `${{ profile: "They showed with a code in the description that they own", reviewer: "A reviewer confirmed that they own" }[l.proof] || "They don't manage apps anymore from"} ${l.account}.`)),
    el("label", { for: id }, "What is wrong with them? (only if you decline)"), note,
    el("p", { class: "warn", role: "alert" }),
    el("div", { class: "mactions" },
      el("button", { class: "btn", onclick: () => run(card, "Declined", () => decideLinks(l, "decline", note.value)) }, "Decline"),
      el("button", { class: "btn primary", onclick: () => run(card, "Accepted", () => decideLinks(l, "accept")) }, "Accept")));
  return card;
}
function publicLinks(l) {
  const row = el("li", { class: "person" }, el("div", {}, el("b", {}, l.account), el("p", { class: "muted small" }, `${who(l)} · ${day(l.at)}`),
    el("ul", { class: "facts small" }, l.website ? link("Website", l.website) : null, l.donate ? link("Donation link", l.donate) : null), el("p", { class: "warn", role: "alert" })),
  el("button", { class: "btn danger", "aria-label": `Remove the links of ${l.account}`, onclick: async () => {
    if (!await sure(`Remove the links of ${l.account}?`, "They disappear from the store within a few minutes. The developer sees that, and can send new ones.", "Remove")) return;
    run(row, "Removed", () => decideLinks(l, "remove"));
  } }, "Remove"));
  return row;
}
async function show() {
  const { requests, claims, links } = await api("/api/claims");
  main.replaceChildren(el("h1", { tabindex: "-1" }, "Claims"),
    el("p", { class: "muted intro" }, "Who manages which app. They see its numbers and can send changes of its store page, which you review like any other."),
    ...(requests.length ? requests.map(request) : links.waiting.length ? [] : [el("p", { class: "muted empty" }, "Nobody is waiting for an answer.")]),
    ...(links.waiting.length ? [el("h2", { class: "sub" }, "New links"), el("p", { class: "muted intro" }, "For developers' pages in the store. Open them and look: are they really about this developer, and is the donation page theirs?"), ...together(links.waiting).map(newLinks)] : []),
    ...(links.public.length ? [el("h2", { class: "sub" }, "Links in the store"), el("ul", { class: "card rows" }, together(links.public).map(publicLinks))] : []),
    ...(claims.length ? [el("h2", { class: "sub" }, "Managed apps"), el("ul", { class: "card rows" }, claims.map(claim))] : []));
}
(async () => {
  const [me, known] = await Promise.all([api("/api/me"), api("/api/moderation/apps").catch(() => ({}))]);
  $("#me").textContent = `${me.name || "Unnamed account"} · ${me.role}`;
  apps = known.apps || {};
  await show();
})().catch((e) => { if (e.message !== "signed out") main.replaceChildren(el("h1", {}, "Claims"), el("p", { class: "empty" }, e.message)); });
