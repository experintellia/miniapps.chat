// Moderation UI. Reviews, names and handles are written by other people, so they only ever go into
// the page as text, never as HTML.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const main = $("#main");
let me = null, store = null, reasons = [], alone = false;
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
  const t = el("div", { class: "toast" }, text, error ? el("button", { onclick: () => t.remove() }, "Dismiss") : null);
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
  if (s < 60 * DAY) return `${Math.round(s / DAY)} days ago`;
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
// Delta Chat has no handle, only a name; the key fingerprint isn't shown
// the Fediverse handle, or for Delta Chat the start of the key (moderators only; never published)
// an account without a name (a Delta Chat profile without one); never a piece of its key
const nameOf = (u) => u.name || "Unnamed account";
const handleOf = (identity) => identity.startsWith("fedi:") ? identity.slice(5) : identity.startsWith("dc:") ? `key ${identity.slice(3, 11)}…` : "";

// ---------- reviews ----------
function authorLine(a) {
  const young = a.account_created_at != null && Date.now() / 1000 - a.account_created_at < 30 * DAY;
  const quiet = a.post_count != null && a.post_count < 5;
  const facts = [
    el("span", {}, el("b", {}, a.name), " ", el("span", { class: "muted" }, handleOf(a.identity))),
    // a chosen name (or Anonymous): the account behind it, which only moderators see
    a.account_name !== a.name ? el("span", { class: "muted" }, a.account_name ? `account name: ${a.account_name}` : "account has no name") : null,
    a.name_warning ? el("span", { class: "flag" }, "name looks official") : null,
    a.instance === "deltachat" ? el("span", { class: "muted" }, "Delta Chat (no account age)") : null,
    age(a.account_created_at) ? el("span", { class: young ? "flag" : "muted" }, `account ${age(a.account_created_at)}`) : null,
    a.post_count != null ? el("span", { class: quiet ? "flag" : "muted" }, `${a.post_count} posts`) : null,
    el("span", { class: "muted" }, `gave ${a.helpful_given} helpful vote${a.helpful_given === 1 ? "" : "s"}`),
    el("span", { class: a.rejected ? "flag" : "muted" }, a.reviews <= 1 ? "first review" : `${a.reviews} reviews, ${a.approved} published${a.rejected ? `, ${a.rejected} not` : ""}`),
  ];
  return el("div", { class: "author" }, el("span", { class: "avatar", "aria-hidden": "true" }, (a.name.trim()[0] || "?").toUpperCase()),
    el("div", { class: "facts" }, ...facts.filter(Boolean)));
}
function statusBadge(r) {
  if (r.status === "pending") return el("span", { class: "badge warn" }, "waiting");
  if (r.status === "approved") return el("span", { class: "badge ok" }, "published");
  return el("span", { class: "badge error" }, `not published: ${r.reason || "?"}`);
}
// What changed from the published version to the edit, word by word (<del> and <ins>).
function changes(from, to) {
  const a = from.split(/(\s+)/), b = to.split(/(\s+)/);
  if (a.length * b.length > 250000) return [el("del", {}, from), el("ins", {}, to)];
  const n = b.length, L = Array.from({ length: a.length + 1 }, () => new Uint16Array(n + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  const push = (tag, t) => { const last = out[out.length - 1]; if (last?.tagName === tag.toUpperCase()) last.append(t); else out.push(tag === "span" ? el("span", {}, t) : el(tag, {}, t)); };
  while (i < a.length || j < n) {
    if (i < a.length && j < n && a[i] === b[j]) { push("span", a[i]); i++; j++; }
    else if (j < n && (i === a.length || L[i][j + 1] >= L[i + 1][j])) push("ins", b[j++]);
    else push("del", a[i++]);
  }
  return out;
}
function reviewCard(r) {
  const appLink = store ? el("a", { href: `${store}/#app/${encodeURIComponent(r.app_id)}`, target: "_blank", rel: "noopener" }, r.app_id, " ↗") : r.app_id;
  const titleId = `review-${r.id}`;
  const title = el("h2", { class: "visually-hidden", id: titleId, tabindex: "-1" }, `${r.app_id}, review by ${r.author.name}`);
  const card = el("article", { class: "card mcard", "data-id": r.id, "aria-labelledby": titleId });
  // from the reported list, about the version the store shows, also while an edit of it waits
  const onPublic = tab === "reported" && !!r.public_body;
  const edit = !onPublic && !!r.public_body;
  const takeDown = r.status === "approved" || onPublic;
  // what the decision is about, as this page saw it: the shown version's time from the reported list
  const seen = onPublic ? r.public_at : r.updated_at;
  // Rejecting is its own step: the reasons only appear after "Don't publish…" is pressed,
  // so they can't be read as reasons for publishing.
  const reasonName = `why-${r.id}`;
  const why = el("p", { class: "why-error", role: "alert", id: `why-error-${r.id}` });
  const reasonList = el("div", { class: "reasons", role: "radiogroup", "aria-label": "Reason", "aria-describedby": why.id, onchange: () => { why.textContent = ""; } },
    ...reasons.map((x) => el("label", { class: "reason" }, el("input", { type: "radio", name: reasonName, value: x }), " ", REASON[x] || x)));
  const note = el("input", { placeholder: "Note to the author (optional)", maxlength: "500", "aria-label": "Note to the author" });
  const picked = () => reasonList.querySelector("input:checked")?.value || "";
  const decide = async (action) => {
    if (action === "reject" && !picked()) { why.textContent = "Pick a reason first."; return reasonList.querySelector("input")?.focus(); }
    try {
      // updated_at: the server refuses if the author edited the review since this page loaded it
      await api(`/api/moderation/reviews/${r.id}`, action === "reject"
        ? { action, updated_at: seen, reason: picked(), note: note.value || undefined, public: onPublic }
        : { action, updated_at: seen, public: onPublic });
      const done = action === "approve" ? (onPublic ? "Kept published." : "Published.")
        : (takeDown ? "Taken down." : edit ? "Edit not published. The earlier version stays in the store." : "Not published.");
      const undoButton = el("button", { class: "link", "aria-describedby": titleId, onclick: undo }, "Undo");
      card.replaceChildren(title, el("p", { class: "muted done" }, `${done} `, undoButton));
      undoButton.focus({ preventScroll: true });
      say(done);
      refreshCounts();
    } catch (e) { failed(e); }
  };
  // Undo puts the review back where it was: waiting, or published with its reports open
  const undo = async () => {
    try {
      const { status } = await api(`/api/moderation/reviews/${r.id}`, { action: "reopen", updated_at: seen });
      const again = reviewCard({ ...r, status: ["approved", "rejected", "pending"].includes(status) ? status : r.status,
        reason: null, note: null, moderated_by: status === "pending" ? null : r.moderated_by });
      card.replaceWith(again);
      again.querySelector("h2").focus({ preventScroll: true });
      toast(status === "pending" ? "Back in Waiting." : "Back in Reported.");
      refreshCounts();
    } catch (e) { failed(e); }
  };
  // reviewers may decide on their own reviews, moderators not; reports about your own review are for others
  // (unless nobody else can moderate)
  const own = !!r.own;
  const ownAllowed = alone || (me?.role === "reviewer" && !onPublic && !r.reports.length);
  const rejectLabel = takeDown ? "Take down" : "Don't publish";
  const rejectPanel = el("fieldset", { class: "reject", hidden: "" },
    el("legend", {}, takeDown ? "Why take it down?" : "Why not publish it?"),
    reasonList, why, note,
    el("div", { class: "row" },
      el("button", { class: "btn danger solid", "aria-describedby": titleId, onclick: () => decide("reject") }, rejectLabel),
      el("button", { class: "btn", onclick: () => { rejectPanel.hidden = true; actions.hidden = false; actions.lastElementChild.focus(); } }, "Cancel")));
  const keepLabel = takeDown ? "Keep published" : "Publish";
  const actions = el("div", { class: "row mactions" },
    el("button", { class: "btn primary", "aria-describedby": titleId, onclick: () => decide("approve") }, keepLabel),
    el("button", { class: "btn danger", "aria-describedby": titleId,
      onclick: () => { actions.hidden = true; rejectPanel.hidden = false; reasonList.querySelector("input")?.focus(); } }, `${rejectLabel}…`));
  card.append(title, ...[
    el("div", { class: "mhead" }, stars(r.stars), el("span", { class: "app" }, appLink), el("span", { class: "muted" }, ago(r.updated_at)), statusBadge(r)),
    edit ? el("p", { class: "edit-note" }, "Edit of a published review. The store shows the earlier version until this one is published.") : null,
    onPublic ? el("p", { class: "edit-note" }, "The store shows this version. An edit of it waits in Waiting.") : null,
    own ? el("p", { class: "own-mark" }, "Your own review") : null,
    edit ? el("p", { class: "body changes", "aria-label": "Changes from the published version" }, ...changes(r.public_body, r.body)) : el("p", { class: "body" }, onPublic ? r.public_body : r.body),
    r.helpful ? el("p", { class: "muted small" }, `${r.helpful} found it helpful`) : null,
    r.reports.length ? el("p", { class: "reports" }, "Reported: ", r.reports.map(([why, n]) => `${n}× ${REASON[why] || why}`).join(", ")) : null,
    r.note ? el("p", { class: "muted" }, `Note: ${r.note}`) : null,
    r.moderated_by && r.status !== "pending" ? el("p", { class: "muted small" }, `${r.status === "approved" ? "Published" : "Not published"} by ${r.moderated_by}, ${ago(r.moderated_at)}`) : null,
    authorLine(r.author),
    ...(own && !ownAllowed ? [el("p", { class: "muted own" }, onPublic || r.reports.length ? "Reports about your own review are for another moderator." : "This is your own review. Another moderator decides on it.")] : [actions, rejectPanel]),
  ].filter(Boolean));
  return card;
}

// ---------- votes ----------
function votesView(votes) {
  const byServer = new Map();
  for (const v of votes) byServer.set(v.instance, (byServer.get(v.instance) || 0) + 1);
  const servers = [...byServer].sort((a, b) => b[1] - a[1]);
  return [
    el("p", { class: "muted" }, "The newest star ratings, with what was known about each account when it voted. Every vote counts the same for now."),
    el("div", { class: "chips" }, ...servers.map(([s, n]) => el("span", { class: "chip", title: `${n} votes from ${s === "deltachat" ? "Delta Chat" : s}` }, s === "deltachat" ? "Delta Chat" : s, el("b", {}, ` ${n}`)))),
    el("div", { class: "card tablewrap", role: "region", "aria-label": "Newest star ratings", tabindex: "0" }, el("table", { class: "votes" },
      el("thead", {}, el("tr", {}, ...["App", "Stars", "Who", "Server", "Account", "Posts", "When"].map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, ...votes.map((v) => el("tr", {},
        el("td", {}, v.app_id), el("td", {}, stars(v.stars)), el("td", {}, nameOf(v)),
        el("td", {}, v.instance === "deltachat" ? "Delta Chat" : v.instance),
        el("td", {}, age(v.account_created_at) || "–"), el("td", {}, v.post_count ?? "–"), el("td", {}, ago(v.at))))))),
  ];
}

// ---------- people ----------
async function peopleView() {
  const box = el("div", { class: "list" });
  const search = el("input", { type: "search", placeholder: "Search by name or handle", "aria-label": "Search people" });
  const load = async () => {
    const { users } = await api(`/api/moderation/users?q=${encodeURIComponent(search.value)}`);
    box.replaceChildren(...(users.length ? users.map((u) => {
      const sel = el("select", { "aria-label": `Role of ${nameOf(u)}`, disabled: u.id === me.id || null },
        ...["user", "moderator", "reviewer"].map((r) => el("option", { value: r, selected: u.role === r || null }, r)));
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
      return el("div", { class: "card person" }, el("span", { class: "avatar", "aria-hidden": "true" }, (u.name.trim()[0] || "?").toUpperCase()),
        el("div", {}, el("b", {}, nameOf(u)), el("br"), el("span", { class: "muted" }, handleOf(u.identity))), el("div", { class: "row" }, sel, save));
    }) : [el("p", { class: "muted" }, "Nobody found.")]));
  };
  let t;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => load().then(() => say(`${box.querySelectorAll(".person").length} found`), failed), 250); });
  await load();
  return [el("p", { class: "muted" }, "Moderators check written reviews. Reviewers also review app submissions and give roles. Roles in the server's configuration come back at the next sign-in."), search, box];
}

// ---------- page ----------
let counts = { waiting: 0, reported: 0 };
async function refreshCounts() {
  try { ({ counts } = await api("/api/moderation/queue?limit=0")); drawTabs(); } catch {}
}
function drawTabs() {
  const tabs = [["waiting", `Waiting (${counts.waiting})`], ["reported", `Reported (${counts.reported})`], ["decided", "Decided"], ["votes", "Votes"]];
  if (me.role === "reviewer") tabs.push(["people", "People"]);
  let bar = $(".tabs");
  if (!bar) {
    bar = el("div", { class: "tabs", role: "tablist", "aria-label": "Reviews" }, ...tabs.map(([k]) => el("button", { role: "tab", id: `tab-${k}`, "data-key": k,
      "aria-controls": "tabbody", onclick: () => { tab = k; history.replaceState(null, "", `#${k}`); show(); } })));
    tabKeys(bar);
  }
  for (const [k, label] of tabs) {
    const b = $(`[data-key="${k}"]`, bar);
    b.textContent = label;
    b.setAttribute("aria-selected", String(k === tab));
    b.tabIndex = k === tab ? 0 : -1;
  }
  document.title = `${tabs.find(([k]) => k === tab)?.[1].replace(/ \(.*/, "") || "Reviews"} · Moderation · xdc store`;
  return bar;
}
async function show() {
  const body = el("div", { id: "tabbody", role: "tabpanel", "aria-labelledby": `tab-${tab}` }, el("p", { class: "muted" }, "Loading…"));
  // only the panel is new; the tabs stay, and the focus with them
  if ($("#tabbody")) { drawTabs(); $("#tabbody").replaceWith(body); }
  else main.replaceChildren(el("h1", {}, "Reviews"), drawTabs(), body);
  try {
    if (tab === "votes") return body.replaceChildren(...votesView((await api("/api/moderation/votes")).votes));
    if (tab === "people") return body.replaceChildren(...await peopleView());
    const data = await api(`/api/moderation/queue?status=${tab}`);
    ({ counts, reasons, store } = data);
    alone = !!data.alone;
    drawTabs();
    const empty = { waiting: "Nothing waiting. New reviews show up here before anyone else sees them.",
      reported: "No reports. Published reviews that readers report show up here.", decided: "Nothing decided yet." }[tab];
    body.replaceChildren(...(data.reviews.length ? data.reviews.map(reviewCard) : [el("p", { class: "muted empty" }, empty)]));
  } catch (e) {
    body.replaceChildren(el("p", { class: "warn" }, e.status === 403 ? "Your account isn't a moderator." : e.message));
  }
}

api("/api/me").then((m) => {
  me = m;
  $("#me").textContent = `${nameOf(m)} · ${m.role}`;
  $("#nav-review").hidden = m.role !== "reviewer";
  show();
}).catch(() => {});
