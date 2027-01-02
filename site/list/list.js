// The small store behind the link of an app list: only the apps somebody chose, for children, grandparents, a group.
// The service shows it at <service>/list/<key>, which also works in Delta Chat Desktop (server/src/shared.rs). Links from
// before that, <store>/list/#<key>, show the same page from the store.
// No search, no sign-in, and no way into the whole store. It saves nothing on the device.
// Like the store itself it has to work in Delta Chat's app picker (docs/delta-chat-xdc-handling.md): one page, Get is a
// plain link to the .xdc, and every other address opens the browser.
"use strict";

const $ = (sel) => document.querySelector(sel);
const meta = (name) => $(`meta[name="${name}"]`).content.trim().replace(/\/+$/, "");
const onService = !!meta("xdcstore-store");
const STORE = new URL(onService ? `${meta("xdcstore-store")}/` : "../", location.href); // the addresses in apps.json are relative to the store
const SERVICE = onService ? location.origin : meta("xdcstore-service");
const ua = navigator.userAgent;
const androidWebView = /Android/i.test(ua) && /; wv\)/.test(ua);
if (androidWebView) document.documentElement.classList.add("android-picker"); // see style.css
const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const inPicker = androidWebView || (isIOS && !/Safari\//.test(ua) && !standalone); // most likely

let key = keyInAddress();
let list = null; // { name, note, apps }
let state = "loading"; // loading, ok, gone, failed
let loadedAt = 0;
let catalog = null;
let operator = {};

function keyInAddress() { return (onService ? location.pathname.match(/\/list\/([0-9a-f]{32})\/?$/) : location.hash.match(/^#([0-9a-f]{32})$/))?.[1] || null; }
const link = () => list?.link || `${SERVICE}/list/${key}`; // the one that works everywhere
// Texts come from other people, so they only ever go into the page as text
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k.startsWith("on") ? e.addEventListener(k.slice(2), v) : e.setAttribute(k, v);
  e.append(...kids.filter((k) => k !== null));
  return e;
}
function say(text) {
  $("#status").textContent = "";
  setTimeout(() => { $("#status").textContent = text; }, 50);
}
const address = (path) => new URL(path, STORE).href;
const https = (url) => (typeof url === "string" && /^https:\/\//.test(url) ? url : null);
const email = (v) => (typeof v === "string" && /^[^\s@<>?&#%]+@[^\s@<>?&#%]+$/.test(v) ? v : null);

// ---------- loading ----------
async function getJson(path) {
  const r = await fetch(address(path), { cache: "no-cache" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function loadList() {
  const mine = key;
  let next = "failed";
  try {
    if (!mine) next = "gone";
    else if (SERVICE) {
      // Delta Chat on Android keeps an answer for an hour, and a changed address makes it ask again
      const res = await fetch(`${SERVICE}/list/${mine}/list.json?${Math.floor(Date.now() / 60_000)}`, { cache: "no-store", referrerPolicy: "no-referrer" });
      const text = await res.text();
      // there every answer looks like a good one, and what went wrong is plain text
      if (res.status === 404 || (androidWebView && /response code: 404/.test(text))) next = "gone";
      else {
        const l = JSON.parse(text);
        if (!Array.isArray(l.apps) || typeof l.name !== "string") throw new Error(`HTTP ${res.status}`);
        if (mine === key) list = l;
        next = "ok";
      }
    }
  } catch { /* failed */ }
  if (mine !== key) return;
  if (next === "gone") list = null;
  loadedAt = Date.now();
  if (next !== "failed" || !list) state = next; // without a connection, what was there stays
}
async function loadCatalog() {
  if (!catalog) catalog = (await getJson("apps.json")).apps;
}
async function load() {
  await Promise.all([loadList(), loadCatalog().catch(() => { state = "failed"; })]);
  if (state === "ok" && !catalog) state = "failed";
}
/** The apps of the list that are in the store. Variants of one app are one app there, and the main one stands for all. */
function apps() {
  const found = list.apps.map((id) => {
    const app = catalog.find((a) => a.id === id), group = app?.edition?.group || (app ? null : id);
    const variants = group ? catalog.filter((a) => a.edition?.group === group) : [];
    return variants.find((a) => a.edition.main) || variants[0] || app;
  });
  return [...new Set(found.filter(Boolean))];
}

// ---------- an app ----------
const subtitleOf = (app) => app.subtitle || app.description.split(". ")[0];
const sizeOf = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const icon = (app) => el("img", { class: "icon", src: address(app.thumb || app.icon || "icons/icon-192.png"), alt: "", width: 84, height: 84, loading: "lazy" });
// The same count as in the store (countDownload in app.js)
function count(app) {
  const url = https(operator.downloads_url);
  if (url) fetch(`${url.replace(/\/+$/, "")}/api/downloads/${encodeURIComponent(app.id)}/count?t=${Date.now()}`,
    { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", keepalive: true }).catch(() => {});
}
// On an iPhone's home screen there are no downloads: there the file goes to the share sheet, as in the store
const files = new Map();
async function shareFile(app, button) {
  try {
    if (!files.has(app.id)) {
      button.textContent = "Loading…";
      const r = await fetch(address(app.xdc));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      files.set(app.id, new File([await r.blob()], app.xdc.split("/").pop(), { type: "application/octet-stream" }));
    }
    await navigator.share({ files: [files.get(app.id)] });
    button.textContent = "Get";
  } catch (e) { button.textContent = e.name === "AbortError" ? "Get" : files.has(app.id) ? "Save" : "Try again"; }
}
function getLink(app) {
  return el("a", { class: "big", href: address(app.xdc), "aria-label": `Get ${app.name}`, onclick: (e) => {
    count(app);
    if (isIOS && standalone && navigator.share) { e.preventDefault(); shareFile(app, e.currentTarget); }
  } }, "Get");
}

// ---------- pages ----------
const backButton = () => el("button", { class: "to-list", onclick: back }, `‹ ${list?.name || "Back"}`);
function footer() {
  const reach = email(operator.report_email) || email(operator.dmca_email) || email(operator.email);
  const imprint = https(operator.imprint_url);
  return el("footer", { class: "foot" },
    state === "ok" ? el("button", { onclick: () => go({ page: "report" }) }, "Report this list") : reach ? el("a", { href: `mailto:${reach}` }, "Contact") : null,
    imprint ? el("a", { href: imprint, rel: "noopener", target: "_blank" }, "Imprint")
      : operator.name ? el("button", { onclick: () => go({ page: "imprint" }) }, "Imprint") : null,
    el("button", { onclick: () => go({ page: "privacy" }) }, "Privacy"));
}
const message = (title, text, ...more) => [el("h1", { tabindex: "-1" }, title), el("p", { class: "note" }, text), ...more, footer()];

const pages = {
  list() {
    if (state === "gone") return message(key ? "This list isn't shared anymore" : "This link isn't complete",
      key ? "Ask the person who sent you the link. Apps you already have in your chats keep working." : "Ask the person who sent it to you to send it again.");
    if (state === "failed") return message("The list can't be loaded right now", "Please check your connection and try again.",
      el("button", { class: "big", onclick: async () => { await load(); render(); } }, "Try again"));
    const all = apps();
    return [
      el("h1", { tabindex: "-1" }, list.name),
      list.note ? el("p", { class: "note" }, list.note) : null,
      el("ul", { class: "cards", role: "list" }, ...all.map((app) => el("li", { class: "card" },
        el("div", { class: "card-top" }, icon(app), el("div", {},
          el("h2", {}, el("button", { "data-app": app.id, onclick: () => go({ page: "app", app: app.id }) }, app.name)), el("span", { class: "sub" }, subtitleOf(app)))),
        getLink(app)))),
      all.length ? null : el("p", { class: "note" }, "There are no apps in this list yet."),
      inPicker ? null : el("button", { class: "big soft", onclick: () => go({ page: "help" }) }, "How to use these apps"),
      footer(),
    ];
  },
  app(s) {
    const app = state === "ok" && apps().find((a) => a.id === s.app);
    if (!app) return pages.list(); // taken out of the list meanwhile
    return [
      backButton(),
      el("div", { class: "app-head" }, icon(app), el("div", {}, el("h1", { tabindex: "-1" }, app.name), el("span", { class: "sub" }, subtitleOf(app)))),
      getLink(app),
      app.before_you_start ? el("section", { class: "start-note" }, el("div", {}, el("h3", {}, "Before you start"), el("p", {}, app.before_you_start))) : null,
      app.screenshots?.length ? el("div", { class: "shots", role: "group", "aria-label": "Pictures of the app" }, ...app.screenshots.map((src, i) =>
        el("button", { class: "shot", onclick: (e) => openShot(shotButtons().indexOf(e.currentTarget)) },
          el("img", { src: address(src), alt: `${app.name}, picture ${i + 1}, view larger`, loading: "lazy", onerror: (e) => e.currentTarget.parentElement.remove() })))) : null,
      el("p", { class: "about-app" }, app.description),
      el("p", { class: "small" }, [app.author && `By ${app.author}`, sizeOf(app.size)].filter(Boolean).join(" · ")),
    ];
  },
  help() {
    const shown = el("code", { class: "address" }, link());
    return [
      backButton(),
      el("h1", { tabindex: "-1" }, "How to use these apps"),
      el("p", {}, "They run inside a chat, so that everyone in it can take part. You need a messenger for that, such as Delta Chat."),
      el("ol", { class: "steps" },
        el("li", {}, "In Delta Chat, open ", el("b", {}, "Settings → Advanced → App Picker URL"), " and put in this address:", shown,
          el("button", { class: "big soft", onclick: (e) => copy(link(), e.currentTarget, shown) }, "Copy the address")),
        el("li", {}, "Open a chat and choose to attach an ", el("b", {}, "App"), ". This list opens."),
        el("li", {}, "Tap ", el("b", {}, "Get"), " and send the app to the chat.")),
      el("p", { class: "small" }, "The address works on phones and computers. On a computer you can also tap Get here and drag the file into a chat."),
    ];
  },
  report() {
    const reach = email(operator.report_email) || email(operator.dmca_email) || email(operator.email);
    const write = reach ? el("p", { class: "small" }, "If something is wrong with an app, or you want to explain more, write to ", el("a", { href: `mailto:${reach}` }, reach), ".") : null;
    const head = [backButton(), el("h1", { tabindex: "-1" }, "Report this list")];
    // Delta Chat on Android can only fetch things. Any other address opens the browser there.
    if (androidWebView) return [...head, el("p", {}, "That doesn't work inside Delta Chat. It works in your browser."),
      el("a", { class: "big", href: `${location.pathname}?report${location.hash}` }, "Open the browser"), write];
    const problem = el("p", { class: "si-error", role: "alert" });
    const form = el("form", { onsubmit: async (e) => {
      e.preventDefault();
      const reason = form.querySelector("input:checked")?.value, button = form.querySelector(".big");
      problem.textContent = reason ? "" : "Please pick what is wrong.";
      if (!reason || button.disabled) return;
      button.disabled = true;
      try {
        const res = await fetch(`${SERVICE}/list/${key}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason }), referrerPolicy: "no-referrer" });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "");
        form.replaceWith(el("p", {}, "Thank you. Our moderators look at the list."));
        say("Thank you. Our moderators look at the list.");
      } catch (err) {
        problem.textContent = `Not sent. ${err instanceof TypeError || !err.message ? "Please check your connection and try again." : err.message}`;
        button.disabled = false;
      }
    } },
      el("fieldset", { class: "reasons" }, el("legend", {}, "What is wrong with its name or note?"),
        ...[["abusive", "It is hateful or insulting"], ["personal-data", "It has private details about somebody"], ["spam", "It is advertising or a scam"], ["other", "Something else"]]
          .map(([value, label]) => el("label", {}, el("input", { type: "radio", name: "reason", value }), label))),
      problem, el("button", { class: "big" }, "Send"),
      el("p", { class: "small" }, "We don't save who reported it. Moderators see the list, but not whose it is."));
    return [...head, form, write];
  },
  imprint: () => [backButton(), el("h1", { tabindex: "-1", lang: "de" }, "Impressum"),
    el("p", { class: "about-app" }, el("b", {}, operator.name || ""), operator.address ? `\n${operator.address}` : ""),
    email(operator.email) ? el("p", {}, "Email: ", el("a", { href: `mailto:${operator.email}` }, operator.email)) : null,
    operator.phone ? el("p", {}, `Phone: ${operator.phone}`) : null],
  privacy() {
    const box = el("div", { class: "policy" }, el("p", {}, "Loading…"));
    policy().then((parts) => box.replaceChildren(...parts), () => { box.textContent = "The privacy policy can't be loaded right now. Please try again."; });
    return [backButton(), el("h1", { tabindex: "-1" }, "Privacy policy"), box];
  },
};

/** The store's own privacy policy, which covers this page too, without the store around it: read from its page, with the
 *  parts that are true for this copy of the store (showPolicyParts and fillPolicyOperator in app.js). */
async function policy() {
  const r = await fetch(address("index.html"), { cache: "no-cache" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const page = new DOMParser().parseFromString(await r.text(), "text/html"), text = page.querySelector("#privacy .policy");
  const set = (name) => !!page.querySelector(`meta[name="${name}"]`)?.content.trim();
  const accounts = set("xdcstore-service"), submissions = set("xdcstore-submissions");
  const on = { accounts, submissions, "no-accounts": !accounts, any: accounts || submissions, none: !accounts && !submissions };
  for (const e of text.querySelectorAll("[data-policy]")) e.hidden = !on[e.dataset.policy];
  const counted = !!https(operator.downloads_url);
  for (const e of text.querySelectorAll("[data-downloads]")) e.hidden = (e.dataset.downloads === "counted") !== counted;
  const put = (id, words) => { const e = text.querySelector(id); if (e && words) e.textContent = words; };
  put("#policy-host", operator.service_host && `${operator.service_host}, which only processes data on our behalf`);
  put("#downloads-host", operator.service_host && ` The server runs at ${operator.service_host}, which processes data on our behalf.`);
  put("#policy-ai", operator.ai_provider && `The model is run by ${operator.ai_provider}.`);
  const imprint = https(operator.imprint_url), who = text.querySelector("#operator");
  if (operator.name) who.replaceChildren(el("b", {}, operator.name), el("span", { class: "address" }, operator.address || ""),
    ...(email(operator.email) ? [el("a", { href: `mailto:${operator.email}` }, operator.email)] : []));
  else if (imprint) who.replaceChildren(el("span", {}, "The store's operator and their contact details are listed in the ", el("a", { href: imprint }, "imprint"), "."));
  text.querySelector("h2")?.remove();
  // no way from here into the store
  for (const a of text.querySelectorAll("a")) /^(https:|mailto:)/.test(a.getAttribute("href") || "") ? Object.assign(a, { target: "_blank", rel: "noopener" }) : a.replaceWith(a.textContent);
  for (const b of text.querySelectorAll("button")) b.replaceWith(b.textContent);
  return document.importNode(text, true).childNodes;
}

async function copy(text, button, shown) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch { // often blocked inside other apps
    getSelection().selectAllChildren(shown);
    button.textContent = "Selected, copy it by hand";
  }
  say(button.textContent);
}

// ---------- going back and forth: the address stays the same, so that the link can be copied from every page ----------
// Sign-ins don't end here. If one ever did, its token must not stay in the address, which people share
if (/^#xs_/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
let now = history.state?.page ? history.state : { page: "list", d: 0 };
function render({ focus = true, y = 0 } = {}) {
  const page = state === "ok" || !["app", "report"].includes(now.page) ? now.page : "list";
  shotViewer.hide();
  $("#page").replaceChildren(...pages[page](now).filter(Boolean));
  document.title = [page !== "list" && $("h1").textContent, list?.name || "App list"].filter(Boolean).join(" · ");
  if (page === "app" && now.shot !== undefined) return shotViewer.show(shotButtons(), now.shot, $("#page"));
  if (!focus) return;
  scrollTo(0, y);
  const from = page === "list" && now.from && document.querySelector(`[data-app="${CSS.escape(now.from)}"]`);
  (from || $("h1")).focus({ preventScroll: true });
}
function go(next) {
  history.replaceState({ ...now, y: scrollY, from: next.app }, "");
  now = { ...next, d: now.d + 1 };
  history.pushState(now, "");
  render();
}
// a picture in full screen (viewer.js) is an entry too, on top of the app's page
const shotButtons = () => [...document.querySelectorAll(".shot")];
function openShot(i) {
  history.replaceState({ ...now, y: scrollY }, "");
  now = { ...now, shot: i, d: now.d + 1 };
  history.pushState(now, "");
  shotViewer.show(shotButtons(), i, $("#page"), true);
}
function back() {
  if (now.d > 0) return history.back();
  now = { page: "list", d: 0 };
  history.replaceState(now, "");
  render();
}
addEventListener("popstate", (e) => {
  const before = now;
  now = e.state?.page ? e.state : { page: "list", d: 0 };
  // only the viewer closes, the page below is still there
  if (shotViewer.isOpen && now.d === before.d - 1 && now.page === "app") return shotViewer.returnTo(shotButtons())?.focus({ preventScroll: true });
  if (keyInAddress() === key) return render({ y: now.y || 0 });
});
addEventListener("hashchange", async () => { // another list's link put into the same tab
  if (keyInAddress() === key) return;
  key = keyInAddress();
  list = null;
  now = { page: "list", d: 0 };
  await load();
  render();
});
// The owner's changes show when somebody comes back to the page
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || Date.now() - loadedAt < 60_000 || !key) return;
  const before = JSON.stringify([state, list]);
  await load();
  if (JSON.stringify([state, list]) !== before && ["list", "app"].includes(now.page)) render({ focus: false });
});

(async () => {
  const wanted = getJson("operator.json").then((o) => { operator = o; }, () => {});
  await Promise.all([load(), wanted]);
  if (new URLSearchParams(location.search).has("report")) { // sent here from inside Delta Chat, see "report"
    history.replaceState({ page: "list", d: 0 }, "", location.pathname + location.hash);
    if (state === "ok") { now = { page: "report", d: 0 }; history.replaceState(now, ""); }
  }
  render({ focus: false, y: 0 });
})();
