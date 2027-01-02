// The developer pages: your apps, one app, claiming, one submission. Names, reviews and notes are written by
// other people, so they only ever go into the page as text, never as HTML.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const main = $("#main");

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}
/** What to show instead of a browser's or a proxy's words. */
const trouble = (status) => (status ? "The store didn't answer properly. Please try again in a few minutes." : "Couldn't reach the store. Are you online?");
async function api(path, { method = "GET", body } = {}) {
  const headers = { ...(method === "GET" ? {} : { "x-xdcstore": "1" }), ...(body ? { "content-type": "application/json" } : {}) };
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined }).catch(() => { throw new Error(trouble()); });
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; throw new Error("signed out"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || trouble(res.status)), { ask: data.ask });
  return data;
}
function say(text) {
  $("#status").textContent = "";
  setTimeout(() => { $("#status").textContent = text; }, 50);
}
const SITE = document.title.split(" · ").slice(1).join(" · "); // the store's name, as the server put it into the title
function show(title, ...kids) {
  document.title = `${title} · ${SITE}`;
  main.replaceChildren(...kids.flat(Infinity).filter(Boolean));
}
/** After a redraw that took away what was used. */
function focusTitle() {
  $("h1").tabIndex = -1;
  $("h1").focus();
}
/** Runs `fn` for a button; what goes wrong shows below it. */
function action(label, cls, fn) {
  const err = el("p", { class: "err", role: "alert", hidden: true });
  const b = el("button", { type: "button", class: cls, onclick: async () => {
    if (b.getAttribute("aria-disabled")) return;
    err.hidden = true;
    b.setAttribute("aria-disabled", "true");
    try { await fn(); } catch (e) { err.textContent = e.message; err.hidden = false; }
    b.removeAttribute("aria-disabled");
  } }, label);
  return el("div", { class: "act" }, b, err);
}
/** A question in the page's own dialog: resolves to true if the answer is yes. */
function sure(title, text, yes) {
  return new Promise((done) => {
    const d = el("dialog", { class: "sure", "aria-labelledby": "sure-title", onclose: () => { done(d.returnValue === "yes"); d.remove(); } },
      el("h2", { id: "sure-title" }, title), el("p", {}, text),
      el("form", { method: "dialog", class: "row end" }, el("button", { class: "btn", value: "no" }, "Cancel"), el("button", { class: "btn danger solid", value: "yes" }, yes)));
    document.body.append(d);
    d.showModal();
  });
}

const date = (t, year, zone) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: zone, ...(year || new Date(t).getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
const many = (n, one, more = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : more}`;
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs, ...kids) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
function icon(src, cls = "") {
  if (src) return el("img", { class: `ico ${cls}`, src, alt: "", width: 56, height: 56 });
  // an app that isn't in the store yet
  return el("span", { class: `ico blank ${cls}`, "aria-hidden": "true" }, svg("svg", { viewBox: "0 0 24 24" },
    svg("path", { d: "M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 2.3L18 7.6 12 11 6 7.6l6-3.3ZM5 9.3l6 3.4v6.6l-6-3.4V9.3Zm8 10v-6.6l6-3.4v6.6l-6 3.4Z" })));
}
const back = (href = "/developer", text = "Your apps") => el("a", { class: "back", href }, `‹ ${text}`);
const chevron = () => el("span", { class: "chev", "aria-hidden": "true" }, "›");
const https = (u) => (typeof u === "string" && u.startsWith("https://") ? u : null);

const STATUS = {
  first: ["Waiting for a first look", "info"], rejected: ["Not accepted", ""],
  checking: ["Being checked", "info"], failed: ["Needs a fix", "error"], changes: ["Changes asked for", "warn"],
  waiting: ["Waiting for review", "info"], approved: ["Approved", "ok"], listed: ["In the store", "ok"], gone: ["Not in the store anymore", ""],
  links: ["Waiting for a reviewer", "info"],
  closed: ["Not accepted", ""], withdrawn: ["Withdrawn", ""], unknown: ["Can't be read right now", ""],
};
const badge = (status) => { const [text, cls] = STATUS[status] || STATUS.unknown; return el("span", { class: `badge ${cls}` }, text); };
const stars = (n) => el("span", { class: "stars", role: "img", "aria-label": many(n, "star") }, "★".repeat(n) + "☆".repeat(5 - n));

// ---------- your apps ----------
async function home() {
  const d = await api("/api/dev/apps");
  const row = (href, ic, ...text) => el("li", {}, el(href ? "a" : "div", { class: "arow", href }, ic, el("div", {}, ...text), href ? chevron() : null));
  const subs = d.submissions.filter((s) => s.status !== "listed"); // those are below, as apps
  const asked = d.requests.filter((r) => !d.apps.some((a) => a.id === r.id));
  const first = d.first_look;
  const empty = !subs.length && !first.length && !asked.length && !d.apps.length;
  show("Your apps",
    el("h1", {}, "Your apps"),
    el("p", { class: "lead" }, empty ? "See how your apps are doing, and change what the store says about them." : "What you submitted and what you claimed."),
    el("div", { class: "acts" },
      d.open ? el("a", { class: "btn primary", href: "/developer/submit" }, "Submit an app")
        : el("span", { class: "btn primary", "aria-disabled": "true" }, "Submit an app", el("span", { class: "soon" }, "Soon")),
      el("a", { class: `btn${d.open ? "" : " primary"}`, href: "/developer/claim" }, "Claim an app")),
    empty ? el("div", { class: "card hello" }, el("p", {}, el("b", {}, "Is an app of yours in the store already? "), "Claim it, and you see its downloads, ratings and reviews here."),
      el("p", {}, el("b", {}, "Made something new? "), d.open ? "Submit it. Best from a repository with releases, then updates come to the store by themselves." : "Submitting opens soon.")) : null,
    subs.length || first.length ? [el("h2", { class: "sect" }, "Submissions"), el("ul", { class: "card rows", role: "list" }, first.map((w) => row(`/developer/waiting/${w.id}`, icon(),
      el("b", {}, w.name), el("p", { class: "sm" }, `${w.is_update || w.pr ? "Change" : "New app"} · ${w.state === "waiting" ? "sent" : "decided"} ${date(w.created_at * 1000)}`), badge(w.state === "waiting" ? "first" : "rejected"))), subs.map((s) => row(`/developer/submission/${s.pr}`, icon(s.icon),
      el("b", {}, s.name), el("p", { class: "sm" }, `${s.is_update ? "Change" : "New app"} · sent ${date(s.created_at * 1000)}`), badge(s.status))))] : null,
    asked.length ? [el("h2", { class: "sect" }, "Claims"), el("ul", { class: "card rows", role: "list" }, asked.map((r) => row(r.state === "declined" ? `/developer/claim?app=${encodeURIComponent(r.id)}` : null, icon(r.icon),
      el("b", {}, r.name), r.state === "open" ? el("span", { class: "badge info" }, "A reviewer looks at it")
        : [el("span", { class: "badge" }, "Not accepted"), r.provable ? el("p", { class: "sm" }, "You can still show it with your repository.") : null])))] : null,
    d.apps.length ? [el("h2", { class: "sect" }, "In the store"), el("ul", { class: "card rows", role: "list" }, d.apps.map((a) => (a.gone
      ? row(null, icon(), el("b", {}, a.name), el("p", { class: "sm" }, "Not in the store anymore, or not yet"))
      : row(`/developer/app/${encodeURIComponent(a.id)}`, icon(a.icon), el("b", {}, a.name),
        el("p", { class: "sm" }, [a.version && `Version ${a.version.replace(/^v/, "")}`, a.rating ? `★ ${a.rating.average.toFixed(1)} (${many(a.rating.count, "rating")})` : "No ratings yet"].filter(Boolean).join(" · ")),
        d.counting ? el("p", { class: "sm" }, `${many(a.downloads.month, "download")} in 30 days`) : null))))] : null,
    d.links.length ? [el("h2", { class: "sect" }, "Your page in the store"), el("ul", { class: "card rows", role: "list" }, row("/developer/links", linkIcon(),
      el("b", {}, "Website and donation link"), ...linksState(d.links)))] : null);
}

// ---------- the links on your page in the store ----------
const linkIcon = () => el("span", { class: "ico blank", "aria-hidden": "true" }, svg("svg", { viewBox: "0 0 24 24" },
  svg("path", { d: "M17 7h-4v2h4a3 3 0 0 1 0 6h-4v2h4a5 5 0 0 0 0-10Zm-6 8H7a3 3 0 0 1 0-6h4V7H7a5 5 0 0 0 0 10h4v-2Zm-3-4h8v2H8v-2Z" })));
function linksState(accounts) {
  const has = accounts.filter((a) => a.website || a.donate);
  const hosts = has.flatMap((a) => [a.website, a.donate]).filter(Boolean).map((u) => new URL(u).hostname);
  return [el("p", { class: "sm" }, hosts.length ? [...new Set(hosts)].join(", ") : "Visitors see them above your apps."),
    accounts.some((a) => a.waiting) ? badge("links") : accounts.some((a) => a.declined) ? badge("rejected") : null];
}
/** What somebody entered last: what waits, or else what is public. */
const entered = (a) => a.waiting || a;
const filled = (a) => Boolean(entered(a).website || entered(a).donate);
const unproven = (a) => el("section", { class: "card" }, el("div", { class: "ch" }, el("h2", {}, a.name)), el("p", { class: "sm" }, a.account),
  el("p", {}, `You manage an app from here, but the store doesn't know yet that the whole account “${a.name}” is yours. Show it with a code in the account's description, then you can set its links.`),
  el("a", { class: "btn wide", href: `/developer/claim?app=${encodeURIComponent(a.app)}` }, "Show that it's yours"));
/** The links of one account, or of several that have the same ones. */
function linksCard(accounts) {
  const main = accounts.find(filled) || accounts[0], from = entered(main), several = accounts.length > 1;
  const waiting = accounts.some((a) => a.waiting), declined = accounts.find((a) => a.declined)?.declined;
  const without = filled(main) ? accounts.filter((a) => !filled(a)) : [];
  const id = accounts[0].account.replace(/[^a-z0-9]/g, "-");
  const field = (name, label, hint) => {
    const input = el("input", { id: `${id}-${name}`, type: "url", inputmode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 300, placeholder: "https://", value: from[name], "aria-describedby": `${id}-${name}-hint` });
    return [input, el("div", { class: "lfield" }, el("label", { for: input.id }, label), input, el("p", { class: "sm", id: `${id}-${name}-hint` }, hint))];
  };
  const [website, w] = field("website", "Website", "Your homepage, blog or profile.");
  const [donate, g] = field("donate", "Donation link", "For example Liberapay, Ko-fi or Open Collective. It shows on your page and with each of your apps.");
  // "ada.example" is what people type
  const full = (input) => { const v = input.value.trim(); return !v || /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`; };
  const send = async (links, said) => {
    let waits = false;
    for (const a of accounts) {
      const { website, donate } = links(a);
      waits = (await api("/api/dev/links", { method: "PUT", body: { account: a.account, website, donate } })).waiting || waits;
    }
    await linksPage(!several);
    $(`#${id} h2`).focus();
    say(waits ? "Sent to a reviewer" : said);
  };
  return el("section", { class: "card", id },
    el("div", { class: "ch" }, el("h2", { tabindex: "-1" }, several ? "For all your accounts" : main.name), waiting ? badge("links") : null),
    accounts.map((a) => el("p", { class: "sm" }, a.account, https(a.page) ? [" · ", el("a", { href: a.page, target: "_blank", rel: "noopener", "aria-label": `See your page for ${a.account}` }, "See your page")] : null)),
    declined ? el("div", { class: "say" }, el("b", {}, "A reviewer didn't accept your links."), declined.note ? `\n${declined.note}` : "") : null,
    waiting ? el("p", { class: "say" }, "A reviewer looks at your new links first. Until then, your page stays as it is.") : null,
    without.length ? el("p", { class: "say" }, `${without.map((a) => a.account).join(" and ")} ${without.length > 1 ? "have" : "has"} no links yet. Save to use these there too.`) : null,
    w, g,
    el("div", { class: "row" },
      action(waiting ? "Send again" : "Save", "btn primary", () => send(() => ({ website: full(website), donate: full(donate) }), "Saved")),
      waiting ? action("Take back", "btn", () => send((a) => a, "Taken back")) : null));
}
/** Somebody with several accounts enters the links once for all, unless they want different ones. */
async function linksPage(apart) {
  const { accounts } = await api("/api/dev/links");
  const mine = accounts.filter((a) => a.proven), several = mine.length > 1;
  const differ = new Set(mine.filter(filled).map((a) => JSON.stringify([entered(a).website, entered(a).donate]))).size > 1;
  const draw = (apart) => show("Website and donation link", back(), el("h1", {}, "Website and donation link"),
    el("p", { class: "lead" }, "Visitors see these on your page in the store. A reviewer looks at new links before they show. Removing one counts at once."),
    accounts.length ? null : el("section", { class: "card" }, el("p", {}, "You need an app in the store first. If one is yours already, claim it."),
      el("a", { class: "btn wide", href: "/developer/claim" }, "Claim an app")),
    several && !apart ? linksCard(mine) : mine.map((a) => linksCard([a])),
    several ? el("button", { class: "btn wide", onclick: () => { draw(!apart); focusTitle(); } }, apart ? "Use the same links for all accounts" : "Use different links for each account") : null,
    accounts.filter((a) => !a.proven).map(unproven));
  draw(several && (apart || differ));
}

// ---------- one app ----------
/** Downloads per day as bars; the numbers of a day show above them on hover, touch or arrow keys. */
function chart(first, days) {
  const W = 340, H = 110, top = Math.max(4, Math.ceil(Math.max(...days) / 2) * 2), step = W / days.length;
  const day = (i) => date((first + i) * 86400000, false, "UTC"); // the days are counted in UTC
  const readout = el("p", { class: "sm readout", "aria-hidden": "true" }, "\u00a0");
  const bars = days.map((n, i) => {
    const h = (n * H) / top, x = i * step + 1, w = step - 2, r = Math.min(3, h);
    return svg("path", { class: "bar", d: n ? `M${x} ${H}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` : "" });
  });
  const line = (y) => svg("path", { class: "grid", d: `M0 ${y}H${W}` });
  const label = (x, y, text, anchor = "start") => svg("text", { x, y, "text-anchor": anchor }, text);
  const plot = svg("svg", { class: "plot", viewBox: `0 -4 ${W + 22} ${H + 24}`, role: "img", tabindex: "0",
    "aria-label": `Downloads per day from ${day(0)} to ${day(days.length - 1)}, at most ${Math.max(...days)}. Arrow keys go through the days.` },
  line(0), line(H / 2), line(H), ...bars, label(W + 5, 4, top), label(W + 5, H / 2 + 4, top / 2), label(W + 5, H + 4, "0"), label(0, H + 16, day(0)), label(W, H + 16, day(days.length - 1), "end"));
  let at = null;
  const pick = (i) => {
    at = i;
    bars.forEach((b, j) => b.classList.toggle("dim", i !== null && j !== i));
    readout.textContent = i === null ? "\u00a0" : `${day(i)}: ${many(days[i], "download")}`;
  };
  const from = (e) => { const b = plot.getBoundingClientRect(); pick(Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - b.left) / b.width) * (W + 22) / step)))); };
  plot.addEventListener("pointermove", from);
  plot.addEventListener("pointerdown", from);
  plot.addEventListener("pointerleave", () => pick(null));
  plot.addEventListener("blur", () => pick(null));
  plot.addEventListener("keydown", (e) => {
    const to = { ArrowLeft: (at ?? days.length) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: days.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(Math.max(0, Math.min(days.length - 1, to)));
    say(readout.textContent);
  });
  const table = el("details", { class: "more" }, el("summary", {}, "As a table"), el("table", {},
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Day"), el("th", { scope: "col", class: "num" }, "Downloads"))),
    el("tbody", {}, days.map((n, i) => el("tr", {}, el("th", { scope: "row" }, day(i)), el("td", { class: "num" }, n))).reverse())));
  return [readout, plot, table];
}
function versions(a) {
  const first = a.first_look, own = first || a.waiting?.find((w) => w.mine);
  return el("section", { class: "card" }, el("h2", {}, "Versions"), el("ul", { class: "vers", role: "list" },
    a.waiting ? null : el("li", { class: "ver" }, el("p", { class: "sm" }, "We can't see right now whether a change is waiting for a review. Please look again in a minute.")),
    first ? el("li", { class: "ver" }, el("div", {}, el("b", {}, "Your change"), el("p", { class: "sm" }, "Not public yet · ", el("a", { href: `/developer/waiting/${first.id}` }, "See how it goes"))), badge("first")) : null,
    (a.waiting || []).map((w) => el("li", { class: "ver" }, el("div", {}, el("b", {}, w.version && w.version !== a.version ? w.version.replace(/^v/, "") : "A change"),
      el("p", { class: "sm" }, w.mine ? "Sent by you" : "Not sent from this account", " · ",
        w.mine ? el("a", { href: `/developer/submission/${w.pr}` }, "See how it goes") : https(w.url) ? el("a", { href: w.url, target: "_blank", rel: "noopener" }, "See it on GitHub") : `#${w.pr}`)), badge(w.status))),
    el("li", { class: "ver" }, el("div", {}, el("b", {}, a.version ? a.version.replace(/^v/, "") : "Current version"),
      a.released_at ? el("p", { class: "sm" }, `Released ${date(a.released_at)}`) : null), badge("listed"))),
  a.watched ? el("p", { class: "sm" }, "The store looks for new releases by itself. Each one is checked and reviewed before it replaces this version.") : null,
  a.open && !own ? el("a", { class: "btn wide", href: `/developer/submit?app=${encodeURIComponent(a.id)}` }, "Change the store page") : null);
}
function polishedCard(a) {
  const p = a.polished;
  const head = el("h2", {}, "Polished badge");
  const more = a.store ? el("p", { class: "sm" }, el("a", { href: a.store.replace(/#.*/, "#polished"), target: "_blank", rel: "noopener" }, "What the badge asks for")) : null;
  if (!p) return el("section", { class: "card" }, head, el("p", {}, "Nobody has looked at this app for the badge yet."), more);
  const v = (x) => String(x || "").replace(/^v/, "");
  const old = p.version && a.version && v(p.version) !== v(a.version);
  const items = (list) => el("ul", { class: "missing", role: "list" }, list.map((m) => el("li", {}, el("b", {}, m.title), el("p", {}, m.text), m.details ? el("p", { class: "sm" }, m.details) : null)));
  const ideas = Array.isArray(p.ideas) ? p.ideas : [];
  const n = p.big.length;
  return el("section", { class: "card", id: "polished" }, el("div", { class: "ch" }, head, p.badge ? el("span", { class: "badge ok" }, "Has the badge") : n ? el("span", { class: "badge" }, `${n} to go`) : null),
    p.summary ? el("p", {}, p.summary) : null,
    old ? el("p", { class: "sm" }, `Looked at with version ${v(p.version)}, so some of this may be solved already.`) : null,
    n ? [el("h3", {}, p.badge ? "Worth fixing" : "Needed for the badge"), items(p.big)] : p.badge ? null : el("p", {}, "Nothing big is missing."),
    p.small.length ? [el("h3", {}, "Small things"), items(p.small)] : null,
    ideas.length ? [el("h3", {}, "Ideas"), el("ul", { class: "ideas" }, ideas.map((i) => el("li", {}, i)))] : null, more);
}
async function oneApp(id) {
  const a = await api(`/api/dev/apps/${encodeURIComponent(id)}`);
  const month = a.downloads.days.reduce((x, y) => x + y, 0), r = a.rating, most = r ? Math.max(1, ...r.histogram) : 1;
  show(a.name, back(),
    el("div", { class: "head" }, icon(a.icon, "l"), el("div", {}, el("h1", {}, a.name),
      el("p", { class: "sm" }, https(a.source) ? el("a", { href: a.source, target: "_blank", rel: "noopener" }, a.source.replace("https://", "")) : null),
      a.store ? el("p", { class: "sm" }, el("a", { href: a.store, target: "_blank", rel: "noopener" }, "See it in the store")) : null,
      a.unproven ? el("p", { class: "sm" }, el("a", { href: `/developer/claim?app=${encodeURIComponent(a.id)}` }, "Show that its source code is yours")) : null)),
    el("div", { class: "cols" },
      el("div", {}, versions(a),
        el("section", { class: "card" }, el("h2", {}, "Downloads"), a.counting ? [
          el("div", { class: "nums" }, el("div", {}, el("b", {}, month.toLocaleString("en")), el("span", { class: "sm" }, "last 30 days")),
            el("div", {}, el("b", {}, a.downloads.total.toLocaleString("en")), el("span", { class: "sm" }, "in total"))),
          a.downloads.total ? chart(a.downloads.first_day, a.downloads.days) : null,
          el("p", { class: "sm" }, "Taps on “Get” in the store, each visitor once an hour. Only you and the store's reviewers see these numbers.")]
          : el("p", { class: "sm" }, "This store doesn't count downloads."))),
      el("div", {}, el("section", { class: "card" }, el("div", { class: "ch" }, el("h2", {}, "Ratings"), r ? el("span", {}, el("b", {}, `★ ${r.average.toFixed(1)}`), el("span", { class: "sm" }, ` from ${r.count}`)) : null),
        r ? el("ul", { class: "dist", role: "list" }, [5, 4, 3, 2, 1].map((s) => { const n = r.histogram[s - 1]; const bar = el("i", {}); bar.style.width = `${(100 * n) / most}%`;
          return el("li", { "aria-label": `${many(s, "star")}: ${n}` }, el("span", {}, `${s} ★`), el("span", { class: "track" }, bar), el("span", {}, n)); })) : el("p", { class: "sm" }, "No ratings yet."),
        el("h2", {}, "Reviews"), a.reviews.length ? a.reviews.map((v) => el("article", { class: "rev" }, v.stars ? stars(v.stars) : null,
          el("span", { class: "sm" }, ` ${v.name} · ${date(v.date * 1000)}`), el("p", {}, v.body))) : el("p", { class: "sm" }, "No reviews yet.")),
      polishedCard(a))),
    el("div", { class: "foot" }, action("Stop managing this app", "btn danger", async () => {
      if (!await sure("Stop managing this app?", `${a.name} stays in the store. You can claim it again later.`, "Stop managing")) return;
      await api(`/api/dev/apps/${encodeURIComponent(id)}`, { method: "DELETE" });
      location.href = "/developer";
    })));
}

// ---------- claiming ----------
async function claim() {
  const d = await api("/api/dev/claim");
  const wanted = new URLSearchParams(location.search).get("app");
  const first = d.apps.find((a) => a.id === wanted);
  if (first) return claimApp(d, first);
  const list = el("ul", { class: "card rows", role: "list" });
  const draw = (q) => {
    const words = q.toLowerCase().split(/[\s/]+/).filter((w) => w && !/^(https?:|github\.com|codeberg\.org)$/.test(w));
    const hits = d.apps.filter((a) => !a.mine && words.every((w) => `${a.name} ${a.id} ${a.source || ""}`.toLowerCase().includes(w)));
    list.replaceChildren(...hits.slice(0, 30).map((a) => el("li", {}, el("a", { class: "arow", href: `?app=${encodeURIComponent(a.id)}` }, icon(a.icon),
      el("div", {}, el("b", {}, a.name), el("p", { class: "sm" }, (a.source || "No public source code").replace("https://", ""))), chevron()))));
    if (!hits.length) list.append(el("li", { class: "none" }, "No app in the store matches."));
    else if (hits.length > 30) list.append(el("li", { class: "none sm" }, `${hits.length - 30} more. Type a few letters to find yours.`));
    return hits.length;
  };
  let typing; // screen readers hear the count once typing pauses
  draw("");
  show("Claim an app", back(), el("h1", {}, "Claim an app"),
    el("p", { class: "lead" }, "Is an app of yours in the store, but somebody else added it? Show that its source code is yours. Then you see its numbers here and can change its store page."),
    el("label", { class: "find" }, el("span", { class: "visually-hidden" }, "Find your app"),
      el("input", { type: "search", placeholder: "App, or your name on GitHub or Forgejo", autocomplete: "off", oninput: (e) => {
        const n = draw(e.target.value);
        clearTimeout(typing);
        typing = setTimeout(() => say(n ? many(n, "app") : "No app in the store matches."), 500);
      } })), list);
}
function copyButton(text) {
  const b = el("button", { class: "btn", type: "button", onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; say("Copied"); }
    catch { b.textContent = "Select it"; say("Copying didn't work. Select the text instead."); }
    setTimeout(() => { b.textContent = "Copy"; }, 1500);
  } }, "Copy");
  return b;
}
function claimApp(d, a) {
  const ask = askCard(d, a, !a.host);
  const head = [back("/developer/claim", "Another app"), el("div", { class: "head" }, icon(a.icon, "l"), el("div", {}, el("h1", {}, `Claim ${a.name}`),
    a.source ? el("p", { class: "sm" }, a.source.replace("https://", "")) : null))];
  if (!a.host) return show(`Claim ${a.name}`, ...head, ask);
  const beside = d.apps.filter((x) => !x.mine && x.id !== a.id && x.host === a.host && `${x.owner}/${x.repo}`.toLowerCase() === `${a.owner}/${a.repo}`.toLowerCase()).length;
  const others = d.apps.filter((x) => !x.mine && x.id !== a.id && x.host === a.host && x.owner.toLowerCase() === a.owner.toLowerCase()).length;
  let way = "profile";
  const code = (text) => el("div", { class: "codebox" }, el("code", {}, text), copyButton(text));
  const opt = (value, title, ...kids) => {
    const radio = el("input", { type: "radio", name: "way", value, checked: value === way, onchange: () => { way = value; for (const o of form.querySelectorAll(".opt")) o.classList.toggle("on", $("input", o).checked); } });
    return el("div", { class: `opt${value === way ? " on" : ""}` }, el("label", {}, radio, el("b", {}, title)), el("div", { class: "body" }, ...kids));
  };
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  const form = el("section", { class: "card", role: "radiogroup", "aria-label": "How you show it" },
    opt("profile", others ? `All apps of “${a.owner}”` : `With the ${a.host} account`,
      el("p", {}, "Put this code anywhere in the ", link(a.profile_url, `description of “${a.owner}” on ${a.host}`), ". For an organisation, in the organisation's description."),
      others ? el("p", { class: "sm" }, `This also claims ${many(others, "other app")} from there.`) : null, code(d.code)),
    opt("repository", beside ? "All apps of this repository" : "Only this app",
      el("p", {}, "Add a file ", el("code", {}, d.file), " with this text at the top of ", link(a.file_url, "its repository"), ", on the main branch."),
      beside ? el("p", { class: "sm" }, `This also claims ${many(beside, "other app")} from there.`) : null, code(d.file_text.trim())));
  const done = el("div", {});
  show(`Claim ${a.name}`, ...head, el("p", { class: "lead" }, "Show that its source code is yours, in one of two ways:"), form, done,
    action("Check now", "btn primary big wide", async () => {
      try {
        const { claimed, unsure = [], left = [] } = await api("/api/dev/claim", { method: "POST", body: { app: a.id, way } });
        const names = claimed.map((c) => c.name);
        const some = (list) => list.slice(0, 12).join(", ") + (list.length > 12 ? ` and ${list.length - 12} more` : "");
        show("Claimed", el("section", { class: "card done" }, el("span", { class: "dot ok big", "aria-hidden": "true" }, "✓"), el("h1", { tabindex: "-1" }, claimed.length === 1 ? `${names[0]} is yours` : `${claimed.length} apps are yours`),
          claimed.length > 1 ? el("p", {}, some(names)) : null,
          unsure.length ? el("p", {}, el("b", {}, "Not checked: "), `${some(unsure)}. The server with the source code didn't answer. Leave the code there and claim again in a few minutes.`) : null,
          left.length ? el("p", {}, el("b", {}, "Not claimed: "), `${some(left)}. The version in the store isn't in the releases, as the file it was then. Claim ${left.length === 1 ? "it" : "them"} one by one to ask a reviewer.`) : null,
          unsure.length ? null : el("p", { class: "sm" }, "You can take the code out again now."),
          el("a", { class: "btn primary", href: claimed.length === 1 ? `/developer/app/${encodeURIComponent(claimed[0].id)}` : "/developer" }, claimed.length === 1 ? "See your app" : "See your apps")));
        $("h1").focus();
      } catch (e) {
        if (e.ask) ask.open = true;
        throw e;
      }
    }),
    el("p", { class: "sm after" }, `The code only works for your account, until ${date(d.expires * 1000)}. It isn't a secret, and you can take it out again afterwards.`), ask);
}
function askCard(d, a, open) {
  if (d.asked.includes(a.id)) return el("section", { class: "card ask" }, el("h2", {}, "A reviewer looks at it"), el("p", {}, "You asked already. You see the answer under ", el("a", { href: "/developer" }, "Your apps"), "."));
  // kept in this tab until it is sent, also when the sign-in ran out meanwhile
  const kept = `xdcstore-ask:${d.me}:${a.id}`;
  const keep = (text) => { try { if (text) sessionStorage.setItem(kept, text); else sessionStorage.removeItem(kept); } catch { /* private mode */ } };
  const note = el("textarea", { rows: 3, maxlength: 500, id: "ask-note", oninput: () => keep(note.value) });
  try { note.value = sessionStorage.getItem(kept) || ""; } catch { /* private mode */ }
  open ||= Boolean(note.value);
  const box = el("details", { class: "card ask", open }, el("summary", {}, el("h2", {}, a.host ? "Can't do either?" : "Ask a reviewer")),
    el("p", {}, !a.host ? "Its source code isn't on GitHub or a Forgejo server that the store knows, so a reviewer looks at it by hand." : "A reviewer can look at it by hand. The app stays in the store meanwhile."),
    el("label", { for: "ask-note" }, "How can we see that it is yours?"), note,
    action("Ask a reviewer", "btn", async () => {
      await api("/api/dev/claim/ask", { method: "POST", body: { app: a.id, note: note.value } });
      keep("");
      const title = el("h2", { tabindex: "-1" }, "Sent");
      box.replaceChildren(title, el("p", {}, "You see the answer under ", el("a", { href: "/developer" }, "Your apps"), "."));
      title.focus();
    }));
  return box;
}

// ---------- one submission ----------
const step = (mark, cls, title, ...kids) => el("li", {}, el("span", { class: `dot ${cls}`, "aria-hidden": "true" }, mark), el("div", {}, el("b", {}, title), ...kids));
const small = (...text) => el("p", { class: "sm" }, ...text);
/** Where it ends, shown from the start. */
const lastStep = (number, isUpdate, over, s = {}) => step(s.live_at != null ? "✓" : number, s.live_at != null ? "ok" : over ? "now" : "", isUpdate ? "Change is live in the store" : "In the store",
  s.live_at == null ? small(over ? "Usually within an hour" : "Usually within an hour after the approval")
    : [s.live_at ? small(`Since ${date(s.live_at * 1000)}`) : null, s.status === "gone" ? small("The app isn't in the store anymore.") : s.store ? el("p", {}, el("a", { href: s.store }, "See it in the store")) : null]);
async function submission(n) {
  const s = await api(`/api/dev/submissions/${n}`);
  const open = ["checking", "failed", "changes", "waiting"].includes(s.status), over = ["approved", "listed", "gone"].includes(s.status);
  const w = s.first_look;
  const edit = (label, cls) => el("a", { class: `btn ${cls}`, href: w ? `/developer/waiting/${w.id}` : `/developer/submit?pr=${n}` }, w ? "See your change" : label);
  const again = () => action("Check again", "btn", async () => {
    const r = await api(`/api/dev/submissions/${n}/recheck`, { method: "POST" });
    if (r?.waiting) { location.href = `/developer/waiting/${r.waiting}`; return; } // a new release that nobody has seen yet
    await submission(n); focusTitle(); say("The checks run again"); });
  const list = (items) => (items?.length ? el("ul", { class: "finds" }, items.map((t) => el("li", {}, t))) : null);
  const buttons = (first) => el("div", { class: "row" }, edit("Change it", first ? "primary" : ""), again());
  const how = "Publish a new release and check again.";
  const steps = [step("✓", "ok", "Sent", small(date(s.created_at * 1000))), step("✓", "ok", "First look by a reviewer")];
  if (s.ok) steps.push(step("✓", "ok", "Automatic checks passed", s.hints?.length ? el("details", { class: "more" }, el("summary", {}, many(s.hints.length, "hint")), list(s.hints)) : null));
  else if (s.status === "failed" || (s.errors?.length && open)) steps.push(step("!", "bad", "The automatic checks found a problem", list(s.errors), s.status === "failed" ? [el("p", { class: "sm" }, how), buttons(true)] : null));
  else if (open) steps.push(step(String(steps.length + 1), "now", "Automatic checks", el("p", { class: "sm" }, "They take a few minutes. You don't have to wait here.")));
  if (s.asked && open) steps.push(step(s.asked.answered ? "✓" : "!", s.asked.answered ? "ok" : "warn", "Changes asked for", el("p", { class: "sm" }, `${date(s.asked.at * 1000)}, by a reviewer`),
    el("p", { class: "say" }, s.asked.note), s.status === "changes" ? buttons(true) : null));
  if (s.status === "waiting") steps.push(step(String(steps.length + 1), "now", s.asked ? "Waiting for the next look" : "Waiting for a reviewer", el("p", { class: "sm" }, "They try the app with several people in a simulated chat.")));
  else if (open) steps.push(step(String(steps.length + 1), "", "Review"));
  if (over) steps.push(step("✓", "ok", "Automatic checks and review", small("Approved")));
  if (over || open) steps.push(lastStep(String(steps.length + 1), s.is_update, over, s));
  else if (s.status === "closed") steps.push(step("–", "", "Not accepted", small("The reason is in the public discussion, linked below.")));
  else if (s.status === "withdrawn") steps.push(step("–", "", "Withdrawn"));
  show(s.name, back(), el("div", { class: "head" }, icon(s.icon, "l"), el("div", {}, el("h1", {}, s.name),
    el("p", { class: "sm" }, [s.is_update ? "Change of an app in the store" : "New app", s.version && `version ${s.version.replace(/^v/, "")}`].filter(Boolean).join(" · ")))),
  w && open ? el("p", { class: "card", id: "first-look" }, "Your change waits for a first look by a reviewer. It isn't public yet. ", el("a", { href: `/developer/waiting/${w.id}` }, "See your change")) : null,
  el("section", { class: "card" }, el("div", { class: "ch" }, el("h2", {}, "Where it is"), badge(s.status)),
    s.status === "unknown" ? el("p", {}, "We can't read it right now. Please try again in a few minutes.") : el("ol", { class: "steps", role: "list" }, steps),
    s.status === "waiting" ? buttons(false) : null),
  el("p", { class: "sm after" }, "Submissions are public. ", https(s.url) ? el("a", { href: s.url, target: "_blank", rel: "noopener" }, s.forge === "github" ? "See it on GitHub" : "See the public page") : null),
  open ? action("Withdraw this submission", "btn danger", async () => {
    if (!await sure("Withdraw this submission?", "Nobody reviews it then. What you sent stays visible in the public history.", "Withdraw")) return;
    await api(`/api/dev/submissions/${n}`, { method: "DELETE" });
    await submission(n);
    focusTitle();
    say("Withdrawn");
  }) : null);
}

// ---------- something that waits for a first look ----------
async function waiting(id) {
  const w = await api(`/api/dev/waiting/${id}`);
  const change = w.is_update || w.pr, no = w.state === "rejected";
  const gone = async () => { await api(`/api/dev/waiting/${id}`, { method: "DELETE" }); location.href = w.pr ? `/developer/submission/${w.pr}` : "/developer"; };
  show(w.name, w.pr ? back(`/developer/submission/${w.pr}`, "Submission") : back(), el("div", { class: "head" }, icon(null, "l"), el("div", {}, el("h1", {}, w.name), el("p", { class: "sm" }, change ? "Change" : "New app"))),
    el("section", { class: "card" }, el("div", { class: "ch" }, el("h2", {}, "Where it is"), badge(no ? "rejected" : "first")),
      el("ol", { class: "steps", role: "list" }, no ? [
        step("–", "", "A reviewer didn't accept it", el("p", { class: "sm" }, date(w.created_at * 1000)), w.note ? el("p", { class: "say" }, w.note) : null,
          el("p", { class: "sm" }, "It was never public. We deleted your texts and the files."))] : [
        step("✓", "ok", "Sent", el("p", { class: "sm" }, date(w.created_at * 1000))),
        step("2", "now", "First look by a reviewer", el("p", { class: "sm" }, "Until then only our reviewers can see it. You can still change it or take it back.")),
        step("3", "", "Automatic checks and review", small("From here on it is public.")), lastStep("4", w.is_update)]),
      no ? null : el("div", { class: "row" }, el("a", { class: "btn", href: `/developer/submit?waiting=${id}` }, "Change it"))),
    no ? action("Remove from the list", "btn", gone) : action("Take it back", "btn danger", async () => {
      if (await sure("Take it back?", "We delete the texts and files you sent. Only our reviewers could see them.", "Take it back")) await gone();
    }));
}

const [, , page, arg] = location.pathname.split("/");
const route = { app: async () => oneApp(decodeURIComponent(arg)), claim, links: () => linksPage(), submission: () => submission(Number(arg)), waiting: () => waiting(Number(arg)) }[page] || home;
$(`#nav-${page === "claim" ? "claim" : "apps"}`).setAttribute("aria-current", "page");
// Back shows a page as it was; what is on it may have changed since
addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
route().catch((e) => { if (e instanceof URIError) e.message = "There is no such page."; if (e.message !== "signed out") show("Your apps", back(), el("p", { class: "card empty" }, e.message)); });
