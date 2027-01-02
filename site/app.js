// xdc store: plain JS, no build step. App-store style home, detail view and setup sheets.
// Keep this page free of in-page navigation (only .xdc links and external links):
// inside Delta Chat's Android app picker every non-.xdc navigation is opened in the
// external browser, and on iOS only same-host navigation is allowed.

const $ = (sel) => document.querySelector(sel);
// Where the store is, when this page isn't there: the service shows it at a personal store address (server/src/address.rs)
const elsewhere = document.documentElement.dataset.store || "";
const log = [];

function note(line) {
  log.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
  renderReport();
}

// ---------- environment detection (heuristics, see docs/delta-chat-xdc-handling.md) ----------
const ua = navigator.userAgent;
const env = {
  isAndroid: /Android/i.test(ua),
  isIOS: /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
  standalone: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
};
// Android WebViews put "; wv)" in the UA. iOS WKWebViews (like Delta Chat's picker) lack "Safari/".
env.androidWebView = env.isAndroid && /; wv\)/.test(ua);
env.iosWebView = env.isIOS && !/Safari\//.test(ua) && !env.standalone;
env.probablyDeltaChatPicker = env.androidWebView || env.iosWebView;

// ---------- beta: app submissions only for testers ----------
// With <meta name="xdcstore-beta" content="on">, the way to submit an app only shows in a browser that opened the
// store once with ?beta=1 (remembered until ?beta=0). It hides the buttons, nothing more: anyone who knows the
// address can turn it on. Sign-in, ratings, reviews and synced favourites show for everyone.
const BETA = (() => {
  const gated = document.querySelector('meta[name="xdcstore-beta"]')?.content.trim() === "on";
  const url = new URL(location.href);
  const asked = url.searchParams.get("beta");
  try {
    if (asked === "1") localStorage.setItem("xs_beta", "1");
    if (asked === "0") localStorage.removeItem("xs_beta");
  } catch {}
  if (asked !== null) {
    url.searchParams.delete("beta");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }
  let on = asked === "1";
  try { on = on || localStorage.getItem("xs_beta") === "1"; } catch {}
  return { gated, on, shown: !gated || on };
})();
// The store's service (server/), if it has one.
function serviceMeta(name) {
  return (document.querySelector(`meta[name="${name}"]`)?.content || "").trim();
}
// Whether this browser shows the way to submit an app: submissions are open and, in a beta, this is a tester.
const SUBMIT_SHOWN = serviceMeta("xdcstore-submissions") === "open" && BETA.shown;

const MIME_VARIANTS = ["application/webxdc+zip", "application/octet-stream", "application/zip"];
let shareSupport = {}; // mime -> canShare result

function detectShareSupport() {
  const out = { "navigator.share": typeof navigator.share === "function", "navigator.canShare": typeof navigator.canShare === "function" };
  if (out["navigator.canShare"]) {
    for (const type of MIME_VARIANTS) {
      try {
        shareSupport[type] = navigator.canShare({ files: [new File(["x"], "test.xdc", { type })] });
      } catch (e) {
        shareSupport[type] = `error: ${e.name}`;
      }
    }
    try {
      shareSupport["test.zip (application/zip)"] = navigator.canShare({ files: [new File(["x"], "test.zip", { type: "application/zip" })] });
    } catch (e) {
      shareSupport["test.zip (application/zip)"] = `error: ${e.name}`;
    }
  }
  return out;
}
const shareApi = detectShareSupport();
const bestShareMime = MIME_VARIANTS.find((t) => shareSupport[t] === true);

// ---------- report ----------
function renderReport() {
  const lines = [
    `store: ${elsewhere ? `${elsewhere} at a personal address` : location.href}`, // people post this, so never the key
    `ua: ${ua}`,
    `android=${env.isAndroid} ios=${env.isIOS} standalone=${env.standalone}`,
    `looks like Delta Chat app picker (guess): ${env.probablyDeltaChatPicker}`,
    `share api: ${JSON.stringify(shareApi)}`,
    `canShare(.xdc file) by type: ${JSON.stringify(shareSupport)}`,
    `service worker: ${"serviceWorker" in navigator}`,
    "",
    "log:",
    ...log,
  ];
  $("#report").textContent = lines.join("\n");
}

// Tells screen readers about something that only changed visually (a copied address, search results).
let sayTimer;
function say(text, delay = 50) {
  clearTimeout(sayTimer);
  $("#status").textContent = ""; // the same text twice in a row is announced twice
  sayTimer = setTimeout(() => { $("#status").textContent = text; }, delay);
}

// ---------- apps ----------
// navigator.share() needs a fresh user gesture. Safari in particular rejects it if we
// await a network fetch first, so the .xdc files are fetched ahead of time.
const preloaded = new Map(); // app.id -> File
const PRELOAD_LIMIT = 2 * 1024 * 1024;
async function preload(app) {
  const type = bestShareMime || "application/webxdc+zip";
  try {
    const res = await fetch(app.xdc);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    preloaded.set(app.id, new File([await res.blob()], `${app.id}.xdc`, { type }));
  } catch (e) {
    note(`preload ${app.id}: ${e}`);
  }
}

// ---------- helpers ----------
const CATEGORY_LABEL = { game: "Games", organisation: "Lists & Tasks", calendar: "Calendar & Time", office: "Docs & Notes",
  finance: "Finance", poll: "Polls & Decisions", tool: "Utilities", media: "Music & Creative", retro: "Emulators & Retro", dev: "Developer Tools",
  other: "Other" };
// category icons (24x24, filled, same style as the tab bar); every category gets its own colour and glyph
const CATEGORY_ICON = {
  office: ["#2563eb", "M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm7 1.5V9h5.5L13 3.5ZM8 12v2h8v-2H8Zm0 4v2h8v-2H8Z"],
  organisation: ["#0d9488", "M4 4h3v3H4V4Zm5 .5h11v2H9v-2ZM4 10.5h3v3H4v-3Zm5 .5h11v2H9v-2ZM4 17h3v3H4v-3Zm5 .5h11v2H9v-2Z"],
  calendar: ["#dc2626", "M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2H7Zm-2 7h14v11H5V9Zm7 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-.75 1.5h1.5v2.2l1.6 1-.75 1.3-2.35-1.4V12Z"],
  game: ["#db2777", "M7.5 6h9A5.5 5.5 0 0 1 22 11.5v1.2a4.3 4.3 0 0 1-7.6 2.8L13.5 14.5h-3l-.9 1a4.3 4.3 0 0 1-7.6-2.8v-1.2A5.5 5.5 0 0 1 7.5 6ZM7 9v2H5v2h2v2h2v-2h2v-2H9V9H7Zm9.5 0a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Zm-2 3a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"],
  finance: ["#16a34a", "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 4v1.1c1.6.3 2.8 1.3 3 2.9h-2c-.1-.7-.8-1.2-2-1.2-1.3 0-2 .5-2 1.2 0 .6.4 1 2.3 1.4 2.4.5 3.9 1.3 3.9 3.3 0 1.6-1.2 2.7-3.2 3V19h-2v-1.3c-1.8-.3-3.1-1.4-3.2-3.1h2c.1.8.9 1.4 2.3 1.4 1.5 0 2.1-.6 2.1-1.3 0-.7-.5-1.1-2.3-1.5-2.2-.5-3.8-1.2-3.8-3.2 0-1.5 1.2-2.6 2.9-2.9V6h2Z"],
  poll: ["#ca8a04", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 10v4h2v-4H7Zm4-6v10h2V7h-2Zm4 3v7h2v-7h-2Z"],
  tool: ["#ea580c", "M21.7 6.3a6 6 0 0 1-8 7.2l-6.8 6.8a2.4 2.4 0 0 1-3.4-3.4l6.8-6.8a6 6 0 0 1 7.2-8l-3.6 3.6.6 3 3 .6 3.6-3.6.6.6Z"],
  media: ["#9333ea", "M20 3v12.5a3.5 3.5 0 1 1-2-3.16V7.3l-8 1.6v8.6a3.5 3.5 0 1 1-2-3.16V5l12-2Z"],
  retro: ["#65a30d", "M7 3h10a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm0 2.5v6h10v-6H7ZM8.5 14v1.5H7v2h1.5V19h2v-1.5H12v-2h-1.5V14h-2Zm7.5.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z"],
  dev: ["#475569", "M14.6 3.3 16.5 4 9.4 20.7 7.5 20l7.1-16.7ZM6.4 7.4l1.4 1.4L4.6 12l3.2 3.2-1.4 1.4L1.8 12l4.6-4.6Zm11.2 0L22.2 12l-4.6 4.6-1.4-1.4 3.2-3.2-3.2-3.2 1.4-1.4Z"],
  other: ["#7c3aed", "M12 2l2.4 5.6L20 10l-5.6 2.4L12 18l-2.4-5.6L4 10l5.6-2.4L12 2Zm7 12 1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14Z"],
};
// An app belongs to its primary category plus every tag that is also a category id (max 3).
// The primary one is shown on the app; category pages and counts use all of them.
function categoriesOf(app) {
  return [...new Set([app.category, ...(app.tags || []).filter((t) => CATEGORY_LABEL[t] && t !== "other")])].slice(0, 3);
}
function inCategory(app, cat) { return categoriesOf(app).includes(cat); }
function catIcon(cat, size = 36) {
  const [color, d] = CATEGORY_ICON[cat] || CATEGORY_ICON.other;
  const span = el("span", { class: "cat-badge", "aria-hidden": "true" });
  span.style.cssText = `--c:${color};width:${size}px;height:${size}px`;
  span.innerHTML = `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  return span;
}

// How an app behaves in a chat. Only user-facing behaviour is public; permission-like signals
// (sends to chat, imports files, notifications) stay in review.
const P = {
  people: "M16 11c1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3 1.34 3 3 3Zm-8 0c1.66 0 3-1.34 3-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3Zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5Zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5Z",
  bolt: "M7 2v11h3v9l7-12h-4l4-8H7Z",
  trophy: "M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94A5 5 0 0 0 11 15.9V19H7v2h10v-2h-4v-3.1a5 5 0 0 0 3.61-2.96C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2ZM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8Zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1Z",
  hourglass: "M6 2v6l4 4-4 4v6h12v-6l-4-4 4-4V2H6Zm10 14.5V20H8v-3.5l4-4 4 4Z",
  person: "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4Zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4Z",
  phone: "M17 1H7c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-2-2-2Zm0 18H7V5h10v14Z",
  wifi: "M1 9l2 2a12.73 12.73 0 0 1 18 0l2-2C16.93 2.93 7.08 2.93 1 9Zm8 8 3 3 3-3a4.24 4.24 0 0 0-6 0Zm-4-4 2 2a7.07 7.07 0 0 1 10 0l2-2a9.9 9.9 0 0 0-14 0Z",
};
const BEHAVIOUR = {
  collaborative: [P.people, "#0ea5e9", "Shared with everyone", "Everyone in the chat sees and edits the same thing. Works offline too, changes arrive later."],
  realtime: [P.bolt, "#f59e0b", "Live", "While it's open, you see the others' changes the moment they happen."],
  multiplayer: [null, "#db2777", "Play together", "Several people from the chat play in the same game."],
  "game:turn-based": [P.hourglass, "#8b5cf6", "Take turns", "Make your move whenever you like. The others go on when they open it."],
  "game:realtime": [P.bolt, "#f59e0b", "Play live", "Everyone plays at the same time."],
  highscore: [P.trophy, "#eab308", "Shared high scores", "One leaderboard for everyone in the chat."],
  solo: [P.person, "#64748b", "Just for you", "Everyone in the chat gets their own copy. Nothing is shared."],
  "this-device-only": [P.phone, "#64748b", "Stays on this device", "Your data isn't synced to your other devices."],
  "live-only": [P.wifi, "#ef4444", "Needs others online", "Only works while the others have it open at the same time."],
};
const BEHAVIOUR_ORDER = Object.keys(BEHAVIOUR);
function behaviourOf(app) {
  // A curated list counts as it is, also when it's empty. The code scan only shows that an API is called
  // (sometimes just inside a library), so it's a guess for apps nobody has looked at.
  const set = new Set(app.behaviour);
  if (!app.behaviour) {
    if (app.detected_tags.includes("shared-state")) set.add("collaborative");
    if (app.detected_tags.includes("realtime")) set.add("realtime");
  }
  return BEHAVIOUR_ORDER.filter((b) => set.has(b));
}
function tagLabel(t) {
  if (CATEGORY_LABEL[t]) return CATEGORY_LABEL[t];
  return capitalize(t.replace(/^game:/, "").replace(/-/g, " "));
}
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  e.append(...kids.filter((k) => k !== null && k !== undefined));
  return e;
};
function formatSize(bytes) {
  const kb = bytes / 1024;
  return kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
}
const capitalize = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const subtitleOf = (app) => app.subtitle || capitalize(app.description.split(". ")[0]);
// Pictures load once they are close to the screen. loading="lazy" starts much earlier in most browsers:
// on a first visit it fetched nearly every icon of the store.
const loadedOnce = new Set(); // shown again right away, so lists don't flicker when they are redrawn
function showImage(img) {
  loadedOnce.add(img.dataset.src);
  img.src = img.dataset.src;
}
const nearScreen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    nearScreen.unobserve(target);
    showImage(target);
  }
}, { rootMargin: "300px", scrollMargin: "300px" }); // scrollMargin: the same inside the sideways rows, where supported
function lazyImage(src, attrs) {
  const img = el("img", { alt: "", "data-src": src, ...attrs });
  if (loadedOnce.has(src)) showImage(img); else nearScreen.observe(img);
  return img;
}
// thumb: a small copy for lists, made by scripts/build_apps.py
const iconOf = (app) => app.thumb || app.icon || `${elsewhere}icons/icon-192.png`;
function icon(app, size) {
  return lazyImage(iconOf(app), { class: "icon", width: size, height: size });
}
// The app page shows the original, once it is there. Until then, and offline, the small copy.
function bigIcon(app, size) {
  const img = icon(app, size);
  if (app.thumb && app.icon) {
    const full = new Image();
    full.onload = () => { nearScreen.unobserve(img); img.src = app.icon; };
    full.src = app.icon;
  }
  return img;
}

// Plain link, no `download` attribute: Delta Chat's app picker intercepts navigations to *.xdc.
// The installed iOS app (home screen PWA) has no download manager: a plain link replaces the app
// with a file page without a back button, and a new tab only shows an empty in-app browser.
// So there, Get loads the file and opens the iOS share sheet with it ("Save to Files", Delta Chat,
// AirDrop, ...). Everywhere else, above all inside Delta Chat's app picker, Get stays a plain
// same-page link, which the picker needs to attach the file.
const IOS_PWA = env.isIOS && env.standalone;
async function getInIosApp(app, btn) {
  const show = (label, spoken = label) => {
    btn.textContent = label;
    btn.setAttribute("aria-label", `${spoken} ${app.name}`);
    if (label !== "Get") say(`${spoken} ${app.name}`);
  };
  if (!preloaded.has(app.id)) {
    show("…", "Loading");
    await preload(app);
  }
  const file = preloaded.get(app.id);
  if (!file) { show("Retry"); return; }
  try {
    await navigator.share({ files: [file] });
    show("Get");
  } catch (e) {
    // iOS only opens the share sheet straight from a tap; after loading a bigger file it may refuse,
    // so the next tap shares the file that is now ready
    show(e.name === "AbortError" ? "Get" : "Save");
    note(`get ${app.id} (iOS app): ${e.name}: ${e.message}`);
  }
}
// Tells the store's own server that this app was downloaded, if this copy of the store counts downloads
// (operator.json, STORE_DOWNLOADS_URL). Only the app's id is sent. It is a GET because Delta Chat's picker on
// Android loads every request itself, as a GET; the time keeps its cache from answering instead of the server.
function countDownload(app) {
  const url = downloadsUrl();
  if (!url) return;
  const id = app.editions ? app.edition : app.id; // each edition is an app of its own
  fetch(`${url}/api/downloads/${encodeURIComponent(id)}/count?t=${Date.now()}`,
    { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", keepalive: true }).catch(() => {});
}
function getButton(app, extraClass = "") {
  return el("a", {
    class: `get ${extraClass}`.trim(), href: app.xdc, "aria-label": `Get ${app.name}`,
    onclick: (e) => {
      e.stopPropagation();
      note(`get ${app.id}: tapped link ${app.xdc}`);
      countDownload(app);
      if (IOS_PWA && navigator.share) { e.preventDefault(); getInIosApp(app, e.currentTarget); }
    },
  }, "Get");
}

// ---------- home ----------
let allApps = [];
let developers = {}; // name -> { donate }, from the store's operator (catalog.json)
let devLinks = {}; // "github.com/name" -> { website, donate }, set by developers themselves (the service's developers.json)
let criteria = null; // polished.json: what the Polished badge stands for

// Tiles and cards open the app wherever they are tapped: the name is a button that covers the whole
// card (see .open-app in style.css), and Get and the category lie on top of it. The card itself is no
// button, because screen readers don't see links and buttons inside a button.
function openButton(app) {
  return el("button", { class: "open-app", onclick: () => openDetail(app.id) }, el("b", {}, app.name));
}
function heroCard(app) {
  const card = el("div", { class: "hero-card" });
  const bg = el("div", { class: "hero-bg" });
  bg.style.backgroundImage = `url("${iconOf(app)}")`;
  if (!app.screenshots[0]) card.classList.add("no-shot");
  card.append(...[
    bg,
    el("span", { class: "hero-label" }, "Editor's pick"),
    el("div", { class: "hero-title" }, subtitleOf(app)),
    app.screenshots[0] ? lazyImage(app.screenshots[0], { class: "hero-shot",
      onerror: (e) => { e.currentTarget.remove(); card.classList.add("no-shot"); } }) : null,
    el("div", { class: "hero-foot" }, icon(app, 52), el("div", { class: "meta" }, openButton(app), catLink(app.category, CATEGORY_LABEL[app.category] || capitalize(app.category))), getButton(app)),
  ].filter(Boolean)); // append() would print a missing screenshot as "null"
  card.querySelector(".hero-foot .icon").style.cssText = "width:52px;height:52px";
  return card;
}

// ---------- editions: variants of one app by the same author, shown as one entry ----------
// apps.json lists every edition as its own app with `edition: {group, label, note, main}`.
function groupEditions(apps) {
  const out = [];
  for (const a of apps) {
    if (!a.edition) { out.push(a); continue; }
    const gid = a.edition.group;
    if (out.some((x) => x.id === gid)) continue;
    const eds = apps.filter((x) => x.edition && x.edition.group === gid)
      .map((x) => ({ id: x.id, label: x.edition.label, note: x.edition.note, main: !!x.edition.main, app: x }));
    const main = eds.find((e) => e.main) || eds[0];
    out.push({ ...main.app, id: gid, editions: eds, edition: main.id });
  }
  return out;
}
// The group's own fields (id, name, subtitle, description) stay; download, size, version and screenshots follow the edition.
function withEdition(app, edId) {
  if (!app.editions) return app;
  const e = app.editions.find((x) => x.id === edId) || app.editions[0];
  return { ...e.app, id: app.id, name: app.name, subtitle: app.subtitle, description: app.description,
    editions: app.editions, edition: e.id };
}
function findApp(id) {
  const direct = allApps.find((a) => a.id === id);
  if (direct) return direct.editions ? withEdition(direct, direct.edition) : direct;
  const group = allApps.find((a) => a.editions && a.editions.some((e) => e.id === id));
  return group ? withEdition(group, id) : null;
}

function tile(app, rank) {
  return el("li", { class: "tile", "data-app": app.id },
    icon(app, 64),
    rank ? el("span", { class: "rank" }, String(rank)) : null,
    el("div", { class: "tile-text" }, el("div", { class: "tile-name" }, openButton(app), polishedMark(app)), el("span", {}, subtitleOf(app)), tileRating(app)),
    el("div", { class: "get-wrap" }, getButton(app),
      el("span", { class: "get-note" }, app.editions ? `${app.editions.length} editions` : formatSize(app.size))),
  );
}

// Editor's picks in a different order each day (same order all day, so the page doesn't jump on reload)
function dailyShuffle(list) {
  let seed = Math.floor(Date.now() / 86400000);
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
const heroStep = () => $("#hero").firstElementChild?.offsetWidth + 14 || 1; // a card and the gap after it
function updateHero() {
  const track = $("#hero");
  const i = Math.round(track.scrollLeft / heroStep());
  [...$("#hero-dots").children].forEach((d, j) => d.classList.toggle("on", j === i));
  // aria-disabled, not disabled: a disabled button would drop the keyboard focus
  $("#hero-prev").setAttribute("aria-disabled", String(track.scrollLeft < 2));
  $("#hero-next").setAttribute("aria-disabled", String(track.scrollLeft + track.clientWidth > track.scrollWidth - 2));
}
// the arrows move by as many cards as fit
function moveHero(dir) {
  if ($(dir < 0 ? "#hero-prev" : "#hero-next").getAttribute("aria-disabled") === "true") return;
  const track = $("#hero"), step = heroStep();
  const visible = Math.max(1, Math.floor(track.clientWidth / step));
  track.scrollTo({ left: (Math.round(track.scrollLeft / step) + dir * visible) * step, behavior: scrollBehavior() });
}
$("#hero-prev").addEventListener("click", () => moveHero(-1));
$("#hero-next").addEventListener("click", () => moveHero(1));
window.addEventListener("resize", updateHero);
// a card that is half off the screen comes into view when it gets the keyboard focus
let keepingFocus = false; // a redraw gives the focus back, which isn't a move (keepFocus)
document.addEventListener("focusin", (e) => {
  if (!keepingFocus && e.target.matches(":focus-visible")) e.target.closest(".hero-card, .row-track .tile")?.scrollIntoView({ block: "nearest", inline: "nearest" });
});
const scrollBehavior = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

const DESKTOP_ROW_MAX = 6; // wide screens show this many apps per category, see .row-track.capped in style.css
function renderHome() {
  const picks = dailyShuffle(allApps.filter((a) => a.featured));
  const heroApps = picks.length ? picks : allApps.slice(0, 3);
  $("#hero").replaceChildren(...heroApps.map(heroCard));
  $("#hero-dots").replaceChildren(...heroApps.map((_, i) => el("span", { class: i === 0 ? "on" : "" })));
  $("#hero").onscroll = updateHero;
  updateHero();

  const newest = [...allApps].sort((a, b) => (b.released_at || "").localeCompare(a.released_at || ""));
  const newTrack = el("ul", { class: "row-track", role: "list" }, ...newest.slice(0, 10).map((a) => tile(a)));
  newTrack.style.setProperty("--rows", Math.min(3, newest.length));
  $("#new-row").replaceChildren(el("section", { class: "block" },
    el("div", { class: "block-head" }, el("h2", {}, "New"), el("span", { class: "sub" }, "Latest releases")), newTrack));

  renderMyRow();

  const byCat = new Map();
  for (const a of allApps) byCat.set(a.category, [...(byCat.get(a.category) || []), a]);
  // biggest categories first; tiny ones only appear in the Categories tab
  $("#rows").replaceChildren(...[...byCat].filter(([, apps]) => apps.length >= 3).sort((a, b) => b[1].length - a[1].length).map(([cat, apps]) => {
    const track = el("ul", { class: "row-track", role: "list" }, ...apps.map((a) => tile(a)));
    track.style.setProperty("--rows", Math.min(3, apps.length));
    const capped = apps.length > DESKTOP_ROW_MAX;
    track.classList.toggle("capped", capped);
    return el("section", { class: "block" },
      el("div", { class: "block-head" }, el("h2", {}, catLink(cat, catIcon(cat, 30), CATEGORY_LABEL[cat] || capitalize(cat))), el("span", { class: `sub${capped ? " narrow-only" : ""}` }, `${apps.length} app${apps.length === 1 ? "" : "s"}`),
        // the category page also lists apps that have this as a second category, so count those here
        capped ? el("span", { class: "see-all" }, catLink(cat, `See all ${allApps.filter((a) => inCategory(a, cat)).length}`, el("span", { class: "visually-hidden" }, ` ${CATEGORY_LABEL[cat] || capitalize(cat)} apps`), el("span", { class: "chev", "aria-hidden": "true" }, "›"))) : null),
      track);
  }));

  // "All apps" is its own page; no numbers: there is no ranking yet (a numbered Charts list comes with real download data)
  $("#chart").replaceChildren(...newest.map((a) => tile(a)));
  $("#show-all").replaceChildren(`Show all ${allApps.length} apps `, el("span", { class: "chev", "aria-hidden": "true" }, "›"));
}

function searchApps(q) {
  const words = q.trim().toLowerCase().split(/\s+/);
  return allApps.filter((app) => {
    const hay = [app.name, app.polished ? "polished" : "", app.subtitle, app.description, app.before_you_start, app.category, CATEGORY_LABEL[app.category], app.author, ...app.tags.map(tagLabel), ...behaviourOf(app).map((b) => BEHAVIOUR[b][2]),
      ...(app.editions || []).flatMap((e) => [e.app.name, e.label])].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
function renderSearch() {
  const q = $("#search").value.trim().toLowerCase();
  $("#browse").hidden = q !== "";
  $("#results").hidden = q === "";
  $("#discover-title").textContent = q ? "Search" : "Discover";
  if (!q) return;
  const hits = searchApps(q);
  $("#results-title").textContent = `${hits.length} result${hits.length === 1 ? "" : "s"}`;
  say($("#results-title").textContent, 600); // once typing pauses
  $("#results-list").replaceChildren(...(hits.length ? hits.map((a) => tile(a)) : [el("li", { class: "empty" }, "No apps match your search.")]));
}

// ---------- Polished badge ----------
// app.polished is only there when the app has earned the badge (scripts/polished.py). Apps without it
// show nothing: they are normal apps, not worse ones. The criteria come from polished.json.
const GEM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3h3.2L7.6 8.6H2.2L6.6 3Zm5.1 0h.6l2.4 5.6H9.3L11.7 3Zm2.5 0h3.2l4.4 5.6h-5.4L14.2 3ZM2.2 10.2h5.3l2.9 9.4-8.2-9.4Zm6.9 0h5.8L12 20.6 9.1 10.2Zm7.4 0h5.3l-8.2 9.4 2.9-9.4Z"/></svg>';
function polishedMark(app) {
  if (!app.polished) return null;
  const mark = el("span", { class: "polished-mark", role: "img", "aria-label": "Polished" });
  mark.innerHTML = GEM;
  return mark;
}
// next to the word itself, where the picture needs no name
function gemIcon() {
  const mark = polishedMark({ polished: true });
  mark.removeAttribute("role");
  mark.removeAttribute("aria-label");
  mark.setAttribute("aria-hidden", "true");
  return mark;
}
function polishedBadge(app) {
  if (!app.polished) return null;
  return el("button", { class: "polished-badge", onclick: () => showSheet("polished") }, gemIcon(), "Polished");
}
const CHECKED_BY = { auto: "Automatic", reviewer: "Reviewer", skip: "Doesn't apply" };
function polishedSection(app) {
  if (!app.polished || !criteria) return null;
  const { checks, version, reviewed } = app.polished;
  const groups = criteria.sections.map((s) => [s, s.items.filter((i) => checks[i.id] && !(s.bonus && checks[i.id] === "skip"))])
    .filter(([, items]) => items.length);
  return el("section", { class: "d-section" }, el("h3", {}, "Polished"),
    el("details", { class: "polished-list", id: "d-polished" },
      el("summary", {}, polishedMark({ polished: true }), el("span", {}, el("b", {}, "Looks good and works well in chats"), el("small", {}, "See what was checked")), el("span", { class: "chev", "aria-hidden": "true" }, "›")),
      ...groups.flatMap(([s, items]) => [el("h4", {}, s.title), el("ul", {}, ...items.map((i) => {
        const met = checks[i.id] !== "skip";
        return el("li", { class: met ? "met" : "" }, el("span", { class: "tick", "aria-hidden": "true" }, met ? "✓" : "–"),
          el("span", {}, i.title), el("small", {}, CHECKED_BY[checks[i.id]]));
      }))]),
      el("p", { class: "fineprint" }, `Checked ${version ? `with version ${version} ` : ""}on ${reviewed}. Updates keep the badge. `,
        el("button", { class: "linklike", onclick: () => showSheet("polished") }, "What the badge means"))));
}
// the badge's page: a short summary, the way to all polished apps, and every criterion behind "Show all details"
function renderCriteria() {
  $("#polished-tested").hidden = !criteria;
  if (!criteria) return;
  $("#polished-summary").replaceChildren(...criteria.sections.filter((s) => s.short).map((s) =>
    el("li", {}, el("span", {}, el("b", {}, s.title), el("span", { class: "muted" }, s.short)))));
  $("#polished-criteria").replaceChildren(...criteria.sections.flatMap((s) => [
    el("h3", { class: "about-sub" }, s.title),
    el("p", { class: "muted small" }, s.bonus ? "Nice to have, never required." : s.by === "auto" ? "Checked automatically where possible, otherwise by a reviewer." : "Checked by a reviewer."),
    el("ul", { class: "menu" }, ...s.items.map((i) => el("li", {}, el("span", {}, el("b", {}, i.title), el("span", { class: "muted" }, i.text, i.may_skip ? " Only if it applies." : "",
      ...(i.link ? [" ", el("a", { class: "linklike", href: i.link[1], target: "_blank", rel: "noopener" }, i.link[0])] : [])))))),
    s.examples ? el("dl", { class: "info examples" }, ...s.examples.map(([kind, what]) => el("div", {}, el("dt", {}, kind), el("dd", {}, what)))) : null,
  ]).filter(Boolean));
}

// Experimental, off by default: what the review of each app found, on its page. The notes come from
// reviews.json (also the source of APP-REVIEWS.md in the data repository) and load only once this is switched on.
const REVIEW_KEY = "review-notes";
// the repository with the app data; the deploy fills in the one this store is built from
// owner/name on GitHub, or the full address on a Forgejo server (scripts/set_store_name.py)
const DATA_REPO = new URL(document.querySelector('meta[name="xdcstore-repo"]').content, "https://github.com/").href;
const DATA_FILES = `${DATA_REPO}/${DATA_REPO.startsWith("https://github.com/") ? "blob" : "src/branch"}/main`;
const REVIEW_RESULT = { badge: "Has the Polished badge", ready: "Looks ready for the badge", almost: "Almost there", "not-yet": "Not ready for the badge yet" };
let reviews = null; // the running or finished request
let reviewNotesOn = false; // follows the switch, also when it can't be saved
try { reviewNotesOn = localStorage.getItem(REVIEW_KEY) === "on"; } catch {}
function getReviews() {
  reviews ||= fetch(`${elsewhere}reviews.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  reviews.catch(() => { reviews = null; }); // the next app page tries again
  return reviews;
}
function reviewSlot(app) {
  const slot = el("section", { class: "d-section", id: "d-review", "data-app": app.edition || app.id, hidden: "" });
  slot.hasBadge = !!app.polished;
  fillReview(slot);
  return slot;
}
async function fillReview(slot) {
  if (!reviewNotesOn) { slot.hidden = true; return; }
  let content, heading = "Polished check";
  try {
    const found = (await getReviews()).apps[slot.dataset.app];
    // the store knows best who has the badge, the results may be older
    const result = slot.hasBadge ? "badge" : found && found.result === "badge" ? "ready" : found && found.result;
    const review = found && { ...found, result, ...(slot.hasBadge ? { big: {}, small: {} } : {}) };
    if (review && review.result !== "badge" && review.result !== "ready") heading = "What's missing for Polished";
    content = review ? reviewNotes(slot.dataset.app, review) : [el("p", { class: "muted" }, slot.hasBadge ? "Has the Polished badge." : "This app hasn't been checked for the Polished badge yet.")];
  } catch {
    content = [el("p", { class: "muted" }, "The Polished results couldn't be loaded.")];
  }
  if (!reviewNotesOn) return; // switched off while loading
  slot.replaceChildren(el("h3", {}, heading), ...content);
  slot.hidden = false;
}
function reviewNotes(id, review) {
  const ask = `${DATA_REPO}/issues/new?${new URLSearchParams({ template: "review-my-app.yml", title: `Look again: ${review.name}`, app: review.name })}`;
  const found = [...Object.values(review.big), ...Object.values(review.small)];
  return [el("div", { class: "review-notes" },
    el("p", {}, el("b", {}, REVIEW_RESULT[review.result])),
    found.length ? el("ul", {}, ...found.map((f) => el("li", {}, f))) : null,
    el("p", { class: "fineprint" }, `AI tested ${review.version} in a simulator and can be wrong.${review.quick ? " Quick check, there may be more." : ""}`),
    el("p", { class: "review-links" }, el("a", { href: `${DATA_FILES}/APP-REVIEWS.md#${id}` }, "Full findings"),
      el("a", { href: ask }, "Ask for another look")))];
}
function setupReviewSwitch() {
  const input = $("#review-switch");
  input.checked = reviewNotesOn;
  input.addEventListener("change", () => {
    reviewNotesOn = input.checked;
    try { input.checked ? localStorage.setItem(REVIEW_KEY, "on") : localStorage.removeItem(REVIEW_KEY); } catch {}
    const slot = $("#d-review"); // an app page may be open behind this one
    if (slot) fillReview(slot);
  });
}

// ---------- detail view ----------
function renderPolishedApps() {
  const apps = allApps.filter((a) => a.polished);
  const count = apps.length ? `${apps.length} app${apps.length === 1 ? "" : "s"}` : "None yet";
  $("#polishedapps-count").textContent = apps.length ? `${count} that ${apps.length === 1 ? "looks good and works" : "look good and work"} well in chats.`
    : "No app has the badge yet. It is new, and each app has to be reviewed first.";
  $("#polishedapps-list").replaceChildren(...apps.map((a) => tile(a)));
  $("#polished-all-count").textContent = count;
  $("#cat-polished-count").textContent = count;
  $("#cat-polished").classList.toggle("none", !apps.length);
}

function editionPicker(app) {
  if (!app.editions) return null;
  const cur = app.editions.find((e) => e.id === app.edition);
  return el("section", { class: "editions" },
    el("div", { class: "seg", role: "group", "aria-label": "Edition" },
      ...app.editions.map((e) => el("button", { "aria-pressed": String(e.id === app.edition),
        onclick: () => renderDetail(withEdition(app, e.id)) }, e.label))),
    cur.note ? el("p", { class: "ed-note" }, el("b", {}, `${cur.label}: `), cur.note) : null);
}
// the few things that go wrong when people miss them (before_you_start in catalog.json)
function startNote(app) {
  if (!app.before_you_start) return null;
  const ic = el("span", { class: "start-icon", "aria-hidden": "true" });
  ic.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.2M12 16.3v.1"/></svg>';
  return el("section", { class: "start-note" }, ic, el("div", {}, el("h3", {}, "Before you start"), el("p", {}, app.before_you_start)));
}
function detailView(app) {
  const stats = el("div", { class: "d-stats" },
    ratingStat(app),
    el("div", {}, catLink(app.category, el("small", {}, "Category"), catIcon(app.category, 28), el("span", {}, CATEGORY_LABEL[app.category] || capitalize(app.category)))),
    el("div", {}, el("small", {}, "Size"), el("b", {}, formatSize(app.size))),
    el("div", {}, el("small", {}, "Version"), el("b", {}, app.version || "–"), el("span", {}, app.released || "")),
  );
  const shots = app.screenshots.length
    ? el("div", {}, el("div", { class: "shots", role: "group", "aria-label": "Screenshots" }, ...app.screenshots.map((src, i) =>
      el("button", { class: "shot", onclick: (e) => openShot(app, shotButtons().indexOf(e.currentTarget)) },
        el("img", { src, alt: `${app.name} screenshot ${i + 1}, view larger`, loading: "lazy", onerror: (e) => e.currentTarget.parentElement.remove() })))),
      app.auto_screenshots ? el("p", { class: "fineprint" }, "Screenshot taken automatically when the app was added. It shows the first screen only.") : null)
    : null;
  const beh = behaviourOf(app);
  const features = beh.length
    ? el("section", { class: "d-section" }, el("h3", {}, "In the chat"),
      el("div", { class: "features" }, ...beh.map((b) => {
        const [path, color, title, text] = BEHAVIOUR[b];
        const ic = el("span", { class: "fi", "aria-hidden": "true" });
        ic.style.setProperty("--c", color);
        ic.innerHTML = `<svg viewBox="0 0 24 24"><path d="${path || CATEGORY_ICON.game[1]}"/></svg>`;
        return el("div", { class: "feature" }, ic, el("div", {}, el("b", {}, title), el("span", {}, text)));
      })),
      el("p", { class: "fineprint" }, app.polished ? "Tested by a reviewer for the Polished badge." : "Found by scanning the app's code. Not yet checked by a reviewer."))
    : null;
  const tags = (app.tags || []).length
    ? el("div", { class: "chips" }, ...app.tags.map((t) => el("button", { class: "chip",
      onclick: () => CATEGORY_LABEL[t] ? openCategory(t) : (openSearch(), $("#search").value = tagLabel(t).toLowerCase(), renderSearch()) }, tagLabel(t))))
    : null;
  if (IOS_PWA && app.size < PRELOAD_LIMIT && !preloaded.has(app.id)) preload(app);
  // Only what the rest of the page doesn't show already.
  const info = el("dl", { class: "info" },
    httpsLink(app.source_code_url) ? el("div", {}, el("dt", {}, "Source code"), el("dd", {}, el("a", { href: httpsLink(app.source_version_url) || app.source_code_url, class: "info-link" },
      new URL(httpsLink(app.source_version_url) || app.source_code_url).hostname.replace(/^www\./, ""), el("span", { class: "chev", "aria-hidden": "true" }, "›")))) : null,
    // no licence recorded doesn't mean there is none, so this only says where to look
    app.license || app.license_text || httpsLink(app.source_code_url) ? el("div", {}, el("dt", {}, "License"), el("dd", {}, app.license_text
      ? el("button", { class: "info-link", onclick: () => go({ tab: nav.tab, cat: nav.cat, sheet: "license", app: app.edition || app.id }) },
        app.license || "Read the license", el("span", { class: "chev", "aria-hidden": "true" }, "›"))
      : app.license || "See the source code")) : null,
  );

  return [
    el("div", { class: "d-head" }, bigIcon(app, 118),
      el("div", { class: "d-title" }, el("h1", { id: "d-name" }, app.name), el("p", {}, subtitleOf(app)), polishedBadge(app),
        app.author ? authorLink(app.author, "d-dev") : null,
        el("div", { class: "d-actions" }, getButton(app, "solid"), favButton(app), listButton(app), shareButton(app)))),
    editionPicker(app),
    stats,
    startNote(app),
    shots,
    el("section", { class: "d-section" }, el("p", { class: "d-desc" }, capitalize(app.description)), tags),
    features,
    polishedSection(app),
    reviewSlot(app),
    ratingSection(app),
    info.children.length ? el("section", { class: "d-section" }, el("h3", {}, "Information"), info) : null,
    donateUrl(app)
      ? el("section", { class: "d-section support" },
        el("div", {}, el("b", {}, `Support ${ownDonateUrl(app.author, accountOf(app)) ? app.author : app.name}`), el("span", { class: "muted" }, "Like this app? Chip in so the developer can keep building it.")),
        donateLink(app.author, donateUrl(app)))
      : null,
    el("p", { class: "report-app", ...(canReport() ? {} : { hidden: "" }) },
      el("button", { class: "linklike", onclick: () => go({ tab: nav.tab, cat: nav.cat, sheet: "problem", app: app.edition || app.id }) }, "Report a problem with this app")),
  ];
}

// ---------- category links: open that category in the Categories tab ----------
function openCategory(cat) {
  go({ tab: "categories", cat });
}
function catLink(cat, ...children) {
  return el("button", { class: "cat-link",
    onclick: (e) => { e.stopPropagation(); openCategory(cat); } }, ...children);
}

// ---------- developer page ----------
function authorLink(name, cls = "") {
  return el("button", { class: `author-link ${cls}`.trim(), onclick: () => openAuthor(name) }, name, el("span", { class: "chev", "aria-hidden": "true" }, "›"));
}
/** The apps of a name, apart where their accounts have different links: a donation link must not stand for somebody with
 *  the same name elsewhere. Accounts with the same links (one person sets them once for all) share one row of buttons. */
function authorParts(apps) {
  const parts = new Map();
  for (const app of apps) {
    const account = accountOf(app), own = devLinks[account] || {};
    const links = { website: httpsLink(own.website), donate: httpsLink(own.donate) }, key = JSON.stringify(links);
    if (!parts.has(key)) parts.set(key, { ...links, accounts: new Set(), apps: [] });
    const part = parts.get(key);
    part.apps.push(app);
    if (account) part.accounts.add(account);
  }
  return [...parts.values()].sort((a, b) => Boolean(b.donate || b.website) - Boolean(a.donate || a.website));
}
const accountUrl = (name, account) => `https://${account.split("/")[0]}/${encodeURIComponent(name)}`;
function authorActions(name, { accounts, website, donate }) {
  if (!donate && !website && !accounts.size) return null;
  return el("div", { class: "a-actions" }, donateLink(name, donate),
    website ? el("a", { class: "pill-btn ghost", href: website, target: "_blank", rel: "noopener", title: new URL(website).hostname }, "Website") : null,
    ...[...accounts].map((account) => el("a", { class: "pill-btn ghost", href: accountUrl(name, account) }, account.split("/")[0].replace(/^www\./, ""))));
}
const DONATE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.1C1.6 8 3.6 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.5 0 5.5 3.5 4.3 6.9-1.7 4.5-9.2 9.1-9.2 9.1Z"/></svg>';
/** The link if it is https, else null: apps.json holds data from submissions, and a javascript: link would run here. */
function httpsLink(url) {
  try { return new URL(url).protocol === "https:" ? url : null; } catch { return null; }
}
/** The account an app's source is in, such as github.com/name. The same name on another host can be somebody else. */
function accountOf(app) {
  const link = httpsLink(app.source_code_url);
  if (!link) return "";
  const u = new URL(link), [owner, repo] = u.pathname.slice(1).split("/");
  return owner && repo && !u.port ? `${u.hostname}/${owner}`.toLowerCase() : "";
}
/** What the store's operator set for a name. With different accounts of that name, nobody knows whose it is. */
const operatorsDonateUrl = (name) => (authorParts(allApps.filter((a) => a.author === name)).length > 1 ? null : httpsLink(developers[name]?.donate));
/** The developer's own donation link, set by themselves or by the store's operator. */
const ownDonateUrl = (name, account) => httpsLink(devLinks[account]?.donate) || operatorsDonateUrl(name);
/** For an app's page: the developer's own link, else the one that came with the app. */
const donateUrl = (app) => ownDonateUrl(app.author, accountOf(app)) || httpsLink(app.donate);
function donateLink(name, url) {
  if (!url) return null;
  const a = el("a", { class: "donate-btn", href: url, target: "_blank", rel: "noopener" });
  a.innerHTML = DONATE_ICON;
  a.append("Donate");
  a.addEventListener("click", () => note(`donate ${name}`));
  return a;
}
function authorView(name) {
  const apps = allApps.filter((a) => a.author === name), parts = authorParts(apps), split = parts.length > 1;
  if (!split) parts[0].donate ||= operatorsDonateUrl(name);
  const list = (of) => [...new Set(of.map((a) => a.category))].map((cat) => el("section", { class: "block" }, // primary only, so each app is listed once
    el("div", { class: "block-head" }, el(split ? "h3" : "h2", {}, catLink(cat, catIcon(cat, 30), CATEGORY_LABEL[cat] || capitalize(cat)))),
    el("ol", { class: "chart plain", role: "list" }, ...of.filter((a) => a.category === cat).map((a) => tile(a)))));
  return [
    el("div", { class: "a-head" },
      el("div", {}, el("small", { class: "muted" }, "Developer"), el("h1", { id: "a-name" }, name),
        el("p", { class: "muted" }, `${apps.length} app${apps.length === 1 ? "" : "s"}${split ? " from different accounts with this name" : ""}`),
        split ? null : authorActions(name, parts[0]))),
    ...(split ? parts.map((p) => el("section", { class: "a-part" },
      el("div", { class: "a-part-head" }, el("h2", {}, ...(p.accounts.size ? [...p.accounts].map((a) => el("a", { href: accountUrl(name, a) }, a)) : ["Other apps"])),
        authorActions(name, { ...p, accounts: new Set() })), ...list(p.apps))) : list(apps)),
  ];
}
function fillAuthor(name) {
  if (!allApps.some((a) => a.author === name)) return false;
  $("#author-body").replaceChildren(...authorView(name).filter(Boolean));
  return true;
}
function openAuthor(name) {
  go({ tab: nav.tab, cat: nav.cat, sheet: "author", author: name });
}

// ---------- licence text of an app ----------
function fillLicense(id) {
  const app = findApp(id);
  if (!app || !app.license_text) return false;
  const text = el("pre", { class: "license-text" }, "Loading…");
  const source = app.source_version_url || app.source_code_url;
  $("#license-body").replaceChildren(
    el("h2", { id: "license-title", class: "big" }, `License of ${app.name}`),
    el("p", { class: "muted" }, [app.license, app.version].filter(Boolean).join(" · ")),
    source ? el("p", {}, el("a", { href: source }, "Source code of this app")) : "",
    text);
  fetch(app.license_text).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
    .then((t) => { text.textContent = t; })
    .catch(() => { text.textContent = "The license text couldn't be loaded. You can find it in the app's source code."; });
  return true;
}

// ---------- favourites: a list in this browser, and the same list in the account while signed in ----------
// The list on the device is always complete, so favourites work without an account, offline and when the
// service is down. Syncing with the account is further down ("favourites in the account").
const FAV_KEY = "favourites";
function getFavs() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; }
}
function setFavs(ids) {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(ids)); } catch {}
  renderProfile();
}
// Opened with a personal store address (<service>/my/…, or #my=…; made in "Your account"): the favourites of that account can be read and
// not changed. They are never mixed into the device's own list, so a link from somebody else can't put theirs there or
// send them to an account. Signed in here, the account's own list counts. The key goes out of the address right away,
// so that it isn't in anything that is shared. In the path it has to stay, and what is shared has the store's address.
const MY_KEY = "xs_my"; // { key, apps }: shown until the service has answered, and when it doesn't
const LEFT_KEY = "xs_my_left"; // the address in the path that somebody signed out at
let my = null;
(function takeAddress() {
  const inPath = elsewhere && location.pathname.match(/\/my\/([0-9a-f]{64})\/?$/)?.[1];
  const key = inPath || location.hash.match(/^#my=([0-9a-f]{64})$/)?.[1];
  try {
    if (inPath && sessionStorage.getItem(LEFT_KEY) === inPath) return; // signed out here, and only reloaded since
    if (key) sessionStorage.setItem(MY_KEY, key);
    const mine = key || sessionStorage.getItem(MY_KEY); // after a reload
    if (!mine) return;
    const last = JSON.parse(localStorage.getItem(MY_KEY));
    my = { key: mine, apps: last?.key === mine ? last.apps : [], lists: last?.key === mine ? listsIn(last) : [], state: "loading" };
  } catch { if (key) my = { key, apps: [], lists: [], state: "loading" }; }
  if (key && !inPath) history.replaceState(null, "", location.pathname + location.search);
})();
// Signed in inside Delta Chat on Android: shown in the same way, as it can only be read there. More at "signed in inside
// Delta Chat on Android". { key, n, me, apps, lists }: the public key, a number that counts requests, and what was shown last
const PHONE_KEY = "xs_phone";
function phoneSignIn() { try { return env.androidWebView ? JSON.parse(localStorage.getItem(PHONE_KEY)) : null; } catch { return null; } }
function savePhone(o) { try { o ? localStorage.setItem(PHONE_KEY, JSON.stringify(o)) : localStorage.removeItem(PHONE_KEY); } catch {} }
function takePhone() {
  const p = phoneSignIn();
  if (p?.key) my = { phone: p.key, me: p.me || {}, apps: p.apps || [], lists: listsIn(p), state: "loading" };
}
takePhone();
// what an address or the browser's storage says, as far as it looks like lists
function listsIn(x) { return Array.isArray(x?.lists) ? x.lists.filter((l) => Number.isInteger(l?.id) && typeof l.name === "string" && Array.isArray(l.apps)) : []; }
const myLists = () => (my && !storeToken() ? my.lists : []);
const myFavs = () => (my && !storeToken() ? my.apps : []);
const shownFavs = () => [...new Set([...getFavs(), ...myFavs()])];
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.1C1.6 8 3.6 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.5 0 5.5 3.5 4.3 6.9-1.7 4.5-9.2 9.1-9.2 9.1Z"/></svg>';
function favButton(app) {
  const b = el("button", { class: "fav-btn", "data-fav": app.id, "aria-label": `Favourite ${app.name}` });
  b.innerHTML = HEART;
  b.addEventListener("click", () => {
    if (myFavs().includes(app.id)) {
      $("#my-fixed").showModal();
      return;
    }
    const favs = getFavs(), on = !favs.includes(app.id);
    setFavs(on ? [...favs, app.id] : favs.filter((id) => id !== app.id));
    drawHearts();
    favChanged(app.id, on);
  });
  b.setAttribute("aria-pressed", String(shownFavs().includes(app.id)));
  return b;
}
function drawHearts() {
  const favs = shownFavs();
  for (const b of document.querySelectorAll("[data-fav]")) b.setAttribute("aria-pressed", String(favs.includes(b.dataset.fav)));
}
// another tab changed them (also when it signed out)
window.addEventListener("storage", (e) => { if (e.key === FAV_KEY) { renderProfile(); drawHearts(); } });

// ---------- tabs: Discover, Categories, Profile ----------
function showTab(name) {
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== `view-${name}`;
  $("#footer").hidden = name !== "discover"; // Profile has its own About section
  for (const b of document.querySelectorAll(".tabbar button")) {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}
for (const b of document.querySelectorAll(".tabbar button")) {
  b.addEventListener("click", () => {
    const t = b.dataset.tab;
    // tapping the tab you're on, at its top level, just scrolls up; otherwise it goes to that tab's start
    if (t === nav.tab && !nav.sheet && !nav.cat) window.scrollTo({ top: 0, behavior: scrollBehavior() });
    else go({ tab: t });
  });
}

function renderCategories() {
  const byCat = new Map();
  for (const a of allApps) for (const c of categoriesOf(a)) byCat.set(c, [...(byCat.get(c) || []), a]);
  $("#cat-grid").replaceChildren(...[...byCat].sort((a, b) => b[1].length - a[1].length).map(([cat, apps]) =>
    el("button", { class: "cat-card", onclick: () => go({ tab: "categories", cat }), style: `--c:${(CATEGORY_ICON[cat] || CATEGORY_ICON.other)[0]}` },
      catIcon(cat, 44),
      el("div", {}, el("b", {}, CATEGORY_LABEL[cat] || capitalize(cat)), el("br"), el("span", {}, `${apps.length} app${apps.length === 1 ? "" : "s"}`)),
      el("div", { class: "cat-apps" }, ...apps.slice(0, 3).map((a) => icon(a, 30))))));
}
let listedCat = null; // the category that #cat-list holds
function showCategory(cat) {
  $("#cat-grid").hidden = !!cat;
  $("#cat-list").hidden = !cat;
  $("#cat-bar").hidden = !cat;
  $("#view-categories").classList.toggle("in-cat", !!cat);
  $("#cat-bar-title").replaceChildren(...(cat ? [catIcon(cat, 22), CATEGORY_LABEL[cat] || capitalize(cat)] : []));
  $("#cat-title").replaceChildren(...(cat ? [catIcon(cat, 40), CATEGORY_LABEL[cat] || capitalize(cat)] : ["Categories"]));
  $("#cat-title").classList.toggle("with-icon", !!cat);
  $("#cat-polished").hidden = !!cat || $("#cat-polished").classList.contains("none");
  // opening an app and going back come through here too: then the list is already there
  if (!cat || cat === listedCat) return;
  $("#cat-list").replaceChildren(...allApps.filter((a) => inCategory(a, cat)).map((a) => tile(a)));
  listedCat = cat;
}
$("#cat-back").addEventListener("click", () => back());
// the bar gets its glass background once the page scrolls, and the title once the big one is under the bar
function updateCatBar() {
  const bar = $("#cat-bar");
  if (bar.hidden) return;
  const barBottom = bar.getBoundingClientRect().bottom;
  bar.classList.toggle("scrolled", window.scrollY > 0);
  bar.classList.toggle("titled", $("#cat-title").getBoundingClientRect().bottom <= barBottom);
}
window.addEventListener("scroll", updateCatBar, { passive: true });

// "Your ratings and reviews": apps you only rated first, each with a way to write about it, then your reviews.
let ratedOpen = false;
const RATED_SHOWN = 5;
function starsOf(n, label = `You gave ${plural(n, "star")}`) {
  return el("span", { class: "my-stars", role: "img", "aria-label": label }, "★".repeat(n), el("i", {}, "★".repeat(5 - n)));
}
function renderMyRatings() {
  const rated = Object.entries(myRatings).filter(([id]) => !myReviews[id]).map(([id, n]) => [findApp(id), n]).filter(([a]) => a);
  const reviewed = Object.entries(myReviews).map(([id, r]) => [findApp(id), r]).filter(([a]) => a);
  const all = rated.length + reviewed.length;
  // until both lists are here, the row says what it said last time
  const last = mineKnown ? null : seen?.mine ?? null;
  $("#p-ratings").hidden = last === null ? !all : !last;
  const waiting = reviewed.filter(([, r]) => r.status === "pending").length;
  const declined = reviewed.filter(([, r]) => r.status === "rejected").length;
  $("#p-ratings-sum").textContent = [plural(rated.length + reviewed.filter(([a]) => myRatings[a.id]).length, "app") + " rated",
    reviewed.length ? plural(reviewed.length, "review") : "", waiting ? `${waiting} waiting` : "", declined ? `${declined} not published` : ""]
    .filter(Boolean).join(" · ");
  if (mineKnown && allApps.length) remember({ mine: all ? $("#p-ratings-sum").textContent : "" });
  if (last) $("#p-ratings-sum").textContent = last;
  $("#mine-rated").hidden = !rated.length;
  const some = ratedOpen || rated.length <= RATED_SHOWN + 1 ? rated : rated.slice(0, RATED_SHOWN);
  $("#p-ratings-list").replaceChildren(...some.map(([a, n]) => el("li", { class: "mine-rated" },
    el("button", { class: "mine-open", onclick: () => openDetail(a.id) }, icon(a, 40),
      el("span", {}, el("b", {}, a.name), starsOf(n))),
    el("button", { class: "mine-write", "aria-label": `Write a review of ${a.name}`, onclick: () => openWrite(a) }, "Write a review"))));
  $("#p-ratings-more").hidden = some === rated;
  $("#p-ratings-more").textContent = `Show all ${rated.length}`;
  $("#mine-reviews").hidden = !reviewed.length;
  $("#p-reviews-list").replaceChildren(...reviewed.map(([a, r]) => el("li", {},
    el("button", { onclick: () => openDetail(a.id) }, icon(a, 40),
      el("span", {}, el("b", {}, a.name), r.stars ? starsOf(r.stars) : null, el("span", { class: "muted" }, r.body),
        nameNote(r) ? el("span", { class: "muted mr-name" }, nameNote(r)) : null),
      el("span", { class: `st ${r.status}` }, statusText(r))))));
}
$("#p-ratings-more").addEventListener("click", () => { ratedOpen = true; renderMyRatings(); });
// synced favourites can arrive at any time: the keyboard focus stays where it is
function renderProfile() { keepFocus($("#view-profile"), drawProfile); }
// favourites saved before an app got editions point at an edition id
const appsOf = (ids) => [...new Set(ids.map((id) => allApps.find((a) => a.id === id || (a.editions && a.editions.some((e) => e.id === id)))))].filter(Boolean);
function drawProfile() {
  renderMyRatings();
  const found = appsOf(shownFavs());
  // while the catalog loads, empty tiles keep the place of the favourites, so nothing below them moves later
  const favs = appsPending ? shownFavs().map(() => null) : found;
  const draw = (a) => a ? tile(a) : waitingTile();
  favs.reverse(); // the newest first: with many of them, that one would be the one not shown here
  const empty = () => el("li", { class: "empty-card" }, useIcon("i-heart"),
    el("span", {}, el("b", {}, "No favourites yet"), el("span", { class: "muted" }, "Tap the heart on an app to save it here.")));
  // a few here, or the account would end up far down the page (on phones one less, see #p-favs.some)
  const some = favs.length > FAVS_SHOWN ? favs.slice(0, FAVS_SHOWN) : favs;
  $("#fav-list").replaceChildren(...(favs.length ? some.map(draw) : [empty()]));
  $("#favs-all-list").replaceChildren(...(favs.length ? favs.map(draw) : [empty()]));
  $("#p-favs").classList.toggle("some", some !== favs);
  $("#p-favs-all").hidden = some === favs;
  $("#p-favs-all").replaceChildren(`Show all ${favs.length} favourites `, chevron());
  // the sign-in card comes first only while there are no favourites and signing in works
  const first = favs.length || !SERVICE ? $("#p-favs") : $("#signin-card");
  const second = first.id === "p-favs" ? $("#signin-card") : $("#p-favs");
  if (second.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) second.before(first);
  if ($("#p-favs").nextElementSibling.id !== "p-mylists") $("#p-favs").after($("#p-mylists"));
  drawMyLists();
}
const FAVS_SHOWN = 4;
// as tall as tile(), whatever the text size
function waitingTile() {
  return el("li", { class: "tile waiting", "aria-hidden": "true" }, el("span", { class: "icon" }),
    el("div", { class: "tile-text" }, el("div", { class: "tile-name" }, el("b", {}, "\u00a0")), el("span", {}, "\u00a0")),
    el("div", { class: "get-wrap" }, el("span", { class: "get" }, "Get"), el("span", { class: "get-note" }, "\u00a0")));
}
$("#p-favs-all").addEventListener("click", () => showSheet("favourites"));

// ---------- navigation ----------
// Every screen is one history entry: { tab, cat, sheet, app | author, d (depth), y (scroll), f (focus),
// shot (the open screenshot) }.
// pushState only, no page loads, so it is safe in Delta Chat's picker. Back (the Back buttons,
// Escape, the system back gesture) always returns to exactly the previous screen and its scroll
// position. Sheets (app, developer, all apps, setup, ...) stack on top of the current tab; a
// category link opens that category in the Categories tab; tapping a tab goes to its start.
// each sheet scrolls in an inner .sheet-scroll, so its bar never moves with the content
for (const sh of document.querySelectorAll(".sheet")) {
  const scroll = el("div", { class: "sheet-scroll" });
  scroll.append(...[...sh.children].filter((c) => !c.classList.contains("sheet-bar")));
  sh.append(scroll);
}
const scrollBox = (id) => $(`#${id} .sheet-scroll`);
const SHEET_HASH = { setup: "#setup", test: "#test", allapps: "#all", webxdc: "#webxdc", about: "#about", imprint: "#imprint", problem: "#report", terms: "#terms", privacy: "#privacy", polished: "#polished", polishedapps: "#polished-apps", signin: "#signin", write: "#write", myratings: "#my-ratings", favourites: "#favourites", account: "#account", name: "#name", address: "#address", lists: "#lists" };
const LIST_SHEETS = { list: "", listedit: "/edit", listadd: "/add", listshare: "/share" };
let nav = { tab: "discover", cat: null, sheet: null, d: 0 };
let openSheet = null;
function hashOf(s) {
  if (s.sheet === "detail") return `#app/${encodeURIComponent(s.app)}`;
  if (s.sheet === "author") return `#developer/${encodeURIComponent(s.author)}`;
  if (s.sheet === "license") return `#license/${encodeURIComponent(s.app)}`;
  if (s.sheet in LIST_SHEETS) return `#list/${encodeURIComponent(s.list)}${LIST_SHEETS[s.sheet]}`;
  if (s.sheet === "problem" && s.app) return `#report/${encodeURIComponent(s.app)}`;
  if (s.sheet) return SHEET_HASH[s.sheet] || `#${s.sheet}`;
  if (s.cat) return `#category/${encodeURIComponent(s.cat)}`;
  return s.tab === "discover" ? location.pathname + location.search : `#${s.tab}`;
}
// a broken %-escape in a link must not stop the store from loading
function decodeHash(s) { try { return decodeURIComponent(s); } catch { return s; } }
function stateFromHash() {
  const h = location.hash;
  let m;
  if ((m = h.match(/^#app\/(.+)$/))) return { tab: "discover", sheet: "detail", app: decodeHash(m[1]) };
  if ((m = h.match(/^#developer\/(.+)$/))) return { tab: "discover", sheet: "author", author: decodeHash(m[1]) };
  if ((m = h.match(/^#license\/(.+)$/))) return { tab: "discover", sheet: "license", app: decodeHash(m[1]) };
  if ((m = h.match(/^#category\/(.+)$/))) return { tab: "categories", cat: decodeHash(m[1]) };
  if ((m = h.match(/^#report\/(.+)$/))) return { tab: "discover", sheet: "problem", app: decodeHash(m[1]) };
  if ((m = h.match(/^#list\/((?:my-)?\d+)(\/edit|\/add|\/share)?$/))) return { tab: "profile", sheet: { "/edit": "listedit", "/add": "listadd", "/share": "listshare" }[m[2]] || "list", list: m[1] };
  if (h === "#copyright") return { tab: "discover", sheet: "problem", topic: "copyright" }; // the old copyright page
  if (h === "#categories" || h === "#profile") return { tab: h.slice(1) };
  for (const [id, hh] of Object.entries(SHEET_HASH)) if (h === hh) return { tab: "discover", sheet: id };
  if (h === "#my-reviews") return { tab: "discover", sheet: "myratings" }; // the reviews had a page of their own
  return { tab: "discover" };
}
// ---------- keyboard focus ----------
// Opening a screen moves the focus to its heading, and going back returns it to what opened the
// screen. Lists and app pages are drawn anew in between, so the focus is remembered as a place
// ("the button named X in #rows"), not as an element.
const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex]";
const nameOf = (e) => e.getAttribute("aria-label") || e.textContent;
const isShown = (e) => e.isConnected && e.getClientRects().length > 0 && !e.closest("[inert]");
let lastClicked = null; // Safari doesn't focus a button that is tapped
document.addEventListener("click", (e) => { lastClicked = e.target.closest(FOCUSABLE); }, true);
function focusPlace() {
  const e = document.activeElement !== document.body ? document.activeElement : lastClicked;
  if (!e || !isShown(e)) return null;
  if (e.id) return { id: e.id };
  const box = e.closest("[id]");
  return box && { id: box.id, i: [...box.querySelectorAll(FOCUSABLE)].indexOf(e), name: nameOf(e) };
}
function findPlace(f) {
  const box = f && document.getElementById(f.id);
  if (!box || f.i === undefined) return box;
  const all = [...box.querySelectorAll(FOCUSABLE)];
  // the same name closest to where it was; if that is gone, whatever took its place
  const same = all.filter((e) => nameOf(e) === f.name).sort((a, b) => Math.abs(all.indexOf(a) - f.i) - Math.abs(all.indexOf(b) - f.i));
  return same[0] || all[Math.min(f.i, all.length - 1)];
}
function focusOn(e) {
  if (!e || !isShown(e)) return false;
  if (!e.matches(FOCUSABLE)) e.tabIndex = -1; // headings
  e.focus({ preventScroll: true });
  return true;
}
const headingOf = (s) => (s.sheet ? document.getElementById($(`#${s.sheet}`).getAttribute("aria-labelledby")) : $(`#view-${s.tab} h1`));
// Redraw a part of the page without losing the focus inside it.
function keepFocus(box, draw) {
  const f = box.contains(document.activeElement) ? focusPlace() : null;
  draw();
  if (!f) return;
  keepingFocus = true;
  focusOn(findPlace(f));
  keepingFocus = false;
}

const STORE_NAME = document.title; // as index.html has it, so a fork only names its store there
// Only a newly opened sheet slides in. The one it opens from stays under it until then, or the home page
// would show through. Back shows the sheet below at once, as it was never gone.
function showSheets(id, goingBack) {
  const opening = !goingBack && id !== openSheet;
  const isBelow = (sh) => opening && !!id && sh.id === openSheet;
  for (const sh of document.querySelectorAll(".sheet")) {
    sh.hidden = sh.id !== id && !isBelow(sh);
    sh.inert = isBelow(sh);
    sh.classList.toggle("below", isBelow(sh));
    sh.classList.toggle("opening", opening && sh.id === id);
  }
  const below = $(".sheet.below");
  if (!below) return;
  // no animation with reduced motion, then this is done right away
  Promise.allSettled($(`#${id}`).getAnimations().map((a) => a.finished))
    .then(() => { if (below.classList.contains("below")) below.hidden = true; });
}
const scrollerOf = (s) => (s.sheet ? scrollBox(s.sheet) : document.scrollingElement);
function render(s, y = 0, first = false) {
  hideViewer();
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  if (nav.sheet === "listedit") saveListTexts();
  const full = { tab: "discover", cat: null, sheet: null, d: 0, ...s };
  if (full.sheet === "copyright") Object.assign(full, { sheet: "problem", topic: "copyright" }); // history from before that page was replaced
  if (full.sheet === "detail" && !fillDetail(full.app)) full.sheet = null;
  if (full.sheet === "author" && !fillAuthor(full.author)) full.sheet = null;
  if (full.sheet === "license" && !fillLicense(full.app)) full.sheet = null;
  if (full.sheet in LIST_SHEETS && !fillList(full)) full.sheet = String(full.list).startsWith("my-") ? null : "lists";
  leavingList = false;
  if (full.sheet === "problem") {
    fillReport(full.app, full.topic);
    delete full.topic; // only the first time, so a topic chosen since then stays
  }
  if (full.sheet === "test") setupShareLab();
  if (full.cat && !allApps.some((a) => inCategory(a, full.cat))) full.cat = null;
  const goingBack = full.d < nav.d;
  nav = full;
  showTab(full.tab);
  showCategory(full.tab === "categories" ? full.cat : null);
  showSheets(full.sheet, goingBack);
  document.body.classList.toggle("locked", !!full.sheet);
  // the page behind an open sheet can't be reached, by keyboard or screen reader
  for (const e of [$("#home"), $("#dock")]) e.inert = !!full.sheet;
  openSheet = full.sheet;
  const heading = headingOf(full);
  document.title = full.sheet || full.cat || full.tab !== "discover" ? `${heading.textContent} · ${STORE_NAME}` : STORE_NAME;
  // set the scroll position after the target is visible, otherwise browsers ignore it
  scrollerOf(full).scrollTop = y;
  updateCatBar();
  if (full.sheet === "detail") showDetailBar(y > 140);
  if (full.sheet === "detail" && full.shot !== undefined) return showViewer(full.shot);
  if (first && !full.sheet) return;
  if (focusOn(findPlace(full.f))) return;
  // a tab button that was just used keeps the focus
  if (full.sheet || document.activeElement === document.body || !isShown(document.activeElement)) focusOn(heading);
}
function go(next, { replace = false } = {}) {
  const s = { tab: "discover", cat: null, sheet: null, ...next, d: replace ? nav.d : nav.d + 1 };
  if (!replace) history.replaceState({ ...nav, y: scrollerOf(nav).scrollTop, f: focusPlace() }, "", hashOf(nav));
  if (replace) history.replaceState(s, "", hashOf(s));
  else history.pushState(s, "", hashOf(s));
  render(s, 0);
}
function back() {
  if (nav.d > 0) return history.back();
  // opened straight from a link: go up one level instead of leaving the store
  if (nav.sheet) go({ tab: nav.tab, cat: nav.cat }, { replace: true });
  else if (nav.cat) go({ tab: "categories" }, { replace: true });
}
// kept for the buttons that open the plain sheets (setup, test, all apps, about, what is webxdc)
function showSheet(id) { go({ tab: nav.tab, cat: nav.cat, sheet: id }); }
const closeSheet = back;
window.addEventListener("popstate", (e) => {
  const st = e.state && e.state.tab ? e.state : { ...stateFromHash(), d: 0 };
  if (!$("#viewer").hidden && st.d === nav.d - 1 && st.sheet === "detail") { // only the viewer closes, the page below is still there
    nav = st;
    return returnToShots();
  }
  // the page of a list that was deleted: on to the one before it
  if (st.sheet in LIST_SHEETS && lists && st.d > 0 && st.d < nav.d && !listOf(st.list)) {
    nav = { ...nav, d: st.d };
    return history.back();
  }
  render(st, st.y || 0);
});
// links like …/#app/md-docs pasted into an already open store
window.addEventListener("hashchange", () => {
  if (history.state && history.state.tab) return; // our own history entry, popstate handles it
  const s = { ...stateFromHash(), d: nav.d + 1 };
  history.replaceState(s, "", hashOf(s));
  render(s, 0);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if ($("dialog[open]")) return; // the browser closes the dialog, the page under it stays
  if ($("#dock").classList.contains("searching")) return closeSearch();
  if (nav.sheet || nav.cat || nav.d > 0) back();
});

// ---------- screenshot viewer ----------
// Full screen on top of the app page, as its own history entry (the page's state plus `shot`), so
// Back closes it. The app page below stays as it is, with its scroll position and chosen edition.
// Swipe, pinch, double tap and drag down are handled here, because the browser's own pinch would
// zoom the whole page including the buttons.
const MAX_ZOOM = 5;
const stage = $("#viewer-stage");
const viewer = { imgs: [], i: 0, z: 1, x: 0, y: 0, opened: -1000 }; // the open image: zoom, and how far it is moved from the middle
const shotButtons = () => [...document.querySelectorAll("#detail .shot")];
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function openShot(app, i) {
  // the edition may have been switched on the page; after a reload it has to be the same one
  const s = { ...nav, app: app.edition || app.id, shot: i, d: nav.d + 1 };
  history.replaceState({ ...nav, y: scrollerOf(nav).scrollTop, f: focusPlace() }, "", hashOf(nav));
  history.pushState(s, "", hashOf(s));
  nav = s;
  viewer.opened = performance.now();
  showViewer(i);
}
function showViewer(i) {
  const srcs = shotButtons().map((b) => b.firstChild.src);
  if (!srcs.length) return;
  viewer.imgs = srcs.map((src, n) => el("img", { src, alt: `Screenshot ${n + 1} of ${srcs.length}`, draggable: "false" }));
  $("#viewer-track").replaceChildren(...viewer.imgs.map((img) => el("div", { class: "viewer-slide" }, img)));
  $("#viewer").classList.toggle("single", srcs.length < 2);
  $("#viewer").hidden = false;
  $("#detail").inert = true;
  showShot(clamp(i, 0, srcs.length - 1), false);
  $("#viewer-title").focus({ preventScroll: true });
}
function hideViewer() {
  if ($("#viewer").hidden) return;
  $("#viewer").hidden = true;
  pointers.clear();
  $("#viewer-track").replaceChildren();
  $("#detail").inert = false;
}
// Back from the viewer: the strip on the app page moves to the screenshot that was open last.
function returnToShots() {
  hideViewer();
  const b = shotButtons()[viewer.i];
  if (!b) return;
  const strip = b.parentElement;
  strip.scrollLeft += b.getBoundingClientRect().left - strip.getBoundingClientRect().left - parseFloat(getComputedStyle(strip).paddingLeft);
  focusOn(b);
}

function animate(on) { $("#viewer").classList.toggle("animate", on); }
function showShot(i, animated = true) {
  const n = viewer.imgs.length;
  const changed = i !== viewer.i;
  viewer.i = i;
  animate(animated);
  viewer.imgs.forEach((img, k) => { if (k !== i) img.style.transform = ""; });
  setZoom(1, 0, 0);
  moveTrack(0);
  $("#viewer-title").textContent = `${i + 1} of ${n}`;
  $("#viewer-title").setAttribute("aria-label", `Screenshot ${i + 1} of ${n}`);
  $("#viewer-prev").setAttribute("aria-disabled", String(i === 0));
  $("#viewer-next").setAttribute("aria-disabled", String(i === n - 1));
  if (changed && animated) say(`Screenshot ${i + 1} of ${n}`);
}
function stepShot(by) {
  const i = viewer.i + by;
  if (i >= 0 && i < viewer.imgs.length) showShot(i);
}
const moveTrack = (dx) => { $("#viewer-track").style.transform = `translateX(calc(${-100 * viewer.i}% + ${dx}px))`; };

// the space for the image, and the size of the picture in it at zoom 1
function shotBox() {
  const img = viewer.imgs[viewer.i];
  const slide = img.parentElement;
  const css = getComputedStyle(slide);
  const [top, bottom] = [parseFloat(css.paddingTop), parseFloat(css.paddingBottom)];
  const W = slide.clientWidth, H = slide.clientHeight - top - bottom;
  const fit = img.naturalWidth ? Math.min(W / img.naturalWidth, H / img.naturalHeight) : 0;
  return { W, H, cx: W / 2, cy: top + H / 2, w: fit ? img.naturalWidth * fit : W, h: fit ? img.naturalHeight * fit : H };
}
function setZoom(z, x, y) {
  const b = shotBox();
  const [mx, my] = [Math.max(0, (b.w * z - b.W) / 2), Math.max(0, (b.h * z - b.H) / 2)];
  Object.assign(viewer, { z, x: clamp(x, -mx, mx), y: clamp(y, -my, my) });
  viewer.imgs[viewer.i].style.transform = `translate(${viewer.x}px, ${viewer.y}px) scale(${z})`;
  $("#viewer").style.setProperty("--shade", 1);
  $("#viewer").classList.toggle("zoomed", z > 1);
  $("#viewer-zoom").setAttribute("aria-label", z > 1 ? "Zoom out" : "Zoom in");
}
// zoom so that the point of the picture under (px, py) stays there
function zoomAt(z, px, py, from = viewer) {
  const { cx, cy } = shotBox();
  const k = z / from.z;
  setZoom(z, px - cx - (from.px ?? px) * k + cx * k + from.x * k, py - cy - (from.py ?? py) * k + cy * k + from.y * k);
}
function toggleZoom(px, py) {
  const b = shotBox();
  animate(true);
  if (viewer.z > 1) return setZoom(1, 0, 0);
  // a wide screenshot on an upright phone (or the other way round) grows until it fills the screen
  zoomAt(clamp(Math.max(b.H / b.h, b.W / b.w), 2.5, MAX_ZOOM), px ?? b.cx, py ?? b.cy);
}

const pointers = new Map();
let gesture = null; // { mode, x, y, t: where and when it began, from: the zoom then }
let lastTap = { t: 0 };
function beginGesture(moved) {
  const [a, b] = [...pointers.values()];
  gesture = b
    ? { mode: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, from: { z: viewer.z, x: viewer.x, y: viewer.y, px: (a.x + b.x) / 2, py: (a.y + b.y) / 2 } }
    : { mode: viewer.z > 1 && moved ? "pan" : null, moved, x: a.x, y: a.y, t: performance.now(), from: { x: viewer.x, y: viewer.y } };
}
stage.addEventListener("pointerdown", (e) => {
  if (e.button || pointers.size === 2) return;
  stage.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  animate(false);
  if (pointers.size === 2) { moveTrack(0); setZoom(viewer.z, viewer.x, viewer.y); } // a second finger ends a swipe
  beginGesture(pointers.size === 2);
});
stage.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gesture.mode === "pinch") {
    const [a, b] = [...pointers.values()];
    return zoomAt(clamp(gesture.from.z * Math.hypot(a.x - b.x, a.y - b.y) / gesture.dist, .7, MAX_ZOOM), (a.x + b.x) / 2, (a.y + b.y) / 2, gesture.from);
  }
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (!gesture.mode) {
    if (Math.hypot(dx, dy) < 8) return;
    gesture.moved = true;
    gesture.mode = viewer.z > 1 ? "pan" : Math.abs(dx) > Math.abs(dy) ? "swipe" : "drag";
  }
  if (gesture.mode === "pan") setZoom(viewer.z, gesture.from.x + dx, gesture.from.y + dy);
  if (gesture.mode === "swipe") moveTrack(viewer.imgs[viewer.i + (dx < 0 ? 1 : -1)] ? dx : dx / 3); // heavier past the ends
  if (gesture.mode === "drag") {
    const down = Math.max(0, dy);
    viewer.imgs[viewer.i].style.transform = `translate(${dx * (down ? 1 : 0)}px, ${down}px) scale(${1 - Math.min(.3, down / 1500)})`;
    $("#viewer").style.setProperty("--shade", 1 - Math.min(.7, down / 500));
  }
});
function endGesture(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) return beginGesture(true); // one finger left after a pinch: it moves the picture
  const { mode, moved, x, y, t } = gesture;
  const cancelled = e.type === "pointercancel";
  const dx = e.clientX - x, dy = e.clientY - y, ms = Math.max(1, performance.now() - t);
  animate(true);
  if (mode === "swipe") {
    const far = Math.abs(dx) > stage.clientWidth / 4 || (Math.abs(dx) > 24 && Math.abs(dx) / ms > .4);
    const next = viewer.i - Math.sign(dx);
    return showShot(far && !cancelled && viewer.imgs[next] ? next : viewer.i);
  }
  if (mode === "drag") {
    if (!cancelled && (dy > 120 || (dy > 40 && dy / ms > .5))) return back();
    return setZoom(1, 0, 0);
  }
  if (viewer.z < 1.05) setZoom(1, 0, 0); // pinched smaller than the screen: spring back
  if (moved || cancelled || ms > 500) return;
  tap(e);
}
stage.addEventListener("pointerup", endGesture);
stage.addEventListener("pointercancel", endGesture);
function tap(e) {
  if (performance.now() - viewer.opened < 400) return; // the second click of a double click on the thumbnail
  const b = shotBox();
  const second = performance.now() - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
  lastTap = { t: second ? 0 : performance.now(), x: e.clientX, y: e.clientY };
  // one click with a mouse, two taps with a finger; a double click counts as one click
  if (e.pointerType === "mouse" ? second : !second && viewer.z > 1) return;
  const beside = Math.abs(e.clientX - b.cx) > b.w / 2 || Math.abs(e.clientY - b.cy) > b.h / 2;
  if (viewer.z === 1 && beside && !second) return back();
  if (e.pointerType === "mouse" || second) toggleZoom(e.clientX, e.clientY);
}
// a trackpad pinch arrives as a wheel event with ctrlKey
stage.addEventListener("wheel", (e) => {
  e.preventDefault();
  animate(false);
  if (e.ctrlKey) zoomAt(clamp(viewer.z * Math.exp(-e.deltaY / 100), 1, MAX_ZOOM), e.clientX, e.clientY);
  else if (viewer.z > 1) setZoom(viewer.z, viewer.x - e.deltaX, viewer.y - e.deltaY);
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if ($("#viewer").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const [dx, dy] = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] || [0, 0];
  if (dx || dy) {
    e.preventDefault();
    animate(true);
    if (viewer.z > 1) setZoom(viewer.z, viewer.x + dx * 80, viewer.y + dy * 80);
    else if (dx) stepShot(-dx);
  } else if ("+=-0".includes(e.key)) {
    e.preventDefault();
    animate(true);
    const { cx, cy } = shotBox();
    zoomAt(e.key === "0" ? 1 : clamp(viewer.z * (e.key === "-" ? 1 / 1.5 : 1.5), 1, MAX_ZOOM), cx, cy);
  }
});
$("#viewer-close").addEventListener("click", back);
$("#viewer-zoom").addEventListener("click", () => toggleZoom());
$("#viewer-prev").addEventListener("click", () => stepShot(-1));
$("#viewer-next").addEventListener("click", () => stepShot(1));
window.addEventListener("resize", () => { if (!$("#viewer").hidden) showShot(viewer.i, false); }); // turned phone

let miniApp = null;
function setMiniGet(app) {
  miniApp = app;
  $("#d-get-mini").href = app.xdc;
  $("#d-get-mini").setAttribute("aria-label", `Get ${app.name}`);
}
function renderDetail(app) {
  const y = scrollBox("detail").scrollTop;
  keepFocus($("#detail-body"), () => $("#detail-body").replaceChildren(...detailView(app).filter(Boolean)));
  setMiniGet(app);
  scrollBox("detail").scrollTop = y;
}
function fillDetail(id) {
  const app = findApp(id);
  if (!app) return false;
  $("#detail-body").replaceChildren(...detailView(app).filter(Boolean));
  setMiniGet(app);
  $("#d-bar-icon").replaceChildren(icon(app, 30));
  return true;
}
function openDetail(id) {
  go({ tab: nav.tab, cat: nav.cat, sheet: "detail", app: id });
}
// once the big header scrolls away, the bar shows the app icon in the middle and a small Get, like the App Store
function showDetailBar(on) {
  $("#d-get-mini").classList.toggle("show", on);
  $("#d-bar-icon").classList.toggle("show", on);
}
scrollBox("detail").addEventListener("scroll", () => showDetailBar(scrollBox("detail").scrollTop > 140));
$("#d-get-mini").addEventListener("click", (e) => {
  note("get (mini button)");
  // same as the big Get button (which knows the chosen edition)
  if (IOS_PWA && navigator.share) { e.preventDefault(); $("#detail .d-actions a.get").click(); }
  else if (miniApp) countDownload(miniApp);
});
$("#detail-back").addEventListener("click", back);
// every sheet's Back looks the same, whatever its markup says
for (const b of document.querySelectorAll("[data-close]")) {
  b.classList.add("glass");
  b.innerHTML = $("#detail-back").innerHTML;
  b.addEventListener("click", back);
}

// index.html has already asked for these files; trying again asks anew
// the addresses in apps.json are relative to the store
function fromStore(app) {
  const full = (path) => path && new URL(path, pickerUrl).href;
  for (const k of ["xdc", "icon", "thumb", "license_text"]) app[k] = full(app[k]);
  app.screenshots = (app.screenshots || []).map(full);
}
function getFile(name) {
  const request = window.early?.[name] || fetch(elsewhere + name, { cache: "no-cache" });
  if (window.early) delete window.early[name];
  return request;
}
let appsPending = true; // the catalog is still on its way
let shownEarly = false;
// the first screen comes from the address (deep links like #app/md-docs or #category/game)
// The favourites of the personal store address come first: they are what the address is for
function renderMyRow() {
  const apps = appsOf(myFavs()).reverse();
  const track = el("ul", { class: "row-track", role: "list" }, ...apps.map((a) => tile(a)));
  track.style.setProperty("--rows", Math.min(3, apps.length));
  const broken = my?.state === "gone" && !storeToken();
  $("#my-row").hidden = !apps.length && !broken;
  $("#my-row").replaceChildren(...(broken ? [el("div", { class: "load-error" }, el("b", {}, "Your store address doesn't work anymore"),
    el("span", { class: "muted" }, "It was replaced or stopped. Copy the new one in the store in your browser, under “Your account”."))]
    : [el("section", { class: "block" }, el("div", { class: "block-head" }, el("h2", {}, "Your favourites")), track)]));
}

function firstScreen() { return history.state && history.state.tab ? history.state : { ...stateFromHash(), d: 0 }; }
// The profile hardly needs the catalog, so it shows right away and not Discover first
function showProfileEarly() {
  const start = firstScreen();
  if (start.tab === "profile" && !start.sheet) {
    renderProfile();
    render(start, start.y || 0, true);
    shownEarly = true;
  }
  document.documentElement.classList.remove("start-profile");
}
let appsLoadedResolve;
const appsLoaded = new Promise((r) => { appsLoadedResolve = r; });
async function loadApps() {
  try {
    // the store works without the criteria, only the lists behind the badge are missing then
    const gettingCriteria = getFile("polished.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const res = await getFile("apps.json");
    const data = await res.json();
    if (elsewhere) data.apps.forEach(fromStore);
    criteria = await gettingCriteria;
    renderCriteria();
    allApps = groupEditions(data.apps);
    appsPending = false;
    showLoadError(false);
    developers = data.developers || {};
    renderHome();
    renderCategories();
    renderPolishedApps();
    renderProfile();
    const start = firstScreen();
    // a profile that already shows stays where it was scrolled to
    render(start, shownEarly ? scrollerOf(start).scrollTop : start.y || 0, true);
    shownEarly = false;
    history.replaceState(nav, "", hashOf(nav)); // nav, not start: an unknown app id falls back to its tab
  } catch (e) {
    showLoadError(true);
    if (shownEarly && nav.tab === "profile" && !nav.sheet) showTab("discover"); // the message is there
    shownEarly = false;
    note(`apps.json: ${e}`);
  } finally {
    appsLoadedResolve(); // the account still loads without the app list
  }
  document.documentElement.classList.remove("loading");
}

function showLoadError(failed) {
  $("#load-error").hidden = !failed;
  $(".hero").hidden = failed;
  $("#show-all").hidden = failed;
}
$("#load-retry").addEventListener("click", async () => {
  await loadApps();
  if ($("#load-error").hidden) focusOn($("#discover-title"));
  else say("The apps still couldn't be loaded");
});

// ---------- share lab: find out which share payload makes Delta Chat show up ----------
const SHARE_VARIANTS = [
  ["file webxdc+zip", (blob, app) => ({ files: [new File([blob], `${app.id}.xdc`, { type: "application/webxdc+zip" })] })],
  ["file octet-stream", (blob, app) => ({ files: [new File([blob], `${app.id}.xdc`, { type: "application/octet-stream" })] })],
  ["file zip", (blob, app) => ({ files: [new File([blob], `${app.id}.xdc`, { type: "application/zip" })] })],
  ["file + title", (blob, app) => ({ files: [new File([blob], `${app.id}.xdc`, { type: "application/webxdc+zip" })], title: app.name })],
  ["url of .xdc", (blob, app) => ({ url: new URL(app.xdc, location.href).href })],
];
let labBlob = null, labStarted = false;
// Only once the test page opens: it downloads an app, which nobody else needs.
async function setupShareLab() {
  if (labStarted || !allApps.length || !shareApi["navigator.share"] || env.probablyDeltaChatPicker) return;
  labStarted = true;
  const app = allApps.find((a) => a.id === "ordered-shopping-list") || allApps.reduce((a, b) => (a.size <= b.size ? a : b));
  try {
    labBlob = await (await fetch(app.xdc)).blob();
  } catch (e) {
    note(`share lab: ${e}`);
    labStarted = false; // the next time the page opens, it tries again
    return;
  }
  const box = $("#share-lab-buttons");
  for (const [label, make] of SHARE_VARIANTS) {
    const b = document.createElement("button");
    b.className = "secondary small";
    b.textContent = label;
    b.addEventListener("click", async () => {
      const data = make(labBlob, app);
      const can = navigator.canShare ? navigator.canShare(data) : "n/a";
      try {
        await navigator.share(data);
        note(`lab ${label}: canShare=${can}, shared (which app? did it arrive as a working app?)`);
      } catch (e) {
        note(`lab ${label}: canShare=${can}, ${e.name}: ${e.message}`);
      }
    });
    box.append(b);
  }
  $("#share-lab").hidden = false;
}

// ---------- copy helpers ----------
async function copy(text, btn, shown = btn.previousElementSibling) {
  const label = btn.dataset.label ||= btn.textContent;
  clearTimeout(btn.resetTimer);
  btn.resetTimer = setTimeout(() => { btn.textContent = label; }, 2500);
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = "Copied";
  } catch {
    // Clipboard API is often blocked in WebViews: fall back to selecting the text.
    const r = document.createRange();
    r.selectNodeContents(shown);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    btn.textContent = "Selected, copy manually";
  }
  say(btn.textContent);
}

// ---------- install ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("#install").hidden = false;
  $("#install-box").hidden = false;
});
$("#install").addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  note(`install prompt: ${outcome}`);
  deferredPrompt = null;
  $("#install").hidden = true;
  $("#install-box").hidden = true;
});
window.addEventListener("appinstalled", () => note("installed as PWA"));
if (env.isIOS && !env.standalone && !env.iosWebView) {
  $("#ios-install").hidden = false;
  $("#install-box").hidden = false;
}

// ---------- setup sheet ----------
function setupSetup() {
  const mine = env.isAndroid || env.isIOS ? "mobile" : "desktop";
  document.querySelector(`.platform[data-platform="${mine}"]`).classList.add("mine");
  // The banner shows in the browser while the store isn't installed as an app;
  // inside Delta Chat's app picker it would make no sense.
  $("#setup-banner").hidden = env.probablyDeltaChatPicker || env.standalone;
  const open = () => showSheet("setup", { sheet: "setup", hash: "#setup" });
  $("#setup-banner").addEventListener("click", open);
  $("#p-setup-end").addEventListener("click", open);
  $("#about-test").addEventListener("click", () => showSheet("test", { sheet: "test", hash: "#test" }));
  $("#show-all").addEventListener("click", () => showSheet("allapps"));
  for (const id of ["#open-webxdc", "#p-webxdc", "#about-webxdc"]) $(id).addEventListener("click", () => showSheet("webxdc"));
  $("#open-w2g").addEventListener("click", () => $("#w2g").showModal());
  $("#w2g-close").addEventListener("click", () => $("#w2g").close());
  // a tap beside the dialog lands on the dialog element itself, outside its box
  $("#w2g").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (e.target === e.currentTarget && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) e.currentTarget.close();
  });
  for (const id of ["#open-about", "#p-about"]) $(id).addEventListener("click", () => showSheet("about"));
  setupReviewSwitch();
  $("#p-polished").addEventListener("click", () => showSheet("polished"));
  for (const id of ["#polished-all", "#cat-polished"]) $(id).addEventListener("click", () => showSheet("polishedapps"));
  $("#polishedapps-about").addEventListener("click", () => showSheet("polished"));
  if (env.probablyDeltaChatPicker) {
    $("#p-setup-end").hidden = true;
  }
}

// ---------- share a link to the store or to an app ----------
// The buttons only show where the browser has a share sheet. Delta Chat's picker counts as one without,
// because a share sheet isn't reliable inside another app's web view.
// Apps are shared as a link and not as the file, so that it also helps friends whose messenger
// can't run them; the file is what Get is for. The link stands at the end of the text and not in `url`: iOS hands
// those over as two things, and Delta Chat there sends two messages. Messengers find it in the text for their
// preview (iMessage only at the start or end). The link goes to the app's own small page (scripts/app_pages.py),
// so that chats preview it with the app's name and icon; that page opens #app/<id> here.
const canShareLinks = shareApi["navigator.share"] && !env.probablyDeltaChatPicker;
async function shareLink(title, text, url) {
  try {
    await navigator.share({ title, text: `${text}\n${url}` });
  } catch (e) {
    note(`share ${url}: ${e.name}: ${e.message}`); // AbortError: closed without sharing
  }
}
const shareStore = () => shareLink(STORE_NAME, "Games, polls, shared lists and other small apps to use together in a chat:", pickerUrl);
function shareApp(app) {
  const id = app.edition || app.id; // the edition that is chosen on the page
  return shareLink(app.name, `${app.name}: ${subtitleOf(app)}`, `${pickerUrl}app/${encodeURIComponent(id)}/`);
}
function shareButton(app) {
  if (!canShareLinks) return null;
  const b = el("button", { class: "share-btn", "aria-label": `Share ${app.name}`, onclick: () => shareApp(app) });
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-share"/></svg>';
  return b;
}
for (const id of ["#share-store", "#p-share"]) $(id).addEventListener("click", shareStore);
$("#share-store").hidden = $("#p-share").closest("li").hidden = !canShareLinks;

// ---------- imprint ----------
// operator.json is written at deploy time from repository variables (scripts/write_operator.py),
// so no name or address is in the code and a fork shows no imprint until its owner sets their own.
let operator = {};
const downloadsUrl = () => (typeof operator.downloads_url === "string" && /^https:\/\//.test(operator.downloads_url) ? operator.downloads_url.replace(/\/+$/, "") : null);
async function loadOperator() {
  // most stores have these rows: keep their place until it's known
  const rows = ["#p-imprint", "#p-report"].map((id) => $(id).closest("li"));
  for (const row of rows) { row.hidden = false; row.style.visibility = "hidden"; }
  try { const r = await fetch(`${elsewhere}operator.json`, { cache: "no-cache" }); if (r.ok) operator = await r.json(); } catch {}
  for (const row of rows) { row.hidden = true; row.style.visibility = ""; }
  const url = typeof operator.imprint_url === "string" && /^https:\/\//.test(operator.imprint_url) ? operator.imprint_url : null;
  fillImprint();
  fillPolicyOperator(url);
  // the privacy policy says what this copy of the store really does
  for (const e of document.querySelectorAll("[data-downloads]")) e.hidden = (e.dataset.downloads === "counted") !== !!downloadsUrl();
  if (typeof operator.service_host === "string") $("#downloads-host").textContent = ` The server runs at ${operator.service_host}, which processes data on our behalf.`;
  setupReports();
  if (!url && !operator.name) return; // nothing set: no imprint link
  for (const a of document.querySelectorAll(".imprint-link")) {
    if (url) { a.href = url; a.rel = "noopener"; }
  }
  $("#p-imprint").closest("li").hidden = false;
  $("#footer-imprint").hidden = false;
}
function fillImprint() {
  const op = operator;
  const email = op.email && /^[^\s@<>]+@[^\s@<>]+$/.test(op.email) ? op.email : null;
  const phone = op.phone && /^[+\d][\d ()/.-]{3,}$/.test(op.phone) ? op.phone : null;
  $("#imprint-body").replaceChildren(...(op.name ? [
    el("p", {}, el("b", {}, op.name), op.address ? el("span", { class: "address" }, op.address) : null),
    email || phone ? el("p", {},
      email ? el("span", {}, "Email: ", el("a", { href: `mailto:${email}` }, email)) : null,
      phone ? el("span", {}, "Phone: ", el("a", { href: `tel:${phone.replace(/[^+\d]/g, "")}` }, phone)) : null) : null,
  ] : [el("p", { class: "muted" }, "This copy of the store hasn't set its imprint details.")]));
}
// The privacy policy only describes what this copy of the store really does: the parts about accounts and about
// submissions stay hidden until those are switched on in index.html (see docs/PRIVACY.md). The part about
// submissions shows for everyone once they are open, also while only testers see the way to submit: the submit
// page can be reached without ?beta=1 too.
function showPolicyParts() {
  const set = (name) => !!document.querySelector(`meta[name="${name}"]`)?.content.trim();
  const accounts = set("xdcstore-service"), submissions = set("xdcstore-submissions");
  const on = { accounts, submissions, "no-accounts": !accounts, any: accounts || submissions, none: !accounts && !submissions };
  for (const e of document.querySelectorAll("[data-policy]")) e.hidden = !on[e.dataset.policy];
}
showPolicyParts();
// the privacy policy's "Who is responsible": the same variables as the imprint
function fillPolicyOperator(imprintUrl) {
  const op = operator;
  if (op.repository && /^[\w.-]+\/[\w.-]+$/.test(op.repository))
    for (const a of document.querySelectorAll(".policy-history")) a.href = `https://github.com/${op.repository}/commits/main/site/index.html`;
  // who processes data for the operator; without these the policy only says what kind of company it is
  if (op.service_host) $("#policy-host").textContent = `${op.service_host}, which only processes data on our behalf`;
  if (op.ai_provider) $("#policy-ai").textContent = `The model is run by ${op.ai_provider}.`;
  const email = op.email && /^[^\s@<>]+@[^\s@<>]+$/.test(op.email) ? op.email : null;
  if (op.name) $("#operator").replaceChildren(
    el("b", {}, op.name),
    op.address ? el("span", { class: "address" }, op.address) : null,
    email ? el("a", { href: `mailto:${email}` }, email) : null);
  else if (imprintUrl) $("#operator").replaceChildren(
    el("span", {}, "The store's operator and their contact details are listed in the ", el("a", { href: imprintUrl, rel: "noopener" }, "imprint"), "."));
}

// ---------- problem reports and terms ----------
// The store has no server, so a report is an email that the form prepares: "Write the email" opens it
// in the email app, "Copy the text" is for places where that doesn't work (some in-app browsers).
const REPORT_TOPICS = {
  copyright: ["Copyright", "Say which work is yours, or link to it, and what in the app or its page uses it."],
  trademark: ["Name or trademark", "Say which name or trademark it is, who owns it and where it is used."],
  privacy: ["Privacy or personal data", "Say whose data it is and where it shows. You don't need to repeat the data itself."],
  harmful: ["Harmful or unsafe app", "Say what the app does or did, and on which device and messenger you saw it."],
  illegal: ["Other illegal content", "Say why you think it is illegal, and which law it breaks if you know."],
  objection: ["Object to a decision", "Say which decision you mean and what we got wrong."],
  other: ["Something else", "If an app has a bug, its developer can help better: see “Source code” on the app's page."],
};
const validEmail = (v) => (typeof v === "string" && /^[^\s@<>?&#%]+@[^\s@<>?&#%]+$/.test(v) ? v : null);
let reportEmail = null;
let reportApp = null; // the app the "Which app or page?" field was filled in for
$("#report-topic").replaceChildren(el("option", { value: "" }, "Please choose"),
  ...Object.entries(REPORT_TOPICS).map(([id, [label]]) => el("option", { value: id }, label)));
function reportText() {
  const topic = REPORT_TOPICS[$("#report-topic").value];
  const name = $("#report-name").value.trim();
  return [
    ...(topic ? [`About: ${topic[0]}`] : []),
    `App or page: ${$("#report-where").value.trim()}`,
    "", "What is wrong, and why:", $("#report-what").value.trim(), "",
    "I believe in good faith that this report is accurate and complete.",
    ...(name ? ["", name] : []),
  ].join("\n");
}
function updateReport() {
  const topic = $("#report-topic").value;
  $("#report-hint").textContent = (REPORT_TOPICS[topic] || [, "Describe it so that we can find it and understand the problem."])[1];
  $("#report-us").hidden = topic !== "copyright";
  const subject = `Report: ${topic ? REPORT_TOPICS[topic][0] : "problem"}`;
  // email uses CRLF line breaks, also in mailto links
  if (reportEmail) $("#report-send").href = `mailto:${reportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(reportText().replace(/\n/g, "\r\n"))}`;
}
function checkReport() {
  let first = null;
  for (const [id, text] of [["report-where", "Please say which app or page you mean."], ["report-what", "Please say what is wrong."]]) {
    const field = $(`#${id}`), missing = !field.value.trim();
    $(`#${id}-error`).textContent = missing ? text : "";
    field.setAttribute("aria-invalid", String(missing));
    if (missing) first ||= field;
  }
  first?.focus();
  return !first;
}
$("#report-form").addEventListener("input", (e) => {
  updateReport();
  if (e.target.getAttribute("aria-invalid") === "true" && e.target.value.trim()) {
    e.target.setAttribute("aria-invalid", "false");
    $(`#${e.target.id}-error`).textContent = "";
  }
});
$("#report-send").addEventListener("click", (e) => { updateReport(); if (!checkReport()) e.preventDefault(); });
$("#report-copy").addEventListener("click", (e) => {
  if (!checkReport()) return;
  // the text is also shown, because in-app browsers often block copying and people then select it by hand
  $("#report-text").textContent = reportText();
  $("#report-text").hidden = false;
  copy(reportText(), e.target, $("#report-text"));
});
// Opened from an app's page the report is about that app. What someone typed stays when they come back,
// except when they start a report about another app: the text about the first one doesn't belong there.
function fillReport(appId, topic) {
  if (appId && appId !== reportApp) {
    const app = findApp(appId);
    const edition = app && app.editions && app.editions.find((e) => e.id === app.edition);
    if (reportApp) $("#report-what").value = "";
    reportApp = appId;
    // an app that isn't listed (any more) keeps its id, for example to object to its removal
    $("#report-where").value = app ? `${app.name}${edition ? ` (${edition.label})` : ""}${app.version ? ` ${app.version}` : ""}, ${pickerUrl}#app/${encodeURIComponent(appId)}` : appId;
  }
  if (topic) $("#report-topic").value = topic;
  $("#report-text").hidden = true;
  updateReport();
}
const canReport = () => !!(reportEmail || operator.dmca_url);
function setupReports() {
  const url = typeof operator.dmca_url === "string" && /^https:\/\//.test(operator.dmca_url) ? operator.dmca_url : null;
  operator.dmca_url = url;
  // reports go to their own address, or else to the one for copyright notices or in the imprint
  reportEmail = validEmail(operator.report_email) || validEmail(operator.dmca_email) || validEmail(operator.email);
  if (url) $("#report-dmca-url a").href = url;
  $("#report-dmca-url").hidden = !url;
  $("#report-form").hidden = !reportEmail;
  $("#report-none").hidden = canReport();
  $("#report-intro").hidden = $("#report-next").hidden = !canReport();
  if (reportEmail) {
    $("#report-email").textContent = reportEmail;
    $("#report-email").href = `mailto:${reportEmail}`;
    const languages = typeof operator.languages === "string" && operator.languages;
    $("#terms-contact").replaceChildren("Users and authorities can reach us at ", el("a", { href: `mailto:${reportEmail}` }, reportEmail), ".",
      languages ? ` You can write in ${languages}.` : "", " A person reads your message.");
  }
  updateReport();
  $("#p-report").closest("li").hidden = !canReport();
  $("#footer-report").hidden = !canReport();
  for (const b of document.querySelectorAll("#detail .report-app")) b.hidden = !canReport();
}
document.addEventListener("click", (e) => {
  if (e.target.closest(".report-link")) showSheet("problem");
  if (e.target.closest(".terms-link")) showSheet("terms");
});
for (const id of ["#p-privacy", "#open-privacy"]) $(id).addEventListener("click", () => showSheet("privacy"));
for (const a of document.querySelectorAll(".imprint-link")) a.addEventListener("click", (e) => {
  if (a.getAttribute("href") === "#imprint") { e.preventDefault(); showSheet("imprint"); }
});

// ---------- init ----------
const pickerUrl = elsewhere || new URL("./", location.href).href;
$("#picker-url").textContent = pickerUrl;
$("#copy-url").addEventListener("click", (e) => copy(pickerUrl, e.target));
$("#copy-report").addEventListener("click", (e) => copy($("#report").textContent, e.target));
$("#search").addEventListener("input", renderSearch);

// ---------- search button that morphs into a search field ----------
function openSearch() {
  if (!$("#dock").classList.contains("searching")) {
    if (nav.tab !== "discover" || nav.sheet || nav.cat) go({ tab: "discover" });
    $("#dock").classList.add("searching");
    $("#search").tabIndex = 0;
    $("#search-close").tabIndex = 0;
  }
  $("#search").focus();
}
function closeSearch() {
  $("#dock").classList.remove("searching");
  $("#search").value = "";
  $("#search").tabIndex = -1;
  $("#search-close").tabIndex = -1;
  renderSearch();
  focusOn($("#search-open"));
}
$("#search-open").addEventListener("click", openSearch);
$("#search-close").addEventListener("click", closeSearch);
$("#search").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeSearch(); } });
// while searching, the collapsed tab button ends the search
$(".tabbar").addEventListener("click", (e) => {
  if ($("#dock").classList.contains("searching")) { e.stopPropagation(); closeSearch(); }
}, true);
// ---------- account: sign in with Delta Chat or a Fediverse account ----------
// The service (server/) does the signing in; this static page only keeps the store token it hands back
// and sends it as a header. Without a service configured, sign-in stays switched off.
const SERVICE = serviceMeta("xdcstore-service").replace(/\/+$/, "");
const TOKEN_KEY = "xs_token";
// What the profile showed last time, so that it looks the same right away after a reload, before the service has
// answered: { me, sync, mine (the line about ratings and reviews) }. Only for the sign-in that is here.
const SEEN_KEY = "xs_profile";
let seen = null;
try { seen = SERVICE && storeToken() ? JSON.parse(localStorage.getItem(SEEN_KEY)) : null; } catch {}
function remember(part) {
  if (!meToken || storeToken() !== meToken) return;
  seen = { ...seen, ...part };
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch {}
}
function rememberMe() {
  const { id, name, handle, instance, role, nickname, show_handle, queue } = me;
  remember({ me: { id, name, handle, instance, role, nickname, show_handle, queue } });
}
function forgetSeen() { seen = null; try { localStorage.removeItem(SEEN_KEY); } catch {} }
let me = seen?.me ?? null; // { name, handle, instance, role } once signed in; from last time until meToken is set
let meToken = null; // the token `me` was loaded with, null until the service has answered; another tab can sign in as somebody else
let loginError = null;
let signinFrom = "";
// the account's app lists: [{ id, name, note, apps }], null while they aren't known (see "your own app lists")
let lists = structuredClone(seen?.lists ?? null);
let listsKnown = null; // as the service last said
let listsVersion = null, listsAt = 0;
let listsOff = false; // a service from before this feature
let listsSending = 0; // changes on their way: only the answer to the last one is drawn
let pickApp = null; // the app the "Add to a list" popup is about
let leavingList = false; // on the way back from a list that is gone
function storeToken() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
const ENDED_KEY = "xs_signin_ended"; // the service ended the sign-in here, not the person: the profile says so
function signInEnded() { try { return !!localStorage.getItem(ENDED_KEY); } catch { return false; } }
function setStoreToken(t, ended = false) {
  try { ended ? localStorage.setItem(ENDED_KEY, "1") : localStorage.removeItem(ENDED_KEY); } catch {}
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {}
  forgetSeen();
  me = meToken = lists = listsKnown = listsVersion = null;
  if (!t) { renderAccount(); drawFavNote(); updateLive(); }
}
async function svc(path, { method = "GET", body, token } = {}) {
  const t = token || storeToken();
  const headers = {};
  if (t) headers.authorization = `Bearer ${t}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(SERVICE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401) { if (t && storeToken() === t) setStoreToken(null, true); const e = new Error("Please sign in again."); e.status = 401; throw e; }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}
// Coming back from a login: the token (or an error) is in the fragment, which no server ever sees.
// Put the address back to the screen the person was on. It only counts with the random value this tab made
// when the login started: anyone can send a link with their own token in it, which would sign people in to
// somebody else's account.
(function takeLoginFragment() {
  const m = location.hash.match(/^#xs_(token|error)=([^&]*)(?:&n=([a-z0-9]*))?$/i);
  if (!m) return;
  let back = "", nonce = "", quiet = false;
  try {
    quiet = !!sessionStorage.getItem("xs_quiet"); sessionStorage.removeItem("xs_quiet");
    back = sessionStorage.getItem("xs_back") || ""; sessionStorage.removeItem("xs_back");
    nonce = sessionStorage.getItem("xs_nonce") || ""; sessionStorage.removeItem("xs_nonce");
  } catch {}
  history.replaceState(null, "", location.pathname + location.search + back);
  if (!nonce || m[3] !== nonce) loginError = "That sign-in wasn't started here. Please sign in again.";
  else if (m[1] === "token") {
    // instead of a sign-in that is already here (#xs_continue below): its favourites may not go to the new account
    try { if (storeToken()) localStorage.setItem("xs_fav_previous", storeToken()); } catch {}
    setStoreToken(m[2]);
  }
  else if (!quiet) try { loginError = decodeURIComponent(m[2]); } catch { loginError = "Signing in didn't work."; }
})();
// Signed in on the service's own /login: it sends people without a staff role back here with #xs_continue, and
// this tab asks the service for a token of that session (GET /auth/session, with the service's cookie and this
// tab's random value), the same way as a sign-in started here.
if (location.hash === "#xs_continue") {
  history.replaceState(null, "", location.pathname + location.search + "#profile");
  // also with a token already here: it may have run out, and the service's session is the newer sign-in
  if (SERVICE) { signinFrom = "#profile"; startLogin("session"); }
}
// The same from "‹ Store" on the service's pages, for somebody who may be signed in here already, or nowhere
if (location.hash === "#xs_continue=quiet") {
  history.replaceState(null, "", location.pathname + location.search + "#profile");
  const ask = () => {
    signinFrom = "#profile";
    try { sessionStorage.setItem("xs_quiet", "1"); } catch {}
    startLogin("session");
  };
  if (SERVICE && !env.probablyDeltaChatPicker) storeToken() ? svc("/api/me").catch((e) => { if (e.status === 401) ask(); }) : ask();
}
// The service's own pages (your apps, the team pages) without signing in there again: the service gives this sign-in
// a one-time address, which works only in this browser (server/src/login/open.rs).
async function openService(path) {
  const { url } = await svc("/api/open", { method: "POST", body: { next: path } });
  if (!url.startsWith(`${SERVICE}/`)) throw new Error("not the service's address");
  return url;
}
// Somebody opened such a page some other way, and the service sent them here because of this sign-in
if (SERVICE && location.hash.startsWith("#xs_open=")) {
  let path = "/";
  try { path = decodeURIComponent(location.hash.slice(9)); } catch {}
  history.replaceState(null, "", location.pathname + location.search + "#profile");
  const signIn = `${SERVICE}/login?next=${encodeURIComponent(path)}`;
  (storeToken() ? openService(path) : Promise.resolve(signIn)).catch(() => signIn).then((url) => location.replace(url));
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("#p-dev-link, #p-staff-list a");
  // in Delta Chat these open in the browser, which has a sign-in of its own
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || env.iosWebView || env.androidWebView || !storeToken()) return;
  e.preventDefault();
  openService(a.href.slice(SERVICE.length)).catch(() => a.href).then((url) => { location.href = url; });
});
// What to do after signing in (rate, or open the review sheet), for this opening of the sign-in sheet only: it is
// kept for the way back from the service only when a sign-in really starts (startLogin), so leaving the sheet, with
// its back button or the browser's, forgets it.
let afterSignIn = null;
let signInFor = null; // what the person wanted to do: on Android that needs the browser, signed in or not
function openSignIn(why, after = null) {
  if (!SERVICE) return;
  afterSignIn = after;
  signinFrom = location.hash.startsWith("#signin") ? signinFrom : location.hash;
  signInFor = why;
  $("#signin-why").textContent = why || (env.androidWebView ? "To see the favourites and lists of your account here. No password and no email."
    : "To rate and review apps, sync your favourites and make lists. No password and no email.");
  $("#signin-error").hidden = !loginError;
  $("#signin-error").textContent = loginError || "";
  loginError = null;
  try { $("#si-instance").value = localStorage.getItem("xs_instance") || ""; } catch {}
  drawSignIn();
  showSheet("signin");
}
// Inside Delta Chat on an iPhone, every address but the store's opens in the browser, and the sign-in can't come back
// from there. So the store starts it itself, keeps its secret, and the person types the code they get in the browser or
// in the chat with the sign-in bot (server/src/login/handoff.rs). It is kept in local storage, because Delta Chat closes
// the store meanwhile: { secret, url, kind, at, back, after }. On Android it is the same, with a public key as the secret.
const OPEN_SIGNIN_KEY = "xs_signin";
function openSignInLeft() {
  try {
    const o = JSON.parse(localStorage.getItem(OPEN_SIGNIN_KEY));
    if (o && Date.now() - o.at < 25 * 60_000) return o; // longer than the service keeps it, which has the last word
    localStorage.removeItem(OPEN_SIGNIN_KEY);
  } catch {}
  return null;
}
function keepSignIn(o) { try { o ? localStorage.setItem(OPEN_SIGNIN_KEY, JSON.stringify(o)) : localStorage.removeItem(OPEN_SIGNIN_KEY); } catch {} }
function drawSignIn() {
  const android = env.androidWebView, here = !android || (canSignOnPhone() && !signInFor && !phoneSignIn());
  const open = env.probablyDeltaChatPicker && here ? openSignInLeft() : null;
  $("#si-passkey-card").hidden = env.probablyDeltaChatPicker; // the browser it opens in can't come back here
  $("#si-android").hidden = !android || !!open;
  $("#si-browser").classList.toggle("primary", !here);
  if (!canSignOnPhone()) $("#si-android-text").textContent = "Signing in doesn't work here. Open the store in your browser to sign in, rate and review. There you can also make your own store address, which shows your favourites and lists here.";
  $("#si-browser").href = elsewhere || location.origin + location.pathname;
  $("#si-start").hidden = !here || !!open;
  $("#si-code").hidden = !open;
  if (env.iosWebView) $("#si-dc-how").textContent = "Opens your browser, then a chat that sends you a code.";
  if (android) $("#si-dc-how").textContent = "Opens a chat that sends you a code.";
  if (!open) return;
  $("#si-code-open").href = open.url;
  const steps = open.kind === "deltachat"
    ? [...(android ? [] : ["In the browser, tap the button that opens Delta Chat."]), "Join the group to get a code in the chat.", "Open the apps again and type the code here."]
    : ["Sign in in the browser and tap “Show my code”.", "Come back here and type it."];
  $("#si-code-steps").replaceChildren(...steps.map((t) => el("li", {}, t)));
}
function signInError(text) {
  $("#signin-error").hidden = !text;
  $("#signin-error").textContent = text || "";
}
async function startCodeLogin(kind, instance) {
  const buttons = [$("#si-dc"), $("#si-fedi button")];
  const after = afterSignIn, back = signinFrom;
  signInError("");
  for (const b of buttons) b.disabled = true;
  try {
    if (instance) try { localStorage.setItem("xs_instance", instance); } catch {}
    const { secret, url } = await (env.androidWebView ? openOnPhone(kind, instance)
      : svc("/api/signin", { method: "POST", body: { kind, ...(instance && { instance }) } }));
    keepSignIn({ secret, url, kind, at: Date.now(), back, after });
    $("#si-digits").value = "";
    drawSignIn();
    say("Type the code here once you have it.");
    location.href = url; // opens the browser; the store stays where it is
  } catch (e) { signInError(e.status ? e.message : "That didn't work. Please check your connection and try again."); }
  for (const b of buttons) b.disabled = false;
}
// The code in what somebody typed or pasted: with spaces, or the bot's whole message
function codeIn(text) {
  const m = text.match(/(?:^|\D)(\d{3})[\s-]?(\d{3})(?!\d)/);
  return m ? m[1] + m[2] : text.replace(/\D/g, "");
}
$("#si-digits").addEventListener("paste", (e) => {
  const code = codeIn(e.clipboardData?.getData("text") || "");
  if (code.length !== 6) return;
  e.preventDefault();
  e.target.value = code;
});
$("#si-code").addEventListener("submit", async (e) => {
  e.preventDefault();
  const open = openSignInLeft(), code = codeIn($("#si-digits").value), send = $("#si-code-send");
  signInError("");
  if (!open) { drawSignIn(); return signInError("This sign-in has expired. Please start again."); }
  if (code.length !== 6) return signInError("The code has 6 digits.");
  send.disabled = true;
  try {
    if (env.androidWebView) {
      await finishOnPhone(open.secret, code);
      send.disabled = false;
      return;
    }
    const { token } = await svc("/api/signin/finish", { method: "POST", body: { secret: open.secret, code } });
    keepSignIn(null);
    try {
      if (storeToken()) localStorage.setItem("xs_fav_previous", storeToken()); // as in takeLoginFragment
      if (open.after?.rating) sessionStorage.setItem("xs_pending_rating", JSON.stringify(open.after.rating));
      if (open.after?.write) sessionStorage.setItem("xs_pending_write", open.after.write);
    } catch {}
    setStoreToken(token);
    // from here on like after coming back from a sign-in in the browser
    history.replaceState(null, "", location.pathname + location.search + (open.back || "#profile"));
    location.reload();
  } catch (e) {
    if (e.status === 410 || (e.status === 403 && e.data?.tries_left === 0)) { keepSignIn(null); drawSignIn(); }
    signInError(e.status ? e.message : "That didn't work. Please check your connection and try again.");
    if (!$("#si-code").hidden) $("#si-digits").select();
  }
  send.disabled = false;
});
$("#si-code-again").addEventListener("click", () => { keepSignIn(null); signInError(""); drawSignIn(); $("#si-dc").focus(); });
// opened again in the middle of it: straight to the code
if (env.probablyDeltaChatPicker && SERVICE && !storeToken() && !phoneSignIn() && openSignInLeft()) setTimeout(() => {
  const open = openSignInLeft();
  openSignIn(undefined, open?.after);
  signinFrom = open?.back || "";
}, 0);
function startLogin(kind, instance) {
  if (env.probablyDeltaChatPicker) return kind === "session" ? openSignIn() : startCodeLogin(kind, instance);
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    sessionStorage.setItem("xs_nonce", nonce);
    sessionStorage.setItem("xs_back", signinFrom);
    const after = openSheet === "signin" ? afterSignIn : null;
    if (after?.rating) sessionStorage.setItem("xs_pending_rating", JSON.stringify(after.rating));
    else sessionStorage.removeItem("xs_pending_rating");
    if (after?.write) sessionStorage.setItem("xs_pending_write", after.write);
    else sessionStorage.removeItem("xs_pending_write");
    if (instance) localStorage.setItem("xs_instance", instance);
  } catch {}
  const q = new URLSearchParams({ return_to: location.origin + location.pathname, nonce });
  if (instance) q.set("instance", instance);
  location.href = `${SERVICE}/auth/${kind}?${q}`;
}
$("#si-dc").addEventListener("click", () => startLogin("deltachat"));
$("#si-passkey").addEventListener("click", () => startLogin("passkey"));
$("#si-fedi").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#si-instance").value.trim();
  if (v) startLogin("fediverse", v);
});
async function signOut() {
  drafts.clear();
  await saveFavsBeforeSignOut();
  try { await svc("/api/logout", { method: "POST" }); } catch {}
  setStoreToken(null);
  forgetMy();
  takeFavsOffDevice();
}
// An error below what it is about, until the next try. Text fields are marked as wrong and point to it.
function showError(near, text) {
  const next = near.nextElementSibling;
  if (next?.classList.contains("inline-error")) next.remove();
  const field = near.matches("input, textarea"), id = `${near.id}-error`;
  if (field) {
    const others = (near.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== id);
    near.setAttribute("aria-describedby", [...(text ? [id] : []), ...others].join(" "));
    near.setAttribute("aria-invalid", String(!!text));
  }
  if (!text) return;
  near.after(el("p", { class: "si-error inline-error", ...(field ? { id } : {}) }, text));
  say(text);
}
// A symbol from the sprite in index.html, and as the coloured tile of a menu row
function useIcon(id) {
  const s = el("span", { class: "sym", "aria-hidden": "true" });
  s.innerHTML = `<svg viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
  return s;
}
function tileIcon(colour, id) { const s = useIcon(id); s.className = `mi ${colour}`; return s; }
const chevron = () => el("span", { class: "chev", "aria-hidden": "true" }, "›");
// Who is signed in. The icon is the service they signed in with: the store shows no avatars.
function drawIdentity(iconBox, text) {
  const fedi = !!me.handle;
  iconBox.className = fedi ? "mi violet" : "mi blue";
  iconBox.replaceChildren(useIcon(fedi ? "i-fediverse" : "i-chatmail").firstChild);
  text.replaceChildren(el("b", {}, me.name || "Your Delta Chat account"), el("span", { class: "muted" }, me.handle || "Signed in with Delta Chat"));
}
function renderAccount() {
  const on = !!SERVICE;
  $("#p-signin-dc").disabled = !on;
  $("#p-signin-fedi").disabled = !on;
  for (const s of ["#p-signin-soon", "#p-soon-ratings", "#p-soon-reviews", "#p-soon-lists"]) $(s).hidden = on;
  for (const s of ["#signin-card", "#account", "#name", "#address", "#lists"]) $(s).classList.toggle("signed-in", !!me);
  const phone = !me && my?.phone ? my.me : null;
  $("#p-signin").hidden = !!me || !!phone;
  $("#p-phone").hidden = !phone;
  if (phone) $("#p-phone-who").textContent = phone.handle || phone.name || "your Delta Chat account";
  if (env.androidWebView) {
    $("#p-signin-title").textContent = "Sign in to see your favourites";
    $("#p-signin-text").textContent = "The ones in your account, and your lists. No password, no email.";
    $("#p-phone-browser").href = elsewhere || location.origin + location.pathname;
  }
  $("#p-account").hidden = !me;
  $("#p-ended").hidden = !!me || !signInEnded();
  const submissions = on && SUBMIT_SHOWN;
  $("#p-dev").hidden = !on || !BETA.shown; // the developer pages are in the beta, like submitting
  if (on) $("#p-dev-link").href = `${SERVICE}/developer`;
  if (on) $("#p-passkeys").href = `${SERVICE}/passkey`;
  if (submissions) $("#p-dev-text").textContent = "Submit new ones, claim apps you made, and see their downloads and reviews.";
  $("#p-soon-submit").hidden = submissions;
  $("#p-soon").hidden = submissions; // nothing is left in it
  drawLists();
  const staff = me?.role === "reviewer" || me?.role === "moderator";
  $("#p-staff").hidden = !staff;
  if (!me) return;
  drawIdentity($("#p-account-icon"), $("#signin-card .signin-text"));
  drawIdentity($("#a-icon"), $("#a-text"));
  drawNickname();
  const toggle = $("#p-show-handle");
  toggle.hidden = !me.handle; // Delta Chat has no profile to link
  if (me.handle) {
    const box = toggle.querySelector("input");
    box.checked = !!me.show_handle;
    box.onchange = async () => {
      showError(toggle, "");
      try { await svc("/api/me", { method: "PUT", body: { show_handle: box.checked } }); me.show_handle = box.checked; rememberMe(); drawNickHint(); drawNameSum(); }
      catch (e) { box.checked = !box.checked; showError(toggle, `Not saved: ${e.message}`); note(`setting: ${e.message}`); }
    };
  }
  if (staff) {
    const row = (path, tile, title, text, n) => el("li", {}, el("a", { href: `${SERVICE}${path}` }, tile,
      el("span", {}, el("b", {}, title), el("span", { class: "muted" }, text)), n ? el("span", { class: "count", "aria-hidden": "true" }, n) : null, chevron()));
    const { waiting = 0, reported = 0, claims = 0, links = 0, submissions = 0 } = me.queue || {};
    const todo = [waiting && `${waiting} waiting`, reported && `${reported} reported`].filter(Boolean).join(" · ");
    $("#p-staff-list").replaceChildren(...[
      me.role === "reviewer" ? row("/review", tileIcon("blue", "i-check"), "Review submissions", submissions ? `${submissions} waiting for a first look` : "New apps and updates waiting for a reviewer", submissions) : null,
      claims + links ? row("/claims", tileIcon("violet", "i-shield"), "Claims and links", [claims && `${claims} waiting: developers who say an app is theirs`, links && `${plural(links, "developer")} with new links for their page`].filter(Boolean).join(" · "), claims + links) : null,
      row("/moderate", tileIcon("red", "i-flag"), "Moderate reviews", todo || (me.queue ? "Nothing waiting right now" : "Written reviews waiting to be checked"), waiting + reported)].filter(Boolean));
  }
}
// ---------- the name on your reviews ----------
// What visitors see of you, said in one place so the wording is easy to change. Every sentence must stay true
// with the profile link on or off, and for an empty name.
const NAME_TEXT = {
  anonymous: "Visitors see “Anonymous”. They can't see your account.",
  hidden: "Visitors see this name. They can't see your account.",
  linked: "Visitors see this name and can open your Fediverse profile from it.",
  moderators: "The store's moderators can always see your account.",
  later: "Published reviews keep their old name until you edit them and a moderator approves the edit.",
  past: "Switching to Anonymous doesn't hide what was already public under your name.",
  write: (name, linked) => name ? `Published as “${name}”${linked ? " with a link to your Fediverse profile" : ""}` : "Published as Anonymous",
};
// the name reviews get: the chosen one, else the account's own; "" means Anonymous
const isAnonymous = (name) => name === "" || name.toLowerCase() === "anonymous"; // like db.rs
const reviewName = () => { const n = (me.nickname == null ? me.name : me.nickname).trim(); return isAnonymous(n) ? "" : n; };
const profileLinked = (name) => !!me.handle && !!me.show_handle && !isAnonymous(name);
function drawNickHint() {
  const name = $("#p-nick").value.trim(), anon = isAnonymous(name), linked = profileLinked(name);
  $("#p-nick-preview").textContent = anon ? "Anonymous" : name;
  $("#p-nick-preview").classList.toggle("linked", linked);
  $("#p-nick-handle").textContent = linked ? me.handle : "";
  $("#p-nick-hint").replaceChildren(...[
    ["i-eye", anon ? NAME_TEXT.anonymous : linked ? NAME_TEXT.linked : NAME_TEXT.hidden],
    ["i-shield", NAME_TEXT.moderators],
    ["i-clock", anon ? `${NAME_TEXT.later} ${NAME_TEXT.past}` : NAME_TEXT.later],
  ].map(([id, text]) => el("li", {}, useIcon(id), el("span", {}, text))));
}
// A published review that the store still shows under another name than reviews get now: say so, and how that
// changes. The link to the Fediverse profile follows the setting at once, except that Anonymous never has one.
function nameNote(r) {
  if (!me || r.public_name == null) return null;
  const plain = (n) => isAnonymous(n) ? "" : n, said = (n) => n ? `“${n}”` : "Anonymous";
  const shown = plain(r.public_name), now = reviewName();
  if (shown === now) return null;
  return r.status === "pending" && plain(r.written_as) === now
    ? `The store shows it as ${said(shown)} until a moderator approves your edit.`
    : `Published as ${said(shown)}. To show it as ${said(now)}, edit it. A moderator approves the edit first.`;
}
function drawNameSum() {
  const name = reviewName();
  $("#p-name-sum").textContent = (name || "Anonymous") + (profileLinked(name) ? ", links to your profile" : "");
}
function drawNickname() {
  $("#p-nick").value = reviewName();
  showError($("#p-nick"), "");
  drawNickHint();
  drawNameSum();
}
$("#p-nick").addEventListener("input", drawNickHint);
$("#p-nickname").addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = $("#p-nick").value.trim();
  showError($("#p-nick"), "");
  try {
    const res = await svc("/api/me", { method: "PUT", body: { nickname: value } });
    me.nickname = res.nickname ?? value;
    rememberMe();
    drawNickname();
    renderMyRatings(); // published reviews may now show another name than the chosen one
    refreshRatings();
    if (writing && me) drawWriteName(); // opened from the review being written
    if (nav.sheet === "name") back();
    say("Name saved.");
  } catch (e) { showError($("#p-nick"), `Not saved: ${e.message}`); note(`nickname: ${e.message}`); }
});
function openName() { drawNickname(); showSheet("name"); } // starts from what is saved
$("#p-name-row").addEventListener("click", openName);
$("#p-account-row").addEventListener("click", () => { showDeleteConfirm(false, false); showSheet("account"); });
for (const b of document.querySelectorAll("[data-signin]")) b.addEventListener("click", () => openSignIn());
// Leaves the account page, which has nothing to show anymore, for the profile's sign-in button
function leaveAccount() {
  const focus = () => $("#p-signin-dc").focus({ preventScroll: true });
  if (nav.sheet !== "account") return focus();
  if (nav.d > 0) { addEventListener("popstate", () => setTimeout(focus), { once: true }); return back(); }
  go({ tab: "profile" }, { replace: true });
  focus();
}
$("#p-signin-dc").addEventListener("click", () => openSignIn());
$("#p-signin-fedi").addEventListener("click", () => { openSignIn(); setTimeout(() => $("#si-instance").focus(), 50); });
// Deleting the account: one more tap to confirm, then everything it made is gone.
function showDeleteConfirm(open, focus = true) {
  $("#p-delete-confirm").hidden = !open;
  $("#p-delete").setAttribute("aria-expanded", String(open));
  showError($("#p-delete-confirm"), "");
  if (focus) (open ? $("#p-delete-no") : $("#p-delete")).focus({ preventScroll: true });
  if (open) $("#p-delete-confirm").scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
}
$("#p-delete").addEventListener("click", () => showDeleteConfirm($("#p-delete-confirm").hidden));
$("#p-delete-no").addEventListener("click", () => showDeleteConfirm(false));
$("#p-delete-yes").addEventListener("click", async () => {
  try {
    await svc("/api/me", { method: "DELETE" });
  } catch (e) {
    if (!e.data?.passkey) return showError($("#p-delete-confirm"), `Not deleted: ${e.message}`);
    // somebody from the team: only with their passkey, on the service's page for it
    showError($("#p-delete-confirm"), "Your account has a passkey, so you delete it on the page for your passkeys. ");
    return $("#p-delete-confirm").nextElementSibling.append(el("a", { href: `${SERVICE}/passkey` }, "Open it"));
  }
  myRatings = {}; myReviews = {}; myHelpful = new Set();
  drafts.clear();
  forgetFavSync(); // the service deleted its copy; the one on this device stays
  setStoreToken(null);
  forgetMy();
  showDeleteConfirm(false, false);
  refreshRatings();
  leaveAccount();
  say("Your account is deleted.");
});
$("#p-signout").addEventListener("click", async () => {
  await signOut();
  leaveAccount();
  say("Signed out.");
});
let meLoading = Promise.resolve();
async function loadMe() {
  renderAccount();
  if (!SERVICE || !storeToken()) return;
  try {
    const token = storeToken(), who = await svc("/api/me");
    if (storeToken() !== token) return; // another tab signed out or in meanwhile, see the storage listener
    me = who;
    meToken = token;
    rememberMe();
    renderAccount();
    await appsLoaded;
    accountChanged();
  } catch (e) { favError = true; drawFavNote(); note(`account: ${e.message}`); }
}
// another tab signed in or out: this one follows, or it would go on as the old account
window.addEventListener("storage", (e) => {
  if (e.key !== TOKEN_KEY || (meToken && e.newValue === meToken)) return;
  forgetSeen();
  me = meToken = favSync = lists = listsKnown = listsVersion = null;
  favError = false;
  if (!e.newValue) forgetMy();
  drawFavNote();
  updateLive();
  meLoading = loadMe();
  if (!e.newValue && nav.sheet === "account") leaveAccount();
});
// other parts (ratings, reviews) hook in here
const accountHooks = [];
function accountChanged() { for (const f of accountHooks) f(); }
// a sign-in that failed comes back to the sheet, with what it was for: the next try keeps it, leaving forgets it
if (loginError) setTimeout(() => {
  let after = null;
  try {
    const rating = JSON.parse(sessionStorage.getItem("xs_pending_rating") || "null");
    const write = sessionStorage.getItem("xs_pending_write");
    if (rating || write) after = { ...(rating && { rating }), ...(write && { write }) };
    sessionStorage.removeItem("xs_pending_rating");
    sessionStorage.removeItem("xs_pending_write");
  } catch {}
  openSignIn(undefined, after);
}, 0);

// ---------- live: changes from the person's other devices ----------
// While the store is on the screen and somebody is signed in, one connection to the service stays open. It says
// which of the account's lists changed, by version number ({"favourites": 12}), and the store gets that list the
// normal way. The list as it is now comes first, so nothing is missed between two connections. Without the
// connection (an older service, too many people, a proxy that blocks it) the lists are looked at now and then.
const liveLists = {}; // name: { wanted(), changed(version, first), check() }
let live = null; // { token, end } while connected or connecting
let liveTimer = null, liveTries = 0;
function updateLive() {
  const want = SERVICE && meToken && storeToken() === meToken && !document.hidden && Object.values(liveLists).some((l) => l.wanted());
  if (live && (!want || live.token !== meToken)) { const { end } = live; live = null; end.abort(); }
  if (!want) { clearTimeout(liveTimer); liveTimer = null; }
  else if (!live && !liveTimer) connectLive(meToken);
}
async function connectLive(token) {
  const mine = live = { token, end: new AbortController() };
  let first = true, quiet, since = Infinity;
  // the service sends something every 25 seconds; a connection that broke without a word is noticed by its silence
  const heard = () => { clearTimeout(quiet); quiet = setTimeout(() => mine.end.abort(), 60_000); };
  heard();
  try {
    // not EventSource: it can't send the token, which has no business in an address
    const res = await fetch(`${SERVICE}/api/live`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: mine.end.signal });
    if (res.status === 401 && live === mine && storeToken() === token) setStoreToken(null, true);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    since = Date.now();
    const reader = res.body.getReader(), text = new TextDecoder();
    for (let rest = ""; ;) {
      const { value, done } = await reader.read();
      if (done || live !== mine) break;
      heard();
      const lines = (rest + text.decode(value, { stream: true })).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        for (const [name, version] of Object.entries(JSON.parse(line.slice(5)))) liveLists[name]?.changed(version, first);
        first = false;
      }
    }
  } catch (e) {
    if (live === mine && !liveTries) note(`live: ${e.message}`);
  }
  clearTimeout(quiet);
  if (live !== mine) return; // ended on purpose
  live = null;
  if (Date.now() - since > 30_000) liveTries = 0;
  // at a random time, or everybody would come back at once after a restart of the service
  liveTimer = setTimeout(() => { liveTimer = null; updateLive(); }, 2000 * 2 ** Math.min(liveTries++, 6) * (0.5 + Math.random() / 2));
  for (const l of Object.values(liveLists)) if (l.wanted()) l.check();
}

// ---------- favourites in the account: the same list on every device ----------
// On the first sync after signing in, the favourites of the device are added to the ones in the account. From
// then on the account's list counts, and the device only sends what was changed on it, so a favourite removed on
// one device doesn't come back from another. Changes that couldn't be sent are kept and sent later.
const FAV_ACCOUNT_KEY = "xs_fav_account"; // number of the account whose list this device has a copy of
const FAV_PENDING_KEY = "xs_fav_pending"; // changes not sent yet: { "md-docs": true (added) or false (removed) }
let favSync = null; // true/false: the account's setting, null: not known (yet)
const favSyncSeen = () => favSync ?? seen?.sync ?? null; // for what the page says: until it's known, what it was last time
let favError = false; // the last try didn't work
let favSyncedAt = 0;
let favVersion = null; // of the account's list, as this page knows it
let favWork = Promise.resolve(); // one request after the other
function favAccount() { try { return localStorage.getItem(FAV_ACCOUNT_KEY); } catch { return null; } }
function favPending() { try { return JSON.parse(localStorage.getItem(FAV_PENDING_KEY)) || {}; } catch { return {}; } }
function saveFavSync(account, pending = {}) {
  try {
    account ? localStorage.setItem(FAV_ACCOUNT_KEY, account) : localStorage.removeItem(FAV_ACCOUNT_KEY);
    Object.keys(pending).length ? localStorage.setItem(FAV_PENDING_KEY, JSON.stringify(pending)) : localStorage.removeItem(FAV_PENDING_KEY);
  } catch {}
}
// The token of a sign-in that a new one replaced, until the next sync (see takeLoginFragment)
const FAV_PREVIOUS_KEY = "xs_fav_previous";
function forgetPrevious() { try { localStorage.removeItem(FAV_PREVIOUS_KEY); } catch {} }
// From now on the list is only this device's own
function forgetFavSync() { saveFavSync(null); forgetPrevious(); favSync = favVersion = null; favError = false; remember({ sync: null }); updateLive(); }
function favChanged(id, on) {
  // also after a sign-in ran out: the next one sends it
  if (!SERVICE || favSync === false || !(storeToken() || favAccount())) return;
  saveFavSync(favAccount(), { ...favPending(), [id]: on });
  queueFavSync(true);
}
function queueFavSync(changesOnly) {
  favWork = favWork.then(() => syncFavs(changesOnly)).catch((e) => note(`favourites: ${e.message}`)).finally(updateLive);
  return favWork;
}
async function syncFavs(changesOnly) {
  if (!me || storeToken() !== meToken) return;
  const account = String(me.id), token = meToken;
  if (favAccount() && favAccount() !== account && !(await leavePreviousAccount(token))) return;
  forgetPrevious();
  const known = favAccount() === account, sent = favPending();
  const add = known ? Object.keys(sent).filter((id) => sent[id]) : getFavs();
  const remove = Object.keys(sent).filter((id) => !sent[id]);
  const changes = add.length || remove.length;
  if (changesOnly && known && !changes) return;
  let res;
  try {
    res = await svc("/api/favourites", changes ? { method: "POST", body: { add, remove } } : {});
  } catch (e) {
    note(`favourites: ${e.message}`);
    if (e.status === 404) forgetFavSync(); // a service from before this feature
    else favError = true;
    return drawFavNote();
  }
  if (!me || storeToken() !== token) return; // signed out meanwhile: nothing may come back onto the device
  favSyncedAt = Date.now();
  takeFavAnswer(res, account, sent);
}
// The list on the device belongs to another account, and it may be somebody else's. What that account has goes off
// the device, like after signing out. If its sign-in ended (it ran out, or they signed out on the service's pages),
// only changes that were never sent are left, and they go to the new account: nowhere else are they saved. The whole
// list stays only if the account answers that it doesn't sync. False: can't tell right now, try again later.
async function leavePreviousAccount(token) {
  let previous = null;
  try { previous = localStorage.getItem(FAV_PREVIOUS_KEY); } catch {}
  let left = null; // favourites that stay, null: the unsent ones
  if (previous) {
    const sent = favPending(), ids = Object.keys(sent);
    const body = { add: ids.filter((id) => sent[id]), remove: ids.filter((id) => !sent[id]) };
    try {
      const res = await svc("/api/favourites", { token: previous, ...(ids.length ? { method: "POST", body } : {}) });
      left = res.sync ? [] : getFavs();
    } catch (e) {
      if (e.status === 404) left = getFavs(); // a service from before this feature
      else if (e.status !== 401) {
        note(`favourites: ${e.message}`);
        favError = true;
        drawFavNote();
        return false;
      }
    }
    if (!me || storeToken() !== token) return false;
  }
  const unsent = favPending();
  saveFavSync(null);
  setFavs(left || Object.keys(unsent).filter((id) => unsent[id]));
  drawHearts();
  return true;
}
// What the service knows now, plus what was tapped while the request was on its way
function takeFavAnswer(res, account, sent) {
  favError = false;
  favSync = res.sync;
  favVersion = res.version;
  if (res.sync) {
    const now = favPending();
    const later = Object.fromEntries(Object.entries(now).filter(([id, on]) => sent[id] !== on));
    saveFavSync(account, later);
    setFavs([...new Set([...res.apps, ...Object.keys(later).filter((id) => later[id])])].filter((id) => later[id] !== false));
    drawHearts();
  } else saveFavSync(null);
  drawFavNote();
}
// Signing out: send what is left (but don't wait for it forever), then take the account's favourites off the device.
// A full sync, not only the changes: if another device turned syncing off, this one's list has to stay.
async function saveFavsBeforeSignOut() {
  await Promise.race([meLoading.then(() => queueFavSync()), new Promise((r) => setTimeout(r, 3000))]);
}
function takeFavsOffDevice() {
  const synced = !!favAccount(); // not synced (turned off, or it never worked): this is the only copy
  forgetFavSync();
  if (synced) setFavs([]);
  drawHearts();
  drawFavNote();
}
// Where the favourites are: a few words next to the heading, the switch and the details in "Your account". Every
// sentence must stay true; the privacy policy says the same.
function drawFavNote() {
  if (favSync !== null) remember({ sync: favSync });
  const where = $("#fav-where"), row = $("#fav-sync");
  let text = "Only on this device", action = null;
  if (SERVICE && !storeToken()) {
    // not inside Delta Chat on Android: favourites made there can't be sent (docs/delta-chat-xdc-handling.md)
    if (!env.androidWebView) action = favAccount() ? "Sign in again" : "Sign in";
    if (my?.apps.length) { text = "From your account"; action = null; }
  } else if (favError) text = "Not synced right now";
  else if (me && favSyncSeen()) text = "Synced";
  const settings = !!me && favSyncSeen() !== null;
  const key = [text, action, settings].join();
  if (where.dataset.shows !== key) { // not drawn anew for nothing: a button in it may have the focus
    where.dataset.shows = key;
    keepFocus(where, () => where.replaceChildren(...(action ? [`${text} · `, el("button", { type: "button", class: "linklike", onclick: () => openSignIn("To keep your favourites and sync them. Until then, they are only saved on this device.") }, action)]
      : settings ? [el("button", { type: "button", class: "linklike state", "aria-label": `${text}. Change this in your account`, onclick: () => showSheet("account") }, text, el("span", { "aria-hidden": "true" }, " ›"))]
        : [text])));
  }
  row.hidden = !settings;
  row.querySelector("input").checked = favSyncSeen() === true;
  row.querySelector(".muted").textContent = !favSyncSeen() ? "Your favourites are only saved on this device. Turn this on to save them with your account and have them on your other devices too."
    : `${favError ? "Not synced right now. Your changes are saved on this device and sent as soon as that works again." : "Saved with your account. Only you can see them in the store."} Turning this off deletes them from our server. They stay on this device.`;
  $("#p-address").parentElement.hidden = !settings;
  // what signing out does to them
  $("#p-signout-sum").textContent = `Your ratings, reviews and lists stay. ${favAccount() ? "Synced favourites go off this device." : "Your favourites stay on this device."}`;
}
$("#fav-sync input").addEventListener("change", (e) => {
  const on = e.target.checked, row = $("#fav-sync");
  showError(row, "");
  favWork = favWork.then(async () => {
    const account = favAccount();
    // While it isn't known whether the service deleted its copy, this list may be the only one. Without the account
    // number, signing out leaves it alone; the next sync that gets an answer settles it.
    saveFavSync(null, favPending());
    let res;
    try { res = await svc("/api/favourites", { method: "PUT", body: { sync: on } }); } catch (err) {
      if (err.status && err.status !== 401) saveFavSync(account, favPending()); // a clear no: nothing changed
      throw err;
    }
    saveFavSync(null); // off: only this device's own list; on: the next sync adds it to the account
    favSync = res.sync;
    favVersion = res.version;
    favError = false;
    if (on) await syncFavs();
    drawFavNote();
    if (on && (favError || !favSync)) return; // the note says so
    say(on ? "Your favourites are synced." : "Syncing is off. Your favourites are deleted from our server and stay on this device.");
  }).catch((err) => { drawFavNote(); if (me) showError(row, `Not changed: ${err.message}`); }).finally(updateLive);
});
accountHooks.push(() => queueFavSync());

// ---------- your own app lists (server/src/lists.rs) ----------
// They need an account. Each change shows at once and is sent as what was done (add, remove, a new order), so two
// devices don't undo each other. If the service says no, the lists are again what it last said.
let listWork = Promise.resolve(); // one request after the other
function appCount(n) { return `${n} ${n === 1 ? "app" : "apps"}`; }
function canList() { return !!SERVICE && !listsOff && !(env.androidWebView && !storeToken()); } // they can't be changed there
/** A list by what the address says: "3" is one of the account, "my-3" came with a personal store address. */
function listOf(key) {
  const mine = String(key).match(/^my-(.*)$/)?.[1];
  return (mine ? myLists() : lists || []).find((l) => String(l.id) === (mine ?? String(key)));
}
function appOf(id) { return allApps.find((a) => a.id === id || a.editions?.some((e) => e.id === id)); }

let linksAt = seen?.links; // what links of lists begin with
function takeLists(res) {
  listsKnown = res.lists;
  linksAt = res.links;
  listsVersion = res.version;
  listsAt = Date.now();
  if (listsSending) return;
  lists = structuredClone(listsKnown);
  remember({ lists: listsKnown, links: linksAt });
  drawLists();
}
function queueLists(work) {
  listWork = listWork.then(work).catch((e) => note(`lists: ${e.message}`)).finally(updateLive);
  return listWork;
}
async function loadLists() {
  if (!me || storeToken() !== meToken || listsOff) return;
  const token = meToken;
  try {
    const res = await svc("/api/lists");
    if (storeToken() === token) { listError(""); takeLists(res); }
  } catch (e) {
    note(`lists: ${e.message}`);
    if (e.status === 404) { listsOff = true; drawLists(); }
    else if (!lists) listError("Your lists can't be loaded right now.");
  }
}
function listError(text) {
  for (const p of document.querySelectorAll(".list-error")) { p.textContent = text; p.hidden = !text; }
  if (text) say(text);
}
/** Send a change; `now` makes it in `lists` right away. Resolves to the service's answer, or null if it didn't work. */
function sendList(path, options, now) {
  listError("");
  if (now) { now(); drawLists(); }
  listsSending++;
  // of who made the change: when its turn comes, somebody else may be signed in. Right after a reload there's no meToken yet
  const token = meToken ?? storeToken();
  return queueLists(async () => {
    let res = null;
    if (!token || storeToken() !== token) { listsSending--; return null; }
    try { res = await svc(path, { ...options, token }); } catch (e) {
      listsSending--;
      if (storeToken() !== token) return null; // signed out meanwhile
      if (e.status === 404) await loadLists(); // deleted on another device
      else if (!listsSending) { lists = structuredClone(listsKnown ?? seen?.lists ?? null); drawLists(); }
      listError(`Not saved: ${e.status ? e.message : "please check your connection and try again."}`);
      return null;
    }
    listsSending--;
    if (storeToken() !== token) return null;
    takeLists(res);
    return res;
  });
}
function changeList(id, change) {
  const l = listOf(id);
  return sendList(`/api/lists/${l.id}`, { method: "PUT", body: change }, () => {
    for (const k of ["name", "note"]) if (k in change) l[k] = change[k];
    // like ListEdit::apply in db.rs
    l.apps = [...new Set([...l.apps, ...(change.add || [])])].filter((a) => !change.remove?.includes(a));
    if (change.order) l.apps = [...change.order.filter((a) => l.apps.includes(a)), ...l.apps.filter((a) => !change.order.includes(a))];
  });
}
// Apps saved before they got editions are in a list under an edition's id, so taking one out removes every id it has
const idsIn = (l, app) => l.apps.filter((id) => appOf(id) === app);
function toggleInList(l, app) {
  const there = idsIn(l, app);
  return changeList(l.id, there.length ? { remove: there } : { add: [app.id] });
}

// ----- drawing -----
function listRow(l, key) {
  const apps = appsOf(l.apps);
  return el("li", {}, el("button", { onclick: () => go({ tab: "profile", sheet: "list", list: key }) },
    apps.length ? el("span", { class: "list-icons", "aria-hidden": "true" }, ...apps.slice(0, 3).map((a) => icon(a, 34))) : tileIcon("grey", "i-list"),
    el("span", {}, el("b", {}, l.name), el("span", { class: "muted" }, appCount(apps.length) + (l.link && !l.blocked ? " · Shared by link" : ""))), chevron()));
}
function drawMyLists() {
  const shown = myLists();
  $("#p-mylists").hidden = !shown.length;
  $("#p-mylists-list").replaceChildren(...shown.map((l) => listRow(l, `my-${l.id}`)));
}
// Everything that shows the account's lists
function drawLists() {
  $("#p-lists").hidden = !canList();
  $("#p-lists-sum").textContent = lists?.length ? lists.map((l) => l.name).join(", ") : "Put apps together in your own order";
  for (const b of document.querySelectorAll(".list-btn")) b.hidden = !canList();
  keepFocus($("#lists-all"), () => $("#lists-all").replaceChildren(...(lists || []).map((l) => listRow(l, String(l.id)))));
  $("#lists-all").hidden = !lists?.length;
  $("#lists-new").hidden = lists === null;
  drawListPick();
  introduceLists();
  if (!(nav.sheet in LIST_SHEETS)) return;
  // deleted on another device, or signed out
  if (!fillList(nav)) {
    if (!leavingList && nav.d > 0) history.back(); // see popstate
    else if (!leavingList) go({ tab: nav.tab, sheet: "lists" }, { replace: true });
    leavingList = nav.d > 0;
    return;
  }
  document.title = `${headingOf(nav).textContent} · ${STORE_NAME}`;
}
/** Draw the page of a list (`s` is a screen, see "navigation"). False: there is no such list. */
function fillList(s) {
  const l = listOf(s.list), own = !String(s.list).startsWith("my-");
  if (!l || (!own && s.sheet !== "list")) return own && lists === null && !!storeToken() && !listsOff && drawNoList();
  if (s.sheet === "list") {
    $("#list-title").textContent = l.name;
    $("#list-note").textContent = l.note || "";
    $("#list-note").hidden = !l.note;
    $("#list-edit").hidden = $("#list-actions").hidden = !own;
    const apps = appsOf(l.apps), gone = own && allApps.length ? l.apps.filter((id) => !appOf(id)) : [];
    keepFocus($("#list-apps"), () => $("#list-apps").replaceChildren(...apps.map((a) => tile(a)),
      ...(gone.length ? [el("li", { class: "list-gone muted" }, `${gone.length === 1 ? "One app isn't" : `${gone.length} apps aren't`} in the store anymore.`)] : []),
      ...(!l.apps.length ? [el("li", { class: "empty-card" }, useIcon("i-list"), el("span", {}, el("b", {}, "No apps yet"),
        own ? el("span", { class: "muted" }, "Add them here, or with the list button on an app's page.") : null))] : [])));
  }
  if (s.sheet === "listedit") drawListEdit(l, nav.sheet !== "listedit" || nav.list !== s.list);
  if (s.sheet === "listshare") drawShare(l, nav.sheet !== "listshare" || nav.list !== s.list);
  if (s.sheet === "listadd") {
    if (nav.sheet !== "listadd") $("#la-search").value = "";
    drawListAdd(l);
  }
  return true;
}
// reloaded on a list's page, and the lists aren't here yet
function drawNoList() {
  $("#list-title").textContent = "Your list";
  $("#list-note").hidden = $("#list-edit").hidden = $("#list-actions").hidden = true;
  $("#list-apps").replaceChildren();
  return true;
}
const ROUND = { up: "m6 15 6-6 6 6", down: "m6 9 6 6 6-6", remove: "m7 7 10 10M17 7 7 17", add: "M12 5v14M5 12h14", added: "m5 12.5 4.5 4.5L19 7.5" };
function roundButton(kind, label, onclick, props = {}) {
  const b = el("button", { type: "button", class: `round-btn ${kind}`, "aria-label": label, onclick, ...props });
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ROUND[kind]}"/></svg>`;
  return b;
}
function drawListEdit(l, opening) {
  if (opening) { $("#le-confirm").hidden = true; showError($("#le-name"), ""); }
  // what is being typed stays
  for (const [field, text] of [[$("#le-name"), l.name], [$("#le-note"), l.note]]) if (opening || (document.activeElement !== field && !listTextsLeft)) field.value = text;
  if (opening) listTextsLeft = false;
  const move = (i, by) => {
    const order = [...l.apps], to = i + by;
    if (to < 0 || to >= order.length) return;
    [order[i], order[to]] = [order[to], order[i]];
    changeList(l.id, { order });
    say(`Now number ${to + 1} of ${order.length}.`);
  };
  keepFocus($("#le-apps"), () => $("#le-apps").replaceChildren(...l.apps.map((id, i) => {
    const app = appOf(id), name = app?.name || id;
    return el("li", app || !allApps.length ? {} : { class: "gone" }, app ? icon(app, 46) : el("span", { class: "icon" }),
      el("span", { class: "list-name" }, el("b", {}, name), app || !allApps.length ? null : el("span", { class: "muted" }, "Not in the store anymore")),
      // not `disabled`: the focus stays on the button when its app reaches the end
      roundButton("up", `Move ${name} up`, () => move(i, -1), { "aria-disabled": String(i === 0) }),
      roundButton("down", `Move ${name} down`, () => move(i, 1), { "aria-disabled": String(i === l.apps.length - 1) }),
      roundButton("remove", `Remove ${name}`, () => { changeList(l.id, { remove: [id] }); say(`${name} removed.`); }));
  })));
}
// The name and the note are saved when their field is left, and when the page is
let listTextsLeft = false; // they couldn't be saved: don't put the old ones back into the fields
async function saveListTexts() {
  const l = listOf(nav.list), name = $("#le-name").value.trim(), noted = $("#le-note").value.trim();
  if (!l || nav.sheet !== "listedit") return;
  const change = { ...(name && name !== l.name && { name }), ...(noted !== l.note && { note: noted }) };
  if (!Object.keys(change).length) return;
  listTextsLeft = false;
  const saving = changeList(l.id, change);
  listTextsLeft = true;
  listTextsLeft = !(await saving);
}
for (const id of ["#le-name", "#le-note"]) $(id).addEventListener("change", () => {
  showError($("#le-name"), $("#le-name").value.trim() ? "" : "Please give the list a name.");
  saveListTexts();
});
$("#le-delete").addEventListener("click", () => {
  $("#le-confirm").hidden = false;
  $("#le-confirm").scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  $("#le-no").focus({ preventScroll: true });
});
$("#le-no").addEventListener("click", () => { $("#le-confirm").hidden = true; focusOn($("#le-delete")); });
$("#le-yes").addEventListener("click", async () => {
  const id = nav.list;
  if (!listOf(id)) return;
  if (!(await sendList(`/api/lists/${id}`, { method: "DELETE" }))) return;
  say("List deleted.");
});

function drawListAdd(l) {
  $("#la-to").textContent = `To “${l.name}” · ${appCount(appsOf(l.apps).length)}`;
  const q = $("#la-search").value.trim();
  const found = (q ? searchApps(q) : [...allApps]).sort((a, b) => a.name.localeCompare(b.name));
  keepFocus($("#la-apps"), () => $("#la-apps").replaceChildren(...found.map((app) => {
    const there = idsIn(l, app).length > 0;
    return el("li", {}, icon(app, 46), el("span", { class: "list-name" }, el("b", {}, app.name), el("span", { class: "muted" }, subtitleOf(app))),
      roundButton(there ? "added" : "add", `${app.name} in this list`, () => toggleInList(l, app), { "aria-pressed": String(there) }));
  }), ...(found.length ? [] : [el("li", { class: "muted" }, "No apps match your search.")])));
}
$("#la-search").addEventListener("input", () => {
  const l = listOf(nav.list);
  if (!l) return;
  drawListAdd(l);
  say(`${appCount($("#la-apps").querySelectorAll("button").length)} found`, 600);
});
$("#p-lists-row").addEventListener("click", () => { showSheet("lists"); if (!lists) queueLists(loadLists); introduceLists(); });
// What lists are for: by itself the first time the overview is open, unless there are lists already, and from its "?"
const INTRO_KEY = "xs_lists_intro";
let listsIntroduced = false;
try { listsIntroduced = !!localStorage.getItem(INTRO_KEY); } catch {}
function introduceLists() {
  if (!listsIntroduced && nav.sheet === "lists" && lists?.length === 0 && !$("dialog[open]")) openListsIntro();
}
function openListsIntro() {
  listsIntroduced = true;
  try { localStorage.setItem(INTRO_KEY, "1"); } catch {}
  $("#lists-intro").showModal();
}
$("#lists-help").addEventListener("click", openListsIntro);
$("#li-done").addEventListener("click", () => $("#lists-intro").close());
for (const b of document.querySelectorAll("[data-done]")) b.addEventListener("click", back);
$("#list-edit").addEventListener("click", () => go({ tab: nav.tab, sheet: "listedit", list: nav.list }));
$("#list-add").addEventListener("click", () => go({ tab: nav.tab, sheet: "listadd", list: nav.list }));

// ----- sharing a list: a link that opens it as a small store of its own (site/list/, server/src/shared.rs) -----
// one link for browsers, for Delta Chat's app picker on phones, and on a computer
// (a service from before that doesn't say what links begin with, and has no page there)
const listUrl = (l) => (linksAt ? `${linksAt}/list/${l.link}` : `${pickerUrl}list/#${l.link}`);
function drawShare(l, opening) {
  const on = !!l.link && !l.blocked;
  if (opening || !on) $("#ls-confirm").hidden = true;
  $("#listshare-title").textContent = `Share “${l.name}”`;
  $("#ls-blocked").hidden = !l.blocked;
  $("#ls-what").hidden = $("#ls-facts").hidden = !!l.blocked;
  $("#ls-make").hidden = on || !!l.blocked;
  $("#ls-have").hidden = $("#ls-change").hidden = !on;
  $("#ls-send").hidden = !canShareLinks;
  $("#ls-copy").classList.toggle("primary", !canShareLinks);
  $("#ls-url").textContent = on ? listUrl(l) : "";
  on ? $("#ls-see").href = listUrl(l) : $("#ls-see").removeAttribute("href");
}
// null if it didn't work; the error is on the page
const sendLink = (method) => sendList(`/api/lists/${nav.list}/link`, { method });
$("#list-share").addEventListener("click", () => go({ tab: nav.tab, sheet: "listshare", list: nav.list }));
$("#ls-make").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  if (b.disabled) return;
  b.disabled = true; // one tap, one link
  const made = await sendLink("POST");
  b.disabled = false;
  if (!made || nav.sheet !== "listshare") return;
  focusOn($(canShareLinks ? "#ls-send" : "#ls-copy"));
  say("The link is ready.");
});
$("#ls-send").addEventListener("click", () => { const l = listOf(nav.list); if (l?.link) shareLink(l.name, `${l.name}:`, listUrl(l)); });
$("#ls-copy").addEventListener("click", (e) => copy($("#ls-url").textContent, e.target, $("#ls-url")));
let lsMethod = "POST";
function confirmShare(method) {
  lsMethod = method;
  $("#ls-confirm-text").textContent = method === "POST" ? "The old link stops working at once. Everyone who should still see the list needs the new one."
    : "The link stops working at once. Apps that people already have in their chats stay there.";
  $("#ls-yes").textContent = method === "POST" ? "Make a new one" : "Turn it off";
  $("#ls-confirm").hidden = false;
  $("#ls-confirm").scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  $("#ls-no").focus({ preventScroll: true });
}
$("#ls-new").addEventListener("click", () => confirmShare("POST"));
$("#ls-stop").addEventListener("click", () => confirmShare("DELETE"));
$("#ls-no").addEventListener("click", () => { $("#ls-confirm").hidden = true; focusOn($(lsMethod === "POST" ? "#ls-new" : "#ls-stop")); });
$("#ls-yes").addEventListener("click", async () => {
  const method = lsMethod;
  if (!(await sendLink(method)) || nav.sheet !== "listshare") return;
  $("#ls-confirm").hidden = true;
  focusOn($(method === "POST" ? "#ls-copy" : "#ls-make"));
  say(method === "POST" ? "New link. The old one doesn't work anymore." : "The link is turned off.");
});

// On an app's page: put the app into lists, or take it out
function listButton(app) {
  const b = el("button", { class: "list-btn", "aria-label": `Add ${app.name} to a list`, "aria-haspopup": "dialog", onclick: () => openListPick(app), ...(canList() ? {} : { hidden: "" }) });
  b.append(useIcon("i-list-add").firstChild);
  return b;
}
function openListPick(app) {
  if (!me) return openSignIn("To make your own app lists. No password and no email.");
  listError("");
  if (!lists) queueLists(loadLists);
  else if (!lists.length) return openNewList(app);
  pickApp = app;
  drawListPick();
  $("#list-pick").showModal();
}
function drawListPick() {
  if (!pickApp) return;
  $("#lp-title").textContent = `Add ${pickApp.name} to a list`;
  $("#lp-new").hidden = !lists;
  keepFocus($("#lp-lists"), () => $("#lp-lists").replaceChildren(...(lists || []).map((l) => {
    const box = el("input", { type: "checkbox", onchange: () => toggleInList(l, pickApp) });
    box.checked = idsIn(l, appOf(pickApp.id)).length > 0;
    return el("li", {}, el("label", {}, box, el("span", {}, l.name)));
  })));
}
$("#list-pick").addEventListener("close", () => { pickApp = null; });
$("#lp-done").addEventListener("click", () => $("#list-pick").close());
$("#lp-new").addEventListener("click", () => { const app = pickApp; $("#list-pick").close(); openNewList(app); });

// A new list, empty or with the app it was made for
let newListFor = null;
function openNewList(app = null) {
  newListFor = app;
  $("#ln-title").textContent = app ? `New list with ${app.name}` : "New list";
  $("#ln-name").value = "";
  showError($("#ln-name"), "");
  $("#list-new").showModal();
}
$("#lists-new").addEventListener("click", () => openNewList());
$("#ln-cancel").addEventListener("click", () => $("#list-new").close());
$("#ln-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#ln-name").value.trim(), app = newListFor, send = e.submitter;
  showError($("#ln-name"), name ? "" : "Please give the list a name.");
  if (!name || send?.disabled) return;
  if (send) send.disabled = true; // one tap, one list
  const res = await sendList("/api/lists", { method: "POST", body: { name, add: app ? [app.id] : [] } });
  if (send) send.disabled = false;
  if (!$("#list-new").open) return; // cancelled meanwhile
  if (!res) return showError($("#ln-name"), $(".list-error").textContent);
  $("#list-new").close();
  if (app) say(`${app.name} is in “${name}”.`);
  else go({ tab: nav.tab, sheet: "list", list: String(res.made) });
});

accountHooks.push(() => queueLists(loadLists));
liveLists.lists = {
  wanted: () => listsVersion !== null,
  check: () => refreshLists(),
  changed: (version, first) => queueLists(() => (first ? version !== listsVersion : version > listsVersion) ? loadLists() : void (listsAt = Date.now())),
};
function refreshLists() {
  if (!SERVICE || !meToken || document.hidden || Date.now() - listsAt < 60_000) return;
  queueLists(loadLists);
}
drawLists();

// ---------- the personal store address, for where signing in doesn't work (server/src/address.rs) ----------
// Opened with one: get the favourites behind it
async function loadMy() {
  if (!my || !SERVICE || storeToken()) return;
  if (my.phone) return loadOnPhone();
  const key = my.key;
  try {
    // Delta Chat on Android keeps an answer for an hour, and a changed address makes it ask again
    const res = await fetch(`${SERVICE}/my/${key}/favourites.json?${Math.floor(Date.now() / 60_000)}`, { cache: "no-store", referrerPolicy: "no-referrer" });
    if (res.status === 404) Object.assign(my, { apps: [], lists: [], state: "gone" });
    else {
      // on Android every answer looks like a good one, and what went wrong is plain text
      const text = await res.text();
      const gone = env.androidWebView && /response code: 404/.test(text);
      const answer = gone ? { apps: [] } : JSON.parse(text), { apps } = answer;
      if (!Array.isArray(apps)) throw new Error(`HTTP ${res.status}`);
      Object.assign(my, { apps, lists: listsIn(answer), state: gone ? "gone" : "ok" });
    }
    try { my.state === "ok" ? localStorage.setItem(MY_KEY, JSON.stringify({ key, apps: my.apps, lists: my.lists })) : localStorage.removeItem(MY_KEY); } catch {}
  } catch (e) { note(`store address: ${e.message}`); return; } // what it showed last time stays
  drawMy();
}
function drawMy() {
  if (nav.sheet === "list") fillList(nav);
  renderMyRow();
  renderProfile();
  drawHearts();
  drawFavNote();
}
// Signing out: the next person here must not find the favourites again through an address
function forgetMy() {
  const inPath = elsewhere && location.pathname.split("/")[2];
  try { if (inPath) sessionStorage.setItem(LEFT_KEY, inPath); } catch {}
  my = address = null;
  savePhone(null);
  try { sessionStorage.removeItem(MY_KEY); localStorage.removeItem(MY_KEY); } catch {}
  drawAddress();
  renderMyRow();
  renderProfile();
  drawHearts();
}
$("#my-fixed-close").addEventListener("click", () => $("#my-fixed").close());

// ---------- signed in inside Delta Chat on Android (server/src/signed.rs) ----------
// Delta Chat turns every request there into a GET without headers, and writes its address into a log. So nothing secret may
// be in it: this web view makes a key pair whose private half can't be read out, and signs each request with it. The
// service answers only what it allows that way: reading the favourites and lists, and signing out.
function canSignOnPhone() { return !!(window.crypto?.subtle && window.indexedDB); }
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// One private key at a time, by its public one. `work` gets the object store and may return a request
function phoneKeys(mode, work) {
  return new Promise((ok, no) => {
    const open = indexedDB.open("xs_phone", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction("keys", mode), req = work(t.objectStore("keys"));
      t.oncomplete = () => { open.result.close(); ok(req?.result); };
      t.onabort = () => { open.result.close(); no(t.error); };
    };
  });
}
let phoneClock = 0; // how far this phone's clock is off, in ms
// The service puts the real status into the answer: here every answer looks like a good one, and errors are plain text
async function askPhone(path, query) {
  const res = await fetch(`${SERVICE}${path}?${new URLSearchParams(query)}`, { cache: "no-store", referrerPolicy: "no-referrer" });
  let a = null;
  try { a = JSON.parse(await res.text()); } catch {}
  if (typeof a?.status !== "number") throw new Error("The service can't be reached.");
  phoneClock = a.now * 1000 - Date.now();
  if (a.status < 400) return a.body || {};
  throw Object.assign(new Error(a.body?.error || `HTTP ${a.status}`), { status: a.status, data: a.body || {} });
}
async function signedCall(key, m, p, b, tries = 2) {
  const secret = await phoneKeys("readonly", (s) => s.get(key));
  if (!secret) throw Object.assign(new Error("Please sign in again."), { status: 401 });
  const saved = phoneSignIn(), n = (saved?.n || 0) + 1;
  if (saved?.key === key) savePhone({ ...saved, n });
  const call = b64url(new TextEncoder().encode(JSON.stringify({ n, t: Math.floor((Date.now() + phoneClock) / 1000), m, p, b })));
  const text = new TextEncoder().encode(`xdcstore signed request 1\n${SERVICE}\n${key}\n${call}`);
  const sig = b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, secret, text));
  try { return await askPhone("/api/signed", { key, call, sig }); } catch (e) {
    if (e.status !== 409 || tries < 2) throw e;
    // the clock was off, or a number was used before: now both are known
    const now = phoneSignIn();
    if (now?.key === key) savePhone({ ...now, n: Math.max(now.n || 0, e.data.counter || 0) });
    return signedCall(key, m, p, b, tries - 1);
  }
}
async function openOnPhone(kind, instance) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const key = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  await phoneKeys("readwrite", (s) => { s.clear(); s.put(pair.privateKey, key); });
  const { url } = await askPhone("/api/signin/open", { key, kind, ...(instance && { instance }) });
  return { secret: key, url };
}
async function finishOnPhone(key, code) {
  await signedCall(key, "POST", "/api/signin/finish", { code });
  keepSignIn(null);
  try { localStorage.removeItem(ENDED_KEY); } catch {}
  savePhone({ key, n: 0 });
  takePhone();
  renderAccount();
  // not a reload, which would open the browser there
  go({ tab: "profile" }, { replace: true });
  await loadMy();
  say("Signed in.");
}
let phoneLoadedAt = 0;
async function loadOnPhone() {
  const key = my.phone, get = (p) => signedCall(key, "GET", p);
  phoneLoadedAt = Date.now();
  try {
    const [who, favs, all] = await Promise.all([get("/api/me"), get("/api/favourites"), get("/api/lists")]);
    if (my?.phone !== key) return; // signed out meanwhile
    Object.assign(my, { me: { name: who.name, handle: who.handle }, apps: favs.sync ? favs.apps : [], lists: listsIn(all), state: "ok" });
    savePhone({ ...phoneSignIn(), key, me: my.me, apps: my.apps, lists: my.lists });
  } catch (e) {
    note(`account: ${e.message}`);
    if (e.status !== 401 || my?.phone !== key) return; // what it showed last time stays
    leavePhone();
    try { localStorage.setItem(ENDED_KEY, "1"); } catch {}
  }
  renderAccount();
  drawMy();
}
function leavePhone() {
  phoneKeys("readwrite", (s) => s.clear()).catch((e) => note(`key: ${e.message}`));
  forgetMy();
  renderAccount();
  drawFavNote();
}
$("#p-phone-out").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { await signedCall(my.phone, "POST", "/api/logout"); } catch (err) { note(`sign out: ${err.message}`); }
  e.target.disabled = false;
  leavePhone();
  focusOn($("#p-signin-dc"));
  say("Signed out.");
});
document.addEventListener("visibilitychange", () => { if (my?.phone && !document.hidden && Date.now() - phoneLoadedAt > 60_000) loadMy(); });
loadMy();

// Making, showing and stopping it
let address = null; // { key, for: the sign-in it belongs to }
async function openAddress() {
  showSheet("address");
  drawAddress();
  await askAddress("GET");
}
async function askAddress(method) {
  const token = storeToken();
  showError($("#ad-actions"), "");
  try {
    const { key, link } = await svc("/api/address", { method });
    if (storeToken() === token) address = { key, link, for: token };
  } catch (e) { showError($("#ad-actions"), method === "GET" ? `Can't be shown right now: ${e.message}` : `Not changed: ${e.message}`); return false; }
  finally { drawAddress(); }
  return true;
}
function drawAddress() {
  const known = address && address.for === storeToken(), key = known ? address.key : null;
  $("#ad-have").hidden = !key;
  $("#ad-make").hidden = !known || !!key;
  $("#ad-change").hidden = $("#ad-stop").hidden = !key;
  $("#ad-phone").textContent = key ? address.link || `${elsewhere || location.origin + location.pathname}#my=${key}` : "";
  const one = !!(known && address.link); // one address for everything, if the service has a host for it
  $("#ad-title").textContent = one ? "Your address" : "Phone or tablet";
  $("#ad-copy-phone").textContent = one ? "Copy the address" : "Copy phone address";
  $("#ad-computer").hidden = one;
  $("#ad-note").hidden = !one;
  $("#ad-desktop").textContent = key ? `${SERVICE}/my/${key}` : "";
  $("#ad-confirm").hidden = true;
}
$("#p-address").addEventListener("click", openAddress);
$("#ad-make").addEventListener("click", async () => { if (await askAddress("POST")) { focusOn($("#ad-copy-phone")); say("Your address is ready."); } });
for (const w of ["phone", "desktop"]) $(`#ad-copy-${w}`).addEventListener("click", (e) => copy($(`#ad-${w}`).textContent, e.target, $(`#ad-${w}`)));
let adMethod = "POST";
function confirmAddress(method) {
  adMethod = method;
  $("#ad-confirm-text").textContent = method === "POST" ? "Delta Chat then needs the new address on every device. The old one stops working at once."
    : "The address stops working at once. Delta Chat needs the normal store address again on every device.";
  $("#ad-yes").textContent = method === "POST" ? "Make a new one" : "Stop it";
  $("#ad-confirm").hidden = false;
  $("#ad-confirm").scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  $("#ad-no").focus({ preventScroll: true });
}
$("#ad-change").addEventListener("click", () => confirmAddress("POST"));
$("#ad-stop").addEventListener("click", () => confirmAddress("DELETE"));
$("#ad-no").addEventListener("click", () => { $("#ad-confirm").hidden = true; focusOn($(adMethod === "POST" ? "#ad-change" : "#ad-stop")); });
$("#ad-yes").addEventListener("click", async () => {
  if (!(await askAddress(adMethod))) return;
  focusOn($(adMethod === "POST" ? "#ad-copy-phone" : "#ad-make"));
  say(adMethod === "POST" ? "New address. The old one doesn't work anymore." : "The address doesn't work anymore.");
});
if (location.hash === "#address") askAddress("GET"); // reloaded there
liveLists.favourites = {
  wanted: () => favSync === true,
  check: refreshFavs,
  // after what is on its way: that may be the very change this is about
  changed(version, first) {
    favWork = favWork.then(() => {
      const news = first ? version !== favVersion || favError || Object.keys(favPending()).length : version > favVersion;
      return news ? syncFavs() : void (favSyncedAt = Date.now());
    }).catch((e) => note(`favourites: ${e.message}`)).finally(updateLive);
  },
};
// without the live connection: an installed store stays open for days, so look again when it comes back
function refreshFavs() {
  if (!SERVICE || !storeToken() || document.hidden || Date.now() - favSyncedAt < 60_000) return;
  meToken ? queueFavSync() : (meLoading = loadMe());
}
document.addEventListener("visibilitychange", () => { updateLive(); if (!live) { refreshFavs(); refreshLists(); } });
window.addEventListener("online", () => { favSyncedAt = 0; refreshFavs(); clearTimeout(liveTimer); liveTimer = null; updateLive(); });
drawFavNote();

// ---------- ratings: averages from the static export, your own rating through the service ----------
// Reading needs no service at all: the averages are a JSON file (ratings.json) the service exports.
const PUBLIC = (serviceMeta("xdcstore-public") || (SERVICE ? `${SERVICE}/public` : "")).replace(/\/+$/, "");
let ratings = {};   // app id -> { count, average, histogram }
let myRatings = {}; // app id -> stars, once signed in
let mineKnown = false; // both your ratings and your reviews are loaded
let justRated = null;
let rateError = null; // { app, text }: the last rating that couldn't be saved
function starRow(value, label) {
  const pct = Math.max(0, Math.min(100, (value / 5) * 100));
  return el("span", { class: "stars", role: "img", "aria-label": label || `${value} out of 5 stars` },
    el("span", { class: "s-bg", "aria-hidden": "true" }, "★★★★★"),
    el("span", { class: "s-fg", "aria-hidden": "true", style: `width:${pct}%` }, "★★★★★"));
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function tileRating(app) {
  const r = ratings[app.id];
  return r && r.count ? el("span", { class: "tile-rating" }, el("span", { "aria-hidden": "true" }, el("i", {}, "★"), ` ${r.average.toFixed(1)}`, el("small", {}, ` (${r.count})`)),
    el("span", { class: "visually-hidden" }, `${r.average.toFixed(1)} out of 5, ${plural(r.count, "rating")}`)) : null;
}
function ratingStat(app) {
  if (!PUBLIC) return null;
  const r = ratings[app.id];
  const go = () => {
    document.getElementById("ratings")?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    $("#ratings h3")?.focus({ preventScroll: true });
  };
  return el("div", {}, el("button", { class: "stat-link", onclick: go },
    el("small", {}, r && r.count ? plural(r.count, "rating") : "Ratings"),
    el("b", {}, r && r.count ? r.average.toFixed(1) : "–"),
    r && r.count ? starRow(r.average, "out of 5 stars") : el("span", {}, "None yet")));
}
function ratingSection(app) {
  if (!PUBLIC) return null;
  const r = ratings[app.id];
  const mine = myRatings[app.id] || 0;
  const summary = r && r.count
    ? el("div", { class: "r-sum" },
      el("div", { class: "r-avg" }, el("b", {}, r.average.toFixed(1)), el("span", {}, "out of 5")),
      el("div", { class: "r-bars", "aria-hidden": "true" }, ...[5, 4, 3, 2, 1].map((n) =>
        el("div", { class: "r-bar" }, el("span", { class: "r-n" }, "★".repeat(n)),
          el("span", { class: "r-track" }, el("span", { style: `width:${r.count ? (r.histogram[n - 1] / r.count) * 100 : 0}%` }))))),
      el("ul", { class: "visually-hidden" }, ...[5, 4, 3, 2, 1].map((n) => el("li", {}, `${plural(n, "star")}: ${plural(r.histogram[n - 1], "rating")}`))),
      el("p", { class: "r-count" }, plural(r.count, "rating")))
    : el("p", { class: "muted r-none" }, "No ratings yet.");
  const buttons = el("div", { class: "r-stars", role: "group", "aria-label": `Rate ${app.name}` },
    ...[1, 2, 3, 4, 5].map((n) => el("button", { class: n <= mine ? "on" : "", "aria-label": plural(n, "star"),
      "aria-pressed": String(n === mine), onclick: () => rateApp(app, n) }, "★")));
  const rate = el("div", { class: "r-rate" },
    el("span", { class: "r-label" }, mine ? "Your rating" : "Tap to rate"), buttons,
    mine ? el("button", { class: "linklike r-remove", "aria-label": "Remove your rating", onclick: () => rateApp(app, 0) }, "Remove") : null);
  const thanks = justRated === app.id
    ? el("p", { class: "r-thanks" }, "Thanks! The average above updates within a few minutes.",
      me && me.instance && me.instance !== "deltachat"
        ? el("a", { class: "r-share", href: `https://${me.instance}/share?text=${encodeURIComponent(
          `I gave ${app.name} ${"★".repeat(mine)} on ${STORE_NAME}: ${elsewhere || location.origin + location.pathname}#app/${app.id}`)}`, target: "_blank", rel: "noopener" },
        `Share on ${me.instance}`) : null)
    : null;
  const failed = rateError?.app === app.id ? el("p", { class: "si-error inline-error" }, rateError.text) : null;
  return el("section", { class: "d-section ratings", id: "ratings" },
    el("h3", { tabindex: "-1" }, "Ratings & Reviews"), summary, rate, failed, thanks, myReviewRow(app), reviewList(app));
}
async function rateApp(app, stars) {
  if (!me) {
    return openSignIn(`Sign in to rate ${app.name}. No password and no email.`, { rating: { app: app.id, stars } });
  }
  const used = $("#ratings")?.contains(document.activeElement);
  let outcome;
  rateError = null;
  try {
    if (stars) await svc(`/api/ratings/${encodeURIComponent(app.id)}`, { method: "PUT", body: { stars } });
    else await svc(`/api/ratings/${encodeURIComponent(app.id)}`, { method: "DELETE" });
    if (stars) myRatings[app.id] = stars; else delete myRatings[app.id];
    justRated = stars ? app.id : null;
    outcome = stars ? `You gave ${app.name} ${plural(stars, "star")}. Thanks!` : "Rating removed.";
  } catch (e) {
    if (e.status === 401) return openSignIn(`Sign in again to rate ${app.name}.`);
    note(`rating: ${e.message}`);
    justRated = null;
    outcome = `Your rating wasn't saved: ${e.message}`;
    rateError = { app: app.id, text: outcome };
  }
  refreshRatings();
  // the stars were drawn anew: the focus goes back to the one that was used
  if (used) $(`#ratings .r-stars button:nth-child(${stars || 1})`)?.focus({ preventScroll: true });
  say(outcome);
}
function refreshRatings() {
  if (!allApps.length) return;
  // Only the stars change, in the lists that are there. Drawing the lists anew would take long on a phone, and
  // would take somebody who already swipes or uses the keyboard back to the start of a row.
  for (const t of document.querySelectorAll(".tile[data-app]")) {
    const now = tileRating({ id: t.dataset.app }), old = t.querySelector(".tile-rating");
    if (now?.textContent === old?.textContent) continue;
    old?.remove();
    if (now) t.querySelector(".tile-text").append(now);
  }
  renderProfile();
  if (nav.sheet === "detail" && findApp(nav.app)) renderDetail(findApp(nav.app));
}
async function loadRatings() {
  if (!PUBLIC) return;
  try {
    const data = await (await fetch(`${PUBLIC}/ratings.json`, { cache: "no-cache" })).json();
    ratings = data.apps || {};
    refreshRatings();
  } catch (e) { note(`ratings.json: ${e}`); }
}
let ratingsLoading = null; // true once it worked
accountHooks.push(async () => {
  try {
    ratingsLoading = svc("/api/ratings/mine").then((r) => { myRatings = r; return true; }, (e) => { note(`my ratings: ${e.message}`); return false; });
    if (!(await ratingsLoading)) return;
    // a star tapped before signing in
    const pending = JSON.parse(sessionStorage.getItem("xs_pending_rating") || "null");
    sessionStorage.removeItem("xs_pending_rating");
    const app = pending && findApp(pending.app);
    if (app) await rateApp(app, pending.stars);
    else refreshRatings();
  } catch (e) { note(`my ratings: ${e.message}`); }
});
loadRatings();
(async () => {
  if (!PUBLIC) return;
  try {
    const res = await fetch(`${PUBLIC}/developers.json`, { cache: "no-cache" });
    if (!res.ok) return; // a service from before these links
    devLinks = (await res.json()).developers || {};
    await appsLoaded;
    if (nav.sheet === "author") keepFocus($("#author-body"), () => fillAuthor(nav.author));
    if (nav.sheet === "detail" && findApp(nav.app)) renderDetail(findApp(nav.app));
  } catch (e) { note(`developers.json: ${e}`); }
})();

// ---------- written reviews: published ones from the static export, your own through the service ----------
let myReviews = {};      // app id -> { id, body, stars, status, reason, note }
const appReviews = {};   // app id -> published reviews (loaded when the app page opens)
const REVIEW_STATUS = { pending: "Waiting for a moderator", approved: "Published", rejected: "Not published" };
// an edit of a published review: the store keeps showing the earlier version until a moderator approves the edit
const EDIT_STATUS = { pending: "Edit waiting for a moderator", rejected: "Edit not published" };
const statusText = (r) => (r.public_body && EDIT_STATUS[r.status]) || REVIEW_STATUS[r.status];
// what the store shows of it right now
const shownText = (r) => (r.status === "approved" ? r.body : r.public_body);
const REJECT_TEXT = { spam: "it looked like spam or advertising", "off-topic": "it wasn't about the app", abusive: "it was abusive",
  "personal-data": "it had personal details in it", other: "of something else" };
function fmtDate(t) { return new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
function myReviewRow(app) {
  const r = myReviews[app.id];
  // right after the stars, while people still know what they think
  const nudge = justRated === app.id && myRatings[app.id];
  if (!r) return el("button", { class: `r-write${nudge ? " nudge" : ""}`, onclick: () => openWrite(app) },
    useIcon("i-edit"), nudge ? `Say why you gave ${plural(myRatings[app.id], "star")}` : "Write a review");
  return el("div", { class: `my-review ${r.status}` },
    el("div", { class: "mr-head" }, el("b", {}, "Your review"), el("span", { class: `st ${r.status}` }, statusText(r))),
    ...cutOff(el("p", { class: "mr-body" }, r.body), `mine-${app.id}`),
    r.status === "rejected" ? el("p", { class: "mr-why" }, `A moderator didn't publish ${r.public_body ? "your edit" : "it"} because ${REJECT_TEXT[r.reason] || REJECT_TEXT.other}.`, r.note ? ` “${r.note}”` : "") : null,
    r.taken_down ? el("p", { class: "mr-why" }, `A moderator took your published version out of the store because ${REJECT_TEXT[r.taken_down[0]] || REJECT_TEXT.other}.`,
      r.taken_down[1] ? ` “${r.taken_down[1]}”` : "", r.status === "pending" ? " Your edit still waits for a moderator." : "") : null,
    r.public_body ? el("p", { class: "mr-note" }, r.status === "pending"
      ? "Until a moderator approves it, the store shows your earlier version:" : "The store still shows your earlier version:") : null,
    r.public_body ? el("p", { class: "mr-body mr-earlier" }, r.public_body) : null,
    nameNote(r) ? el("p", { class: "mr-note mr-name" }, nameNote(r)) : null,
    el("button", { class: "linklike r-edit", onclick: () => openWrite(app) }, "Edit"));
}
// Long reviews are cut off after a few lines; "More" shows the rest. It is only there when something is cut off.
const openReviews = new Set();
function cutOff(p, id) {
  const more = el("button", { class: "linklike rv-more", hidden: "", onclick: () => {
    openReviews.has(id) ? openReviews.delete(id) : openReviews.add(id);
    draw();
  } });
  const draw = () => {
    const open = openReviews.has(id);
    p.classList.toggle("open", open);
    more.textContent = open ? "Less" : "More";
    more.setAttribute("aria-expanded", String(open));
    more.hidden = !open && p.scrollHeight <= p.clientHeight + 1;
  };
  new ResizeObserver(draw).observe(p);
  return [p, more];
}
function reviewCard(rv) {
  const body = el("p", { class: "rv-body" }, rv.body);
  return el("li", { class: "rv", "data-id": rv.id },
    el("div", { class: "rv-head" }, rv.stars ? el("span", { class: "rv-stars", role: "img", "aria-label": plural(rv.stars, "star") }, "★".repeat(rv.stars), el("i", {}, "★".repeat(5 - rv.stars))) : null,
      el("span", { class: "rv-date" }, fmtDate(rv.date))),
    ...cutOff(body, rv.id),
    el("div", { class: "rv-foot" }, el("span", { class: "rv-who" },
      // the author chose to link their Fediverse profile
      /^https:\/\/[^/\s]+\/@[^/\s]+$/.test(rv.profile || "") ? el("a", { href: rv.profile, target: "_blank", rel: "nofollow noopener ugc" }, el("b", {}, rv.name)) : el("b", {}, rv.name),
      rv.handle ? el("span", {}, ` ${rv.handle}`) : null),
      SERVICE && !Object.values(myReviews).some((r) => r.id === rv.id) ? el("button", { class: "rv-report", "aria-label": `Report review by ${rv.name}`, onclick: (e) => reportReview(rv, e.currentTarget) }, "Report") : null),
    helpfulButton(rv));
}
// "Helpful": one per reader, sorts the reviews (the export orders by it)
let myHelpful = new Set();
function helpfulButton(rv) {
  if (!SERVICE) return rv.helpful ? el("span", { class: "rv-helpful-n" }, `${plural(rv.helpful, "person", "people")} found this helpful`) : null;
  const own = Object.values(myReviews).some((r) => r.id === rv.id);
  const on = myHelpful.has(rv.id);
  const n = (rv.helpful || 0) + (on && !rv._counted ? 1 : 0) - (!on && rv._counted ? 1 : 0);
  const label = n ? `Helpful · ${n}` : "Helpful";
  if (own) return n ? el("span", { class: "rv-helpful-n" }, `${plural(n, "person", "people")} found this helpful`) : null;
  return el("button", { class: `rv-helpful${on ? " on" : ""}`, "aria-pressed": String(on), onclick: () => toggleHelpful(rv) },
    useIcon("i-thumb"), label);
}
async function toggleHelpful(rv) {
  if (!me) return openSignIn("Sign in to mark reviews as helpful.");
  const on = !myHelpful.has(rv.id);
  try {
    await svc(`/api/reviews/${rv.id}/helpful`, { method: "POST", body: { on } });
    on ? myHelpful.add(rv.id) : myHelpful.delete(rv.id);
    const place = `.rv[data-id="${rv.id}"] .rv-helpful`;
    const used = $(place) === document.activeElement;
    refreshRatings();
    if (used) $(place)?.focus({ preventScroll: true });
  } catch (e) {
    if (e.status === 401) return openSignIn("Sign in again to mark reviews as helpful.");
    note(`helpful: ${e.message}`);
    const button = $(`.rv[data-id="${rv.id}"] .rv-helpful`);
    if (button) showError(button, `Not saved: ${e.message}`);
  }
}
function reviewList(app) {
  const list = appReviews[app.id];
  if (!list) {
    if (ratings[app.id]?.reviews) loadAppReviews(app);
    return null;
  }
  if (!list.length) return null;
  return el("div", { class: "rv-wrap" }, el("h4", {}, plural(list.length, "review")), el("ul", { class: "rv-list", role: "list" }, ...list.map(reviewCard)));
}
async function loadAppReviews(app) {
  appReviews[app.id] = [];
  try {
    const data = await (await fetch(`${PUBLIC}/reviews/${encodeURIComponent(app.id)}.json`, { cache: "no-cache" })).json();
    appReviews[app.id] = (data.reviews || []).map((r) => ({ ...r, _counted: myHelpful.has(r.id) }));
    if (nav.sheet === "detail" && findApp(nav.app)?.id === app.id) renderDetail(findApp(nav.app));
  } catch (e) { note(`reviews: ${e}`); }
}
async function reportReview(rv, btn) {
  if (!me) return openSignIn("Sign in to report a review.");
  const reasons = [["spam", "Spam or advertising"], ["abusive", "Abusive or hateful"], ["off-topic", "Not about the app"], ["personal-data", "Personal data"], ["other", "Something else"]];
  const pick = el("div", { class: "rv-reasons", role: "group", "aria-label": "Why?" },
    el("span", {}, "Why?"), ...reasons.map(([k, label]) => el("button", { onclick: async () => {
      try {
        await svc(`/api/reviews/${rv.id}/report`, { method: "POST", body: { reason: k } });
        done("Thanks, a moderator will look at it.");
      } catch (e) {
        if (e.status === 401) return openSignIn("Sign in again to report a review.");
        showError(pick, `Not sent: ${e.message}`);
      }
    } }, label)));
  const done = (text) => {
    showError(pick, "");
    const line = el("span", { class: "rv-reported", tabindex: "-1" }, text);
    pick.replaceWith(line);
    line.focus({ preventScroll: true }); // read out, and the next Tab goes on from here
  };
  btn.closest(".rv").append(pick);
  btn.remove();
  pick.querySelector("button").focus({ preventScroll: true });
}
let writing = null, writeStars = 0;
// One choice out of five, like radio buttons: one Tab stop, the arrow keys choose.
$("#w-stars").append(...[1, 2, 3, 4, 5].map((n) => el("button", { type: "button", role: "radio", "aria-label": plural(n, "star"),
  onclick: () => pickWriteStars(n) }, "★")));
$("#w-stars").addEventListener("keydown", (e) => {
  const at = [...e.currentTarget.children].indexOf(e.target) + 1;
  const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 1, End: 5 }[e.key];
  if (!at || to === undefined) return;
  e.preventDefault();
  const n = Math.max(1, Math.min(5, to));
  pickWriteStars(n);
  e.currentTarget.children[n - 1].focus();
});
function pickWriteStars(n) {
  writeStars = n;
  drawWriteStars();
  saveDraft();
}
function drawWriteStars() {
  [...$("#w-stars").children].forEach((b, i) => {
    b.classList.toggle("on", i < writeStars);
    b.setAttribute("aria-checked", String(i + 1 === writeStars));
    b.tabIndex = i + 1 === (writeStars || 1) ? 0 : -1;
  });
  if (writeStars) starsMissing(false);
}
function starsMissing(yes) {
  yes ? $("#w-stars").setAttribute("aria-describedby", "w-error") : $("#w-stars").removeAttribute("aria-describedby");
  $("#w-stars").setAttribute("aria-invalid", String(yes));
}
// What was typed but not sent, per app, until the tab closes: Back or Escape shouldn't lose it.
const drafts = {
  all() { try { return JSON.parse(sessionStorage.getItem("xs_drafts")) || {}; } catch { return {}; } },
  put(id, d) {
    const all = this.all();
    if (d) all[id] = d; else delete all[id];
    try { sessionStorage.setItem("xs_drafts", JSON.stringify(all)); } catch {}
  },
  clear() { try { sessionStorage.removeItem("xs_drafts"); } catch {} },
};
function saveDraft() { drafts.put(writing.id, { stars: writeStars, body: $("#w-body").value }); }
let leftSaid = null;
function drawCount(speak) {
  const n = $("#w-body").value.length, left = 2000 - n;
  $("#w-count").textContent = `${n} / 2000`;
  // screen readers hear about the limit when it gets close, not at every key
  const step = [0, 20, 100].find((s) => left <= s) ?? null;
  if (speak && step !== null && step !== leftSaid) say(left ? `${plural(left, "character")} left` : "No characters left");
  leftSaid = step;
}
function drawWriteName() {
  $("#w-who").replaceChildren(el("span", {}, NAME_TEXT.write(reviewName(), profileLinked(reviewName()))),
    el("button", { type: "button", class: "linklike", "aria-label": "Change the name on your reviews", onclick: openName }, "Change"));
}
function openWrite(app) {
  if (!me) {
    return openSignIn(`Sign in to review ${app.name}. No password and no email.`, { write: app.id });
  }
  writing = app;
  const mine = myReviews[app.id];
  const draft = drafts.all()[app.id];
  writeStars = draft?.stars || mine?.stars || myRatings[app.id] || 0;
  $("#w-app").replaceChildren(icon(app, 44), el("div", {}, el("b", {}, app.name), el("span", { class: "muted" }, subtitleOf(app))));
  $("#write-title").textContent = mine ? "Edit your review" : "Write a review";
  drawWriteName();
  $("#w-body").value = draft?.body ?? mine?.body ?? "";
  drawCount(false);
  $("#w-error").hidden = true;
  $("#w-delete").hidden = !mine;
  $("#w-confirm").hidden = true;
  // editing a published review: say what happens to the version people see now
  const shown = mine && mine.published;
  $("#w-public").hidden = !shown;
  $("#w-public").textContent = shown ? "Your review is published. It stays in the store as it is now until a moderator approves your edit." : "";
  $("#w-confirm-more").textContent = shown ? "It goes from the store too, with any edit that waits. " : "";
  starsMissing(false);
  drawWriteStars();
  showSheet("write");
}
$("#w-body").addEventListener("input", () => { drawCount(true); saveDraft(); });
// signed out while writing: sign in again, then the sheet comes back with the text
function writeAgainAfterSignIn() {
  openSignIn("Please sign in again. Your text is kept.", { write: writing.id });
}
$("#w-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = (t) => { $("#w-error").textContent = t; $("#w-error").hidden = false; };
  if (!writeStars) {
    err("Pick 1 to 5 stars.");
    starsMissing(true);
    return $("#w-stars button").focus();
  }
  const body = $("#w-body").value.trim();
  try {
    await svc(`/api/reviews/${encodeURIComponent(writing.id)}`, { method: "PUT", body: { stars: writeStars, body } });
    myRatings[writing.id] = writeStars;
    const was = myReviews[writing.id];
    const earlier = was && was.published ? shownText(was) : undefined;
    myReviews[writing.id] = { ...was, body, stars: writeStars, status: "pending", reason: null, note: null, published: !!earlier, public_body: earlier };
    drafts.put(writing.id, null);
    back();
    refreshRatings();
    say(earlier ? "Edit sent. Until a moderator approves it, the store shows your earlier version."
      : "Review sent. A moderator checks it before it's published.");
  } catch (x) { x.status === 401 ? writeAgainAfterSignIn() : err(x.message); }
});
function askDelete(yes) {
  $("#w-confirm").hidden = !yes;
  $("#w-delete").hidden = yes;
  $(yes ? "#w-keep" : "#w-delete").focus();
}
$("#w-delete").addEventListener("click", () => askDelete(true));
$("#w-keep").addEventListener("click", () => askDelete(false));
$("#w-delete-yes").addEventListener("click", async () => {
  try {
    await svc(`/api/reviews/${encodeURIComponent(writing.id)}`, { method: "DELETE" });
    delete myReviews[writing.id];
    drafts.put(writing.id, null);
    back();
    refreshRatings();
    say("Review deleted.");
  } catch (x) {
    if (x.status === 401) return writeAgainAfterSignIn();
    $("#w-error").textContent = x.message;
    $("#w-error").hidden = false;
  }
});
accountHooks.push(async () => {
  try {
    const { reviews } = await svc("/api/reviews/mine");
    myReviews = Object.fromEntries(reviews.map((r) => [r.app_id, r]));
    mineKnown = await ratingsLoading;
    myHelpful = new Set((await svc("/api/helpful/mine")).reviews);
    for (const list of Object.values(appReviews)) for (const r of list) r._counted = myHelpful.has(r.id);
    refreshRatings();
    const pending = sessionStorage.getItem("xs_pending_write");
    sessionStorage.removeItem("xs_pending_write");
    const app = pending && findApp(pending);
    if (app) openWrite(app);
  } catch (e) { note(`my reviews: ${e.message}`); }
});

$("#p-ratings-row").addEventListener("click", () => showSheet("myratings"));

meLoading = loadMe();

// iOS (and Android Chrome) draw the keyboard over the page without shrinking it, so the fixed dock
// with the search field would sit under the keyboard. The visual viewport is the part still visible:
// lift the dock by the height the keyboard covers. Pulling the page down past its top on iOS or zooming in
// changes the visual viewport as well, so the dock only moves while the search field has the focus.
// Delta Chat and ArcaneChat on Android do shrink the page for the keyboard, but the visual viewport loses the keyboard's
// height a second time. So there, what the page itself already lost doesn't count.
const pageSize = { width: 0, height: 0 }; // the page without a keyboard: the tallest it has been at this width
function fitDockToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  if (pageSize.width !== window.innerWidth) Object.assign(pageSize, { width: window.innerWidth, height: 0 });
  pageSize.height = Math.max(pageSize.height, window.innerHeight);
  const shrunk = env.androidWebView ? pageSize.height - window.innerHeight : 0;
  const typing = document.activeElement === $("#search");
  // offsetTop is below 0 while iOS bounces at the top of the page
  const covered = typing ? Math.round(window.innerHeight - vv.height - Math.max(0, vv.offsetTop)) - shrunk : 0;
  const kb = covered > 80 ? covered : 0; // ignore small changes such as Safari's toolbar collapsing
  document.documentElement.style.setProperty("--kb", kb + "px");
  document.documentElement.classList.toggle("keyboard", kb > 0);
}
fitDockToKeyboard();
window.addEventListener("resize", fitDockToKeyboard);
window.visualViewport?.addEventListener("resize", fitDockToKeyboard);
window.visualViewport?.addEventListener("scroll", fitDockToKeyboard);
$("#search").addEventListener("blur", () => setTimeout(fitDockToKeyboard, 300));
setupSetup();

// The installed app follows the phone's text size (see .phone-text in style.css). Large text needs another layout,
// which CSS can't tell by itself. The observer also notices when the size is changed while the store is open.
if (document.documentElement.classList.contains("phone-text")) {
  const probe = el("div", { class: "visually-hidden", "aria-hidden": "true" });
  probe.style.width = "calc(100px + var(--grow))"; // 100, so that it stays above 0
  document.body.append(probe);
  const fitTextSize = () => {
    const grow = probe.getBoundingClientRect().width - 100;
    document.documentElement.classList.toggle("large-text", grow >= 5);
    document.documentElement.classList.toggle("huge-text", grow >= 10);
  };
  fitTextSize();
  new ResizeObserver(fitTextSize).observe(probe);
}

// Skip the service worker inside Delta Chat's picker: there all requests are
// proxied by the app, and an offline cache adds nothing but confusion.
if ("serviceWorker" in navigator && !env.probablyDeltaChatPicker && !elsewhere) {
  // Pictures that came before the service worker was in charge aren't in its offline cache. Asking for them
  // again puts them there; the browser still has them, so the server only confirms that they are unchanged.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    for (const src of loadedOnce) fetch(src).catch(() => {});
  });
  // a moment after the page has loaded: filling the offline cache would compete with the first icons
  const register = () => setTimeout(() => navigator.serviceWorker.register("sw.js").catch((e) => note(`service worker failed: ${e}`)), 3000);
  if (document.readyState === "complete") register(); else window.addEventListener("load", register);
}

renderReport();
showProfileEarly();
loadApps();
loadOperator();
