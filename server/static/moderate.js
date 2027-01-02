// Moderation UI. Reviews, names and handles are written by other people, so they only ever go into
// the page as text, never as HTML.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const main = $("#main");
const SITE = document.title.split(" · ").slice(1).join(" · "); // the store's name, as the server put it into the title
let me = null, store = null, reasons = [], alone = false, apps = {};
let tab = location.hash.slice(1) || "waiting";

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
async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json", "x-xdcstore": "1" }, body: JSON.stringify(body),
  });
  if (res.status === 401) { location.href = "/login?next=/moderate"; throw new Error("signed out"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}
/** A short message at the bottom. Errors stay until they are dismissed. */
function toast(text, { error = false } = {}) {
  for (const old of document.querySelectorAll(".toast")) old.remove();
  const from = document.activeElement; // gets the focus back
  const t = el("div", { class: "toast" }, text, error ? el("button", { onclick: () => { t.remove(); if (from?.isConnected) from.focus(); } }, "Dismiss") : null);
  document.body.append(t);
  if (!error) setTimeout(() => t.remove(), 4000);
  say(text);
}
const failed = (e) => toast(e.message, { error: true });
/** Tells screen readers about something that only changed visually. */
function say(text) {
  $("#status").textContent = "";
  setTimeout(() => { $("#status").textContent = text; }, 50);
}
/** Arrow keys, Home and End move between the tabs of a tab list; only the open one is a Tab stop. */
function tabKeys(bar) {
  bar.addEventListener("keydown", (e) => {
    const all = [...bar.querySelectorAll('[role="tab"]')], i = all.indexOf(e.target);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    const tab = all[(to + all.length) % all.length];
    tab.focus();
    tab.click();
  });
}

const REASON = { spam: "Spam or advertising", "off-topic": "Not about the app", abusive: "Abusive or hateful",
  "personal-data": "Personal data", other: "Other" };
const DAY = 86400;
function ago(t) {
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < DAY) return `${Math.round(s / 3600)} h ago`;
  if (s < 60 * DAY) return s < 1.5 * DAY ? "yesterday" : `${Math.round(s / DAY)} days ago`;
  return new Date(t * 1000).toLocaleDateString();
}
function age(t) {
  if (t == null) return null;
  const d = (Date.now() / 1000 - t) / DAY;
  if (d < 1) return "made today";
  if (d < 60) return `${Math.round(d)} days old`;
  if (d < 730) return `${Math.round(d / 30)} months old`;
  return `${Math.round(d / 365)} years old`;
}
const stars = (n) => el("span", { class: "mstars", role: "img", "aria-label": n ? `${n} of 5 stars` : "no rating" }, "★".repeat(n || 0), el("i", {}, "★".repeat(5 - (n || 0))));
// an account without a name (a Delta Chat profile without one); never a piece of its key
const nameOf = (u) => u.name || "Unnamed account";
// the Fediverse handle, or for Delta Chat the start of the key (moderators only; never published)
const handleOf = (identity) => identity.startsWith("fedi:") ? identity.slice(5) : identity.startsWith("dc:") ? `key ${identity.slice(3, 11)}…` : "";

const serverOf = (instance) => (instance === "deltachat" ? "Delta Chat" : instance);
const appName = (id) => apps[id]?.name || id;
/** The app's icon from the store, or its first letter while there is none. */
function appIcon(id) {
  const letter = () => el("span", { class: "app-icon-s blank", "aria-hidden": "true" }, appName(id)[0].toUpperCase());
  if (!apps[id]?.icon) return letter();
  const img = el("img", { class: "app-icon-s", src: apps[id].icon, alt: "", width: 40, height: 40, loading: "lazy" });
  img.addEventListener("error", () => img.replaceWith(letter()));
  return img;
}
const symbol = (d) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(s.namespaceURI, "path");
  p.setAttribute("d", d);
  s.append(p);
  return s;
};
// Material Icons (rounded) by Google, Apache License 2.0
const FLAG = "m14.4 6-.24-1.2c-.09-.46-.5-.8-.98-.8H6c-.55 0-1 .45-1 1v15c0 .55.45 1 1 1s1-.45 1-1v-6h5.6l.24 1.2c.09.47.5.8.98.8H19c.55 0 1-.45 1-1V7c0-.55-.45-1-1-1h-4.6z";
const PEN = "M3 17.46v3.04c0 .28.22.5.5.5h3.04c.13 0 .26-.05.35-.15L17.81 9.94l-3.75-3.75L3.15 17.1c-.1.1-.15.22-.15.36zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z";

// ---------- reviews ----------
const times = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// What deserves a closer look before deciding. Hints only, for moderators only: nothing is decided by them.
/** ... in one review's text, also compared with other reviews. */
function textWarnings(r) {
  const t = r.body, s = r.signals || {};
  const email = /[^\s@]+@[^\s@]+\.[a-z]{2,}/gi;
  return [
    /https?:\/\/|\bwww\.|\b[a-z0-9-]{2,}\.(com|net|org|info|biz|shop|store|online|site|xyz|top|club|live|link|io|co|me|ly|gg|ru|cn|de|eu|uk)\b/i.test(t.replace(email, " ")) && "Has a link",
    t.search(email) >= 0 && "Has an email address",
    /\+?\d[\d ()/-]{7,}\d/.test(t) && "Has a long number",
    s.same_text_own && `Same text in ${times(s.same_text_own, "other review")} by them`,
    s.same_text_people && `Same text from ${times(s.same_text_people, "other person", "other people")}`,
  ].filter(Boolean);
}
/** ... about who wrote it. */
function authorWarnings(r) {
  const a = r.author, s = r.signals || {};
  return [
    a.name_warning && "Name looks official",
    a.account_created_at != null && Date.now() / 1000 - a.account_created_at < 30 * DAY && `Account ${age(a.account_created_at)}`,
    a.post_count != null && a.post_count < 5 && (a.post_count ? `Only ${times(a.post_count, "post")}` : "No posts"),
    s.server_new_accounts && `${s.server_new_accounts} new accounts from ${serverOf(a.instance)}`,
    a.rejected && `${a.rejected} of ${a.reviews} reviews not published`,
  ].filter(Boolean);
}
const warningList = (warn) => (warn.length ? el("ul", { class: "warnings", "aria-label": "Look closer" }, ...[...new Set(warn)].map((w) => el("li", {}, w))) : null);
function authorFacts(a) {
  const facts = [
    // a chosen name (or Anonymous): the account behind it, which only moderators see
    a.account_name !== a.name ? (a.account_name ? `account name: ${a.account_name}` : "account has no name") : null,
    a.instance === "deltachat" ? "Delta Chat (no account age)" : null,
    age(a.account_created_at) ? `account ${age(a.account_created_at)}` : null,
    a.post_count != null ? `${a.post_count} post${a.post_count === 1 ? "" : "s"}` : null,
    a.reviews <= 1 ? "first review" : `${a.reviews} reviews, ${a.approved} published`,
    a.helpful_given ? `gave ${a.helpful_given} helpful vote${a.helpful_given === 1 ? "" : "s"}` : null,
  ];
  return el("p", { class: "muted facts" }, facts.filter(Boolean).join(" · "));
}
const authorLine = (a) => el("div", { class: "author" }, el("p", {}, el("b", {}, a.name), " ", el("span", { class: "muted" }, handleOf(a.identity))), authorFacts(a));
// only where a list mixes them: everything in Waiting waits, everything in Reported is published
function statusBadge(r) {
  if (tab !== "decided") return null;
  if (r.status === "approved") return el("span", { class: "badge ok" }, "Published");
  return el("span", { class: "badge error" }, "Not published");
}
// What changed from the published version to the edit, word by word (<del> and <ins>). review.css says
// which is which for screen readers.
function changes(from, to) {
  const a = from.split(/(\s+)/), b = to.split(/(\s+)/);
  if (a.length * b.length > 250000) return [el("del", {}, from), el("ins", {}, to)];
  const n = b.length, L = Array.from({ length: a.length + 1 }, () => new Uint16Array(n + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0, same = "", gone = "", added = "";
  // words changed in a row stay together: first what goes, then what comes, not word by word in turn
  const flush = () => {
    const end = /\s$/.test(gone) && /\s$/.test(added) ? added.match(/\s+$/)[0] : "";
    if (same) out.push(el("span", {}, same));
    if (gone.trim()) out.push(el("del", {}, end ? gone.trimEnd() : gone));
    if (gone.trim() && added.trim()) out.push(" ");
    if (added.trim()) out.push(el("ins", {}, end ? added.trimEnd() : added));
    if (end) out.push(end);
    same = gone = added = "";
  };
  while (i < a.length || j < n) {
    if (i < a.length && j < n && a[i] === b[j]) {
      if (!a[i].trim() && (gone || added)) { gone += a[i]; added += a[i]; } // a space between two changed words
      else { if (gone || added) flush(); same += a[i]; }
      i++; j++;
    } else if (j < n && (i === a.length || L[i][j + 1] >= L[i + 1][j])) added += b[j++];
    else gone += a[i++];
  }
  flush();
  return out;
}
/** The edit with its changes marked. When little of the old text is left, both versions one after the other. */
function editView(from, to) {
  const diff = changes(from, to);
  const kept = diff.filter((n) => n.tagName === "SPAN").reduce((n, x) => n + x.textContent.trim().length, 0);
  if (kept * 3 >= Math.min(from.length, to.length)) return el("p", { class: "body changes", role: "group", "aria-label": "Changes from the published version" }, ...diff);
  return el("div", { class: "versions" },
    el("section", {}, el("h3", {}, "In the store now"), el("p", { class: "body" }, from)),
    el("section", { class: "new" }, el("h3", {}, "The edit"), el("p", { class: "body" }, to)));
}
/** The step after "Don't publish…" or "Reject all…": a reason, a note, and the button that does it. Rejecting is its
 * own step, so the reasons can't be read as reasons for publishing. */
function rejectForm({ key, legend, label, describedby, reason, note, cancel, submit }) {
  const why = el("p", { class: "why-error", role: "alert", id: `why-error-${key}` });
  const list = el("div", { class: "reasons", role: "radiogroup", "aria-label": "Reason", "aria-describedby": why.id, onchange: () => { why.textContent = ""; } },
    ...reasons.map((x) => el("label", { class: "reason" }, el("input", { type: "radio", name: `why-${key}`, value: x, checked: reason === x || null }), REASON[x] || x)));
  const text = el("textarea", { placeholder: "Note to the author (optional)", maxlength: "500", rows: "2", "aria-label": "Note to the author" });
  text.value = note || "";
  const title = el("legend", {}, legend);
  const go = el("button", { class: "btn danger solid", "aria-describedby": describedby, onclick: () => {
    const picked = list.querySelector("input:checked")?.value;
    if (!picked) { why.textContent = "Pick a reason first."; return list.querySelector("input")?.focus(); }
    submit(picked, text.value || undefined);
  } }, label);
  const form = el("fieldset", { class: "reject", hidden: "" }, title, list, why, text,
    el("div", { class: "mactions" }, el("button", { class: "btn", onclick: cancel }, "Cancel"), go));
  return { form, title, go, open() { form.hidden = false; list.querySelector("input:checked, input")?.focus(); } };
}
/** One review to decide on. In a person's group (`group`) the group says who wrote it, and hears about each decision. */
function reviewCard(r, group = null) {
  const titleId = `review-${r.id}`, name = appName(r.app_id);
  const title = el(group ? "h3" : "h2", { class: "mtitle visually-hidden", id: titleId, tabindex: "-1" }, `${name}, review by ${r.author.name}`);
  const card = el("article", { class: "card mcard", "data-id": r.id, "aria-labelledby": titleId });
  // from Reported, about the version the store shows, also while an edit of it waits
  const onPublic = tab === "reported" && !!r.public_body;
  const edit = !onPublic && !!r.public_body;
  const text = onPublic ? r.public_body : r.body;
  const published = r.status === "approved" || onPublic, reported = r.reports.length > 0;
  // what the decision is about, as this page saw it: the shown version's time from the reported list
  const seen = onPublic ? r.public_at : r.updated_at;
  let busy = false; // a second tap while the first one is on its way
  const decide = async (action, reason, note) => {
    if (busy) return;
    busy = true;
    try {
      // updated_at: the server refuses if the author edited the review since this page loaded it
      await api(`/api/moderation/reviews/${r.id}`, action === "reject"
        ? { action, updated_at: seen, reason, note, public: onPublic }
        : { action, updated_at: seen, public: onPublic });
      const done = action === "approve" ? (published ? "Kept published." : "Published.")
        : published ? "Taken down." : edit ? "Edit not published. The earlier version stays in the store." : "Not published.";
      const undoButton = el("button", { class: "btn", "aria-describedby": titleId, onclick: undo }, "Undo");
      card.classList.add("decided", action === "approve" ? "yes" : "no");
      card.replaceChildren(title, appIcon(r.app_id), el("p", { class: "done" }, el("b", {}, done), " ", el("span", { class: "muted" }, `${name}, by ${r.author.name}`)), undoButton);
      undoButton.focus({ preventScroll: true });
      say(done);
      refreshCounts();
      group?.decided(r.id);
    } catch (e) { failed(e); } finally { busy = false; }
  };
  // Undo puts the review back where it was: waiting, or published with its reports open
  const undo = async () => {
    try {
      const { status } = await api(`/api/moderation/reviews/${r.id}`, { action: "reopen", updated_at: seen });
      const again = reviewCard({ ...r, status: ["approved", "rejected", "pending"].includes(status) ? status : r.status,
        reason: null, note: null, moderated_by: status === "pending" ? null : r.moderated_by }, group);
      card.replaceWith(again);
      again.querySelector(".mtitle").focus({ preventScroll: true });
      toast(status === "pending" ? "Back in Waiting." : "Back in Reported.");
      refreshCounts();
      group?.reopened(r.id);
    } catch (e) { failed(e); }
  };
  // reviewers may decide on their own reviews, moderators not; reports about your own review are for others
  // (unless nobody else can moderate)
  const own = !!r.own, ownAllowed = alone || (me?.role === "reviewer" && !onPublic && !reported);
  const rejectLabel = published ? "Take down" : r.status === "rejected" ? "Change reason" : "Don't publish";
  const reject = rejectForm({ key: r.id, legend: published ? "Why take it down?" : "Why not publish it?", label: rejectLabel, describedby: titleId,
    reason: r.reason, note: r.note, submit: (reason, note) => decide("reject", reason, note),
    cancel: () => { reject.form.hidden = true; actions.hidden = false; actions.firstElementChild.focus(); } });
  // the same order everywhere: no on the left, yes on the right
  const actions = el("div", { class: "mactions" },
    el("button", { class: "btn danger", "aria-describedby": titleId,
      onclick: () => { actions.hidden = true; reject.open(); } }, `${rejectLabel}…`),
    // published and not reported: there is nothing to keep
    published && !reported ? null : el("button", { class: "btn primary", "aria-describedby": titleId, onclick: () => decide("approve") }, published ? "Keep published" : "Publish"));
  const warn = [...textWarnings({ ...r, body: text }), ...(group ? [] : authorWarnings(r))];
  card.append(title, ...[
    el("div", { class: "mhead" }, appIcon(r.app_id), el("div", {},
      store ? el("a", { class: "app", href: `${store}/#app/${encodeURIComponent(r.app_id)}`, target: "_blank", rel: "noopener" }, name) : el("b", { class: "app" }, name),
      el("p", { class: "muted" }, stars(r.stars), " ", ago(seen))), statusBadge(r)),
    own ? el("p", { class: "badge own-mark" }, "Your own review") : null,
    reported ? el("div", { class: "reports" }, symbol(FLAG), el("span", {}, "Reported: ", r.reports.map(([why, n]) => `${n}× ${REASON[why] || why}`).join(", "))) : null,
    edit ? el("p", { class: "edit-note" }, symbol(PEN), el("span", {}, r.status === "rejected" ? "Edit of a published review. The store still shows the earlier version."
      : "Edit of a published review. The store shows the earlier version until this one is published.")) : null,
    onPublic ? el("p", { class: "edit-note" }, symbol(PEN), el("span", {}, "The store shows this version. An edit of it waits in Waiting.")) : null,
    edit ? editView(r.public_body, r.body) : el("p", { class: "body" }, text),
    warningList(warn),
    !group ? authorLine(r.author) : r.author.name !== group.name ? el("p", { class: "muted small" }, "Written as ", el("b", {}, r.author.name)) : null,
    r.moderated_by && r.status !== "pending" || r.reason || r.helpful ? el("p", { class: "muted small" }, [
      r.moderated_by && r.status !== "pending" && `${published ? "Published" : "Not published"} by ${r.moderated_by}, ${ago(r.moderated_at)}`,
      r.reason && `Reason: ${REASON[r.reason] || r.reason}`, r.note && `Note: ${r.note}`,
      r.helpful && `${r.helpful} found it helpful`].filter(Boolean).join(" · ")) : null,
    ...(own && !ownAllowed ? [el("p", { class: "own" }, onPublic || reported ? "Reports about your own review are for another moderator." : "This is your own review. Another moderator decides on it.")] : [actions, reject.form]),
  ].filter(Boolean));
  return card;
}

// ---------- several waiting reviews of one person ----------
/** One row for everything a person has waiting, so nobody can bury the others. `some` is the first few of them;
 * all are loaded before they can be read or rejected together. */
function personGroup(some) {
  const first = some[0], a = first.author, key = `person-${a.id}`, titleId = key;
  const who = { name: a.name, decided: (id) => { waiting.delete(id); update(); }, reopened: (id) => { waiting.add(id); update(); } };
  let all = null, busy = false;
  const waiting = new Set(); // of `all`, what nobody decided on yet
  const left = () => (all ? waiting.size : a.waiting);
  const own = !!first.own, mayReject = !own || alone || me?.role === "reviewer";

  const sum = el("p", { class: "muted" }), marks = el("div", { class: "marks" });
  const list = el("div", { class: "glist", id: `${key}-list`, hidden: "" });
  const icons = el("div", { class: "gapps", "aria-hidden": "true" });
  const toggle = el("button", { class: "btn", "aria-expanded": "false", "aria-controls": list.id, "aria-describedby": titleId, onclick: () => open(list.hidden) });
  const rejectAll = el("button", { class: "btn danger", "aria-describedby": titleId, onclick: async () => {
    if (!await open(true) || !waiting.size) return;
    actions.hidden = true;
    reject.open();
  } });
  const actions = el("div", { class: "mactions" }, mayReject ? rejectAll : null, toggle);
  const reject = rejectForm({ key, legend: "", label: "", describedby: titleId, submit: (reason, note) => send(reason, note),
    cancel: () => { reject.form.hidden = true; actions.hidden = false; rejectAll.focus(); } });
  const box = el("article", { class: "card pgroup", "data-person": a.id, "aria-labelledby": titleId },
    el("div", { class: "ghead" }, el("div", {}, el("h2", { id: titleId, tabindex: "-1" }, a.name), el("p", { class: "muted small" }, handleOf(a.identity)), sum), icons),
    own ? el("p", { class: "badge own-mark" }, "Your own reviews") : null, marks, authorFacts(a), actions, reject.form, list);

  function update() {
    const n = left(), known = all || some;
    sum.textContent = n ? `${times(n, "review")} waiting, the oldest from ${ago(first.updated_at)}` : "Everything decided";
    icons.replaceChildren(...known.slice(0, 4).map((r) => appIcon(r.app_id)), ...((all?.length ?? a.waiting) > 4 ? [el("span", { class: "more" }, `+${(all?.length ?? a.waiting) - 4}`)] : []));
    marks.replaceChildren(...[warningList([...authorWarnings(first), ...known.flatMap(textWarnings)])].filter(Boolean));
    toggle.textContent = list.hidden ? "Show reviews" : "Hide reviews";
    toggle.setAttribute("aria-expanded", String(!list.hidden));
    rejectAll.textContent = `Reject all ${n}…`;
    rejectAll.hidden = !n;
    reject.title.textContent = `Why reject ${n === 1 ? "this review" : `all ${n} reviews`}?`;
    reject.go.textContent = n === 1 ? "Reject it" : `Reject all ${n}`;
    if (!n && !reject.form.hidden) { reject.form.hidden = true; actions.hidden = false; }
  }
  /** Show or hide the reviews. True once they are there. */
  async function open(on) {
    if (on && !all) {
      if (busy) return false;
      busy = true;
      try {
        all = await waitingOf(a.id);
        for (const r of all) waiting.add(r.id);
        list.replaceChildren(...all.map((r) => reviewCard(r, who)));
      } catch (e) { failed(e); return false; } finally { busy = false; }
    }
    list.hidden = !on;
    update();
    return true;
  }
  async function send(reason, note) {
    if (busy) return;
    busy = true;
    try {
      // only what this page showed, with the updated_at it showed: the server leaves out what changed since
      const seen = all.filter((r) => waiting.has(r.id)).map((r) => ({ id: r.id, updated_at: r.updated_at }));
      const { done } = await api(`/api/moderation/users/${a.id}/reviews`, { action: "reject", reviews: seen, reason, note });
      const missed = seen.length - done.length;
      const text = `${times(done.length, "review")} not published.`;
      const more = missed ? `${times(missed, "review")} changed meanwhile or can't be decided by you, and ${missed === 1 ? "was" : "were"} left alone.` : "";
      const undo = el("button", { class: "btn", "aria-describedby": titleId, onclick: () => undoAll(seen.filter((r) => done.includes(r.id))) }, "Undo");
      const again = el("button", { class: "btn", onclick: () => show() }, "Reload");
      box.classList.add("decided");
      box.replaceChildren(el("h2", { class: "visually-hidden", id: titleId, tabindex: "-1" }, `Reviews by ${a.name}`),
        el("p", { class: "done" }, done.length ? el("b", {}, text) : null, " ", el("span", { class: "muted" }, `by ${a.name}`), more ? el("span", { class: "missed" }, more) : null),
        el("div", { class: "row" }, missed ? again : null, done.length ? undo : null));
      (done.length ? undo : again).focus({ preventScroll: true });
      box.scrollIntoView({ block: "nearest" });
      say([done.length && text, more].filter(Boolean).join(" "));
      refreshCounts();
    } catch (e) { failed(e); } finally { busy = false; }
  }
  async function undoAll(seen) {
    if (busy) return;
    busy = true;
    try {
      const { done } = await api(`/api/moderation/users/${a.id}/reviews`, { action: "reopen", reviews: seen });
      const now = await waitingOf(a.id);
      const missed = seen.length - done.length;
      toast(`${times(done.length, "review")} back in Waiting.${missed ? ` ${times(missed, "review")} changed since.` : ""}`);
      refreshCounts();
      if (!now.length) return show();
      const fresh = waitingCards(now)[0];
      box.replaceWith(fresh);
      fresh.querySelector("h2").focus({ preventScroll: true });
    } catch (e) { failed(e); } finally { busy = false; }
  }
  update();
  return box;
}
const waitingOf = async (id) => (await api(`/api/moderation/queue?status=waiting&user=${id}`)).reviews;
/** The waiting list: a card for a single review, one row for a person with several. The server sends each person's
 * reviews one after the other. */
function waitingCards(reviews) {
  const people = new Map();
  for (const r of reviews) people.set(r.author.id, [...(people.get(r.author.id) || []), r]);
  return [...people.values()].map((rs) => (rs[0].author.waiting > 1 ? personGroup(rs) : reviewCard(rs[0])));
}

// ---------- votes ----------
function votesView(votes) {
  if (!votes.length) return [el("p", { class: "muted empty" }, "No ratings yet.")];
  const byServer = new Map();
  for (const v of votes) byServer.set(v.instance, (byServer.get(v.instance) || 0) + 1);
  const servers = [...byServer].sort((a, b) => b[1] - a[1]);
  return [
    el("p", { class: "muted intro" }, "The newest star ratings, with what was known about each account when it voted. Every vote counts the same for now."),
    el("div", { class: "chips" }, ...servers.map(([s, n]) => el("span", { class: "chip", title: `${n} votes from ${serverOf(s)}` }, serverOf(s), el("b", {}, ` ${n}`)))),
    el("ul", { class: "card rows", "aria-label": "Newest star ratings" }, ...votes.map((v) => el("li", { class: "vote" }, appIcon(v.app_id),
      el("div", {}, el("b", {}, appName(v.app_id)), el("p", {}, stars(v.stars))),
      el("div", {}, el("span", {}, nameOf(v)), el("p", { class: "muted small" }, [serverOf(v.instance), age(v.account_created_at) && `account ${age(v.account_created_at)}`,
        v.post_count != null && `${v.post_count} post${v.post_count === 1 ? "" : "s"}`].filter(Boolean).join(" · "))),
      el("span", { class: "muted small when" }, ago(v.at))))),
  ];
}

// ---------- shared app lists that somebody reported ----------
function listsView(lists) {
  return [el("p", { class: "muted intro" }, "Lists that people share with a link, after somebody reported one. Only their name and note are written by the owner; the apps are from the store. Nobody sees here whose they are."),
    ...(lists.some((l) => !l.off) ? lists.filter((l) => !l.off).map(listCard) : [el("p", { class: "muted empty" }, "No reports.")]),
    ...(lists.some((l) => l.off) ? [el("h2", { class: "sub" }, "Turned off"), ...lists.filter((l) => l.off).map(listCard)] : [])];
}
function listCard(l) {
  const titleId = `list-${l.id}`, title = el("h2", { class: "mtitle", id: titleId, tabindex: "-1" }, l.name);
  const card = el("article", { class: "card mcard", "data-list": l.id, "aria-labelledby": titleId });
  let busy = false;
  const decide = async (action) => {
    if (busy) return;
    busy = true;
    try {
      await api(`/api/moderation/lists/${l.id}`, { action });
      const done = { keep: "Stays shared.", off: "Link turned off.", on: "The link works again." }[action];
      const undo = action === "off" ? el("button", { class: "btn", "aria-describedby": titleId, onclick: () => decide("on") }, "Undo") : null;
      title.tabIndex = -1;
      card.classList.add("decided");
      card.classList.toggle("no", action === "off");
      card.classList.toggle("yes", action !== "off");
      card.replaceChildren(title, el("p", { class: "done" }, el("b", {}, done)), ...(undo ? [undo] : []));
      (undo || title).focus({ preventScroll: true });
      say(done);
      refreshCounts();
    } catch (e) { failed(e); } finally { busy = false; }
  };
  card.append(title,
    l.off ? "" : el("div", { class: "reports" }, symbol(FLAG), el("span", {}, "Reported: ", l.reports.map(([why, n]) => `${n}× ${REASON[why] || why}`).join(", "))),
    l.note ? el("p", { class: "body" }, l.note) : el("p", { class: "muted" }, "No note."),
    el("p", { class: "muted small" }, l.apps.length ? `Apps: ${l.apps.map(appName).join(", ")}` : "No apps."),
    l.own && !alone ? el("p", { class: "own" }, "This is your own list. Another moderator decides on it.") : l.off ? el("div", { class: "mactions" },
      el("button", { class: "btn", "aria-describedby": titleId, onclick: () => decide("on") }, "Turn on again")) : el("div", { class: "mactions" },
      el("button", { class: "btn danger", "aria-describedby": titleId, onclick: () => decide("off") }, "Turn the link off"),
      el("button", { class: "btn primary", "aria-describedby": titleId, onclick: () => decide("keep") }, "Keep shared")));
  return card;
}

// ---------- people ----------
const ROLE = { user: "No role", moderator: "Moderator", reviewer: "Reviewer" };
async function peopleView() {
  const box = el("div");
  const search = el("input", { type: "search", placeholder: "Find someone to give a role", "aria-label": "Search people" });
  const load = async () => {
    const { users, passkeys: since } = await api(`/api/moderation/users?q=${encodeURIComponent(search.value)}`);
    const row = (u) => {
      const sel = el("select", { "aria-label": `Role of ${nameOf(u)}`, disabled: u.id === me.id || null },
        ...["user", "moderator", "reviewer"].map((r) => el("option", { value: r, selected: u.role === r || null }, ROLE[r])));
      // choosing doesn't change anything yet: the arrow keys alone would hand out rights
      const save = el("button", { class: "btn primary", hidden: "", "aria-label": `Save role of ${nameOf(u)}` }, "Save");
      sel.addEventListener("change", () => { save.hidden = sel.value === u.role; });
      save.addEventListener("click", async () => {
        try {
          const { configured_role: conf } = await api(`/api/moderation/users/${u.id}/role`, { role: sel.value });
          toast(conf ? `${nameOf(u)} is now ${sel.value} until their next sign-in: the server's configuration makes them ${conf} again.`
            : `${nameOf(u)} is now ${sel.value}.`);
          u.role = sel.value;
          sel.focus();
          save.hidden = true;
        } catch (e) { failed(e); }
      });
      return el("li", { class: "person" }, el("div", {}, el("b", {}, nameOf(u)), u.id === me.id ? el("span", { class: "badge" }, "You") : null,
        el("p", { class: "muted small" }, handleOf(u.identity)),
        // without one, their sign-in alone is enough to add it
        since && u.role !== "user" ? el("p", { class: since[u.id] ? "muted small" : "warn small" }, since[u.id] ? `Passkey since ${new Date(since[u.id] * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : "No passkey yet") : null),
        el("div", { class: "row" }, save, sel));
    };
    box.replaceChildren(el("h2", { class: "sub" }, search.value.trim() ? "Found" : "The team"),
      users.length ? el("ul", { class: "card rows" }, ...users.map(row)) : el("p", { class: "muted empty" }, "Nobody found. People show up here once they have signed in."));
  };
  let t;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => load().then(() => say(`${box.querySelectorAll(".person").length} found`), failed), 250); });
  await load();
  return [el("p", { class: "muted intro" }, el("b", {}, "Moderators"), " check written reviews. ", el("b", {}, "Reviewers"),
    " also review app submissions and give roles. Roles in the server's configuration come back at the next sign-in."), search, box];
}

// ---------- page ----------
let counts = { waiting: 0, reported: 0, lists: 0 };
async function refreshCounts() {
  try {
    const q = await api("/api/moderation/queue?limit=0");
    counts = q.counts;
    alone = !!q.alone;
    drawTabs();
  } catch {}
}
function drawTabs() {
  const tabs = [["waiting", "Waiting", counts.waiting], ["reported", "Reported", counts.reported], ["decided", "Decided"], ["lists", "Lists", counts.lists], ["votes", "Votes"]];
  if (me.role === "reviewer") tabs.push(["people", "People"]);
  let bar = $(".tabs");
  if (!bar) {
    bar = el("div", { class: "tabs", role: "tablist", "aria-label": "Reviews" }, ...tabs.map(([k]) => el("button", { role: "tab", id: `tab-${k}`, "data-key": k,
      "aria-controls": "tabbody", onclick: () => { tab = k; history.replaceState(null, "", `#${k}`); show(); } })));
    tabKeys(bar);
  }
  for (const [k, label, n] of tabs) {
    const b = $(`[data-key="${k}"]`, bar);
    b.replaceChildren(label, ...(n ? [" ", el("span", { class: "count" }, n)] : []));
    b.setAttribute("aria-selected", String(k === tab));
    b.tabIndex = k === tab ? 0 : -1;
  }
  document.title = `${tabs.find(([k]) => k === tab)?.[1] || "Reviews"} · Moderation · ${SITE}`;
  return bar;
}
async function show() {
  const mine = tab; // another tab can be opened while this one loads
  const body = el("div", { id: "tabbody", role: "tabpanel", "aria-labelledby": `tab-${tab}` }, el("p", { class: "muted" }, "Loading…"));
  // only the panel is new; the tabs stay, and the focus with them
  if ($("#tabbody")) { drawTabs(); $("#tabbody").replaceWith(body); }
  else main.replaceChildren(el("h1", {}, "Reviews"), drawTabs(), body);
  try {
    if (tab === "votes") return body.replaceChildren(...votesView((await api("/api/moderation/votes")).votes));
    if (tab === "lists") return body.replaceChildren(...listsView((await api("/api/moderation/lists")).lists));
    if (tab === "people") return body.replaceChildren(...await peopleView());
    const data = await api(`/api/moderation/queue?status=${mine}`);
    if (mine !== tab) return;
    ({ counts, reasons, store } = data);
    alone = !!data.alone;
    drawTabs();
    const empty = { waiting: "Nothing waiting. New reviews show up here before anyone else sees them.",
      reported: "No reports. Published reviews that readers report show up here.", decided: "Nothing decided yet." }[tab];
    const cards = tab === "waiting" ? waitingCards(data.reviews) : data.reviews.map((r) => reviewCard(r));
    // the server sends a limited list; whoever isn't on it comes up as the first ones are decided
    const listed = new Map(data.reviews.map((r) => [r.author.id, r.author.waiting]));
    const hidden = tab === "waiting" ? counts.waiting - [...listed.values()].reduce((a, b) => a + b, 0) : 0;
    body.replaceChildren(...(cards.length ? cards : [el("p", { class: "muted empty" }, empty)]),
      ...(hidden > 0 ? [el("p", { class: "muted" }, `${times(hidden, "more review")} by other people. Reload once these are decided.`)] : []));
  } catch (e) {
    body.replaceChildren(el("p", { class: "warn" }, e.message));
  }
}

/** Signed in, but not on the team: what the server's admin needs to change that. */
function noRole() {
  const copy = el("button", { class: "btn", onclick: async () => {
    try { await navigator.clipboard.writeText(me.identity); copy.textContent = "Copied"; say("Copied"); setTimeout(() => { copy.textContent = "Copy"; }, 1500); }
    catch { getSelection().selectAllChildren(id); say("Selected"); }
  } }, "Copy");
  const id = el("code", { class: "identity" }, me.identity);
  $(".top nav").hidden = true; // nothing there for them
  main.replaceChildren(el("h1", {}, "Your account isn't on the team"), el("div", { class: "card norole" },
    el("p", {}, "To make it a reviewer or moderator, the server's admin adds this ID to ", el("code", {}, "XDCSTORE_REVIEWERS"), " or ", el("code", {}, "XDCSTORE_MODERATORS"),
      ". A reviewer can also give you a role under People."),
    el("div", { class: "idrow" }, id, copy),
    el("p", { class: "muted small" }, "With a changed configuration, the role comes at your next sign-in.")));
}

api("/api/me").then(async (m) => {
  me = m;
  $("#me").textContent = `${nameOf(m)}${ROLE[m.role] && m.role !== "user" ? ` · ${m.role}` : ""}`;
  if (m.role === "user") return noRole();
  for (const s of ["#nav-review", "#nav-claims", "#nav-downloads"]) $(s).hidden = m.role !== "reviewer";
  try { ({ apps } = await api("/api/moderation/apps")); } catch {} // ids instead of names
  if (tab === "lists") alone = !!(await api("/api/moderation/queue?limit=0").catch(() => ({}))).alone;
  await show();
}).catch(() => {});
