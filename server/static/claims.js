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
  if (res.status === 403) throw new Error("Only reviewers can see this.");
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
    ]), el("p", { class: "warn", role: "alert" }),
    el("div", { class: "mactions" },
      el("button", { class: "btn", onclick: () => run(card, "Declined", () => api(`/api/claims/requests/${r.id}`, { method: "POST", body: { grant: false } })) }, "Decline"),
      el("button", { class: "btn primary", onclick: () => run(card, "Accepted", () => api(`/api/claims/requests/${r.id}`, { method: "POST", body: { grant: true } })) }, "It's theirs")));
  return card;
}
function claim(c) {
  const [ic, name] = title(c.app_id);
  const row = el("li", { class: "person" }, ic, el("div", {}, el("b", {}, name), " ", c.proof === "submission" ? el("span", { class: "badge warn" }, "Not proven") : null, el("p", { class: "muted small" }, who(c)),
    el("p", { class: "muted small" }, `${PROOF[c.proof] || c.proof} ${c.source.replace("https://", "")} · ${day(c.created_at)}`), el("p", { class: "warn", role: "alert" })),
  el("button", { class: "btn danger", "aria-label": `Take ${name} away from ${c.name || "this account"}`, onclick: async () => {
    if (!await sure(`Take ${name} away?`, `${c.name || "This account"} doesn't see its numbers anymore and can't send changes. From then on, nobody gets this app without a reviewer.`, "Take away")) return;
    run(row, "Taken away", () => api(`/api/claims/${c.user_id}/${encodeURIComponent(c.app_id)}`, { method: "DELETE" }));
  } }, "Take away"));
  return row;
}
async function show() {
  const { requests, claims } = await api("/api/claims");
  main.replaceChildren(el("h1", { tabindex: "-1" }, "Claims"),
    el("p", { class: "muted intro" }, "Who manages which app. They see its numbers and can send changes of its store page, which you review like any other."),
    ...(requests.length ? requests.map(request) : [el("p", { class: "muted empty" }, "Nobody is waiting for an answer.")]),
    ...(claims.length ? [el("h2", { class: "sub" }, "Managed apps"), el("ul", { class: "card rows" }, claims.map(claim))] : []));
}
(async () => {
  const [me, known] = await Promise.all([api("/api/me"), api("/api/moderation/apps").catch(() => ({}))]);
  $("#me").textContent = `${me.name || "Unnamed account"} · ${me.role}`;
  apps = known.apps || {};
  await show();
})().catch((e) => { if (e.message !== "signed out") main.replaceChildren(el("h1", {}, "Claims"), el("p", { class: "empty" }, e.message)); });
