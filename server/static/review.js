// Review UI. Everything shown here comes from submitters (names, descriptions, code, AI text), so it is
// only ever put into the page as text, never as HTML.
import { CATEGORIES, TOPICS, BEHAVIOURS, BEHAVIOUR_GROUPS, BEHAVIOUR_ICONS, LIMITS, validate } from "/static/schema.js";

const $ = (s, r = document) => r.querySelector(s);
const main = $("#main");
const HOME_TITLE = document.title, SITE = HOME_TITLE.split(" · ").slice(1).join(" · "); // the store's name, as the server put it into the title
const MONACO = document.body.dataset.monaco;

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
  if (res.status === 401) { location.href = "/login?next=" + encodeURIComponent(location.pathname); throw new Error("signed out"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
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

function ask(title, text, { placeholder = "Note (optional)", required = false, ok = "OK", note = true } = {}) {
  const d = $("#dlg");
  $("#dlg-title").textContent = title;
  $("#dlg-text").textContent = text;
  $("#dlg-note").value = "";
  $("#dlg-note").hidden = !note;
  $("#dlg-note").placeholder = placeholder;
  $("#dlg-note").setAttribute("aria-label", placeholder);
  $("#dlg-error").textContent = "";
  $("#dlg-ok").textContent = ok;
  $("#dlg-ok").onclick = (e) => {
    if (!required || $("#dlg-note").value.trim()) return;
    e.preventDefault(); // stays open
    $("#dlg-error").textContent = "Please write a note.";
    $("#dlg-note").focus();
  };
  d.returnValue = ""; // Escape keeps the last answer in some browsers, and that could be "ok"
  d.showModal();
  return new Promise((resolve) => {
    d.onclose = () => {
      const note = $("#dlg-note").value.trim();
      if (d.returnValue !== "ok") return resolve(null);
      resolve(note);
    };
  });
}

// ---------- list ----------
async function showList() {
  main.replaceChildren(el("p", { class: "muted" }, "Loading submissions…"));
  // what waits here shows also while the forge doesn't answer
  const [{ waiting }, open] = await Promise.all([api("/api/waiting"), api("/api/submissions").catch((e) => ({ error: e.message, submissions: [] }))]);
  const { submissions, forge } = open;
  main.replaceChildren(
    el("h1", {}, "Submissions"),
    waiting.length ? el("section", { id: "first-looks" }, el("h2", {}, "Waiting for a first look"),
      el("p", { class: "muted" }, "Nothing of these is public yet. Let them through to GitHub, or turn them down."),
      el("div", { class: "list" }, waiting.map((w) => el("a", { class: "card", href: `#/waiting/${w.id}` },
        el("div", {}, el("b", {}, w.name), el("div", { class: "muted small" }, `${kindOfWaiting(w)} by ${w.who || "Unnamed account"} · ${new Date(w.created_at * 1000).toLocaleDateString()}${w.known ? "" : " · new developer"}`)),
        el("span", { class: "chev", "aria-hidden": "true" }, "›"))))) : "",
    waiting.length ? el("h2", {}, "In review") : "",
    open.error ? el("p", { class: "card warn" }, `Couldn't load the open pull requests: ${open.error}`) :
    el("p", { class: "muted" }, `Open pull requests that add or change apps (${forge}).`),
    open.error ? "" : submissions.length
      ? el("div", { class: "list" }, submissions.map((pr) => el("a", { class: "card", href: `#/pr/${pr.number}` },
          el("div", {}, el("b", {}, pr.title), el("div", { class: "muted small" }, `#${pr.number} by ${pr.author} · ${pr.catalog_files.join(", ").replaceAll("catalog/", "").replaceAll(".json", "")}`)),
          el("span", { class: "chev", "aria-hidden": "true" }, "›"))))
      : el("p", { class: "muted empty" }, "Nothing to review right now."),
  );
}

// ---------- a first look ----------
const kindOfWaiting = (w) => (w.pr ? `Change of #${w.pr}` : w.is_update ? "Change of a listed app" : "New app");
const FIELDS = { name: "Name", author: "Developer", author_url: "Developer's link", donate: "Donation link", subtitle: "Subtitle", description: "Description", before_you_start: "Before you start",
  repo: "Repository", forge: "On", asset: "Release file", xdc_url: "Link to the .xdc", source_code_url: "Source code", category: "Category", tags: "Topics", behaviour: "In the chat",
  license: "License", screenshot_urls: "Screenshots", contact_note: "Note to the reviewer", rights_confirmed: "Has the rights" };

async function showWaiting(id) {
  main.replaceChildren(el("p", { class: "muted" }, "Loading…"));
  const w = await api(`/api/waiting/${id}`), { sub, before } = w;
  const change = Object.keys(before).length > 0, same = (k) => JSON.stringify(before[k] ?? null) === JSON.stringify(sub[k] ?? null);
  const link = (v) => (/^https:\/\/\S+$/.test(v) ? el("a", { href: v, target: "_blank", rel: "noopener noreferrer nofollow" }, v) : v);
  const text = (v) => (v == null ? el("span", { class: "muted" }, "none") : v === true ? "yes" : Array.isArray(v) ? v.map((x, i) => [i ? el("br") : "", link(String(x))]).flat() : link(String(v)));
  const keys = [...new Set([...Object.keys(FIELDS), ...Object.keys(sub), ...Object.keys(before)])].filter((k) => k in sub || k in before);
  const rows = (list) => el("table", { class: "kv looks" }, change ? el("tr", {}, el("th", {}, "Field"), el("th", {}, "Before"), el("th", {}, "Now")) : null,
    list.map((k) => el("tr", {}, el("th", { scope: "row" }, FIELDS[k] || k), change ? el("td", {}, text(before[k])) : null, el("td", {}, text(k === "repo" && sub.repo ? `https://${sub.forge || "github.com"}/${sub.repo}` : sub[k])))));
  const changed = change ? keys.filter((k) => !same(k)) : keys, rest = change ? keys.filter(same) : [];
  const files = w.files || [], now = files.filter((f) => f.change !== "removed"), count = (k) => now.filter((f) => f.kind === k).length;
  const fresh = now.filter((f) => f.change !== "same"), closed = fresh.filter((f) => f.kind === "other"), changes = (k) => files.filter((f) => f.change === k).length;
  const at = (name, where = "file") => `/api/waiting/${id}/${where}/${name.split("/").map(encodeURIComponent).join("/")}`;
  const decide = async (ok, note) => {
    for (const b of [yes, no]) b.disabled = true;
    try {
      const r = await api(`/api/waiting/${id}`, { rev: w.rev, ok, note });
      toast(ok ? `Let through as #${r.pr}. The automatic checks run now.` : "Turned down and deleted.");
      location.hash = "#/";
    } catch (e) { failed(e); for (const b of [yes, no]) b.disabled = false; }
  };
  const yes = el("button", { class: "btn primary", onclick: async () => {
    if (await ask("Let it through?", "It becomes a public pull request with everything you see here, and that can't be taken back. The automatic checks and the full review come after.", { ok: "Make it public", note: false }) !== null) await decide(true, "");
  } }, "Let it through");
  const no = el("button", { class: "btn danger", onclick: async () => {
    const note = await ask("Turn it down?", "The texts and files are deleted from the server. The sender sees that it was turned down, and your note if you write one.", { placeholder: "Reason (optional)", ok: "Turn down and delete" });
    if (note !== null) await decide(false, note);
  } }, "Turn it down");
  const test = el("button", { class: "btn", onclick: async () => {
    if (await ask("Start the app?", "It can show its pictures and play its sounds right away. Look through its files first.", { ok: "Start it", note: false }) !== null) test.replaceWith(emulatorView(w));
  } }, "Start the app");
  look = { open: w.accepted, boxes: new Set() };
  const all = el("button", { class: "btn", id: "show-all", onclick: () => {
    look.open = !look.open;
    label();
    for (const b of look.boxes) { if (b.box.isConnected) (look.open ? b.show : b.cover)(); else look.boxes.delete(b); }
  } });
  const label = () => { all.textContent = look.open ? "Cover all pictures" : "Show all pictures"; };
  label();
  const sum = [[count("picture") + count("svg"), "picture"], [count("video"), "video"], [count("audio"), "sound"]].filter(([n]) => n).map(([n, t]) => `${n} ${t}${n === 1 ? "" : "s"}`);
  main.replaceChildren(...[
    el("a", { class: "backlink", href: "#/" }, "‹ Submissions"),
    el("h1", {}, w.name),
    el("p", { class: "muted" }, `${kindOfWaiting(w)} · ${w.app_id} · sent by ${w.who || "Unnamed account"}${w.handle ? ` (${w.handle})` : ""}, ${new Date(w.created_at * 1000).toLocaleString()}`),
    el("p", { class: "card", id: "look-for" }, el("b", {}, "Only reviewers can see this. "), "Look for spam, illegal content and personal information, in the texts and in the files. ",
      w.accepted ? "This developer has an accepted app, so pictures aren't covered." : "Pictures, videos and sounds are covered, because this developer has no accepted app yet. You can turn it down without opening anything.",
      w.known ? "" : " Nothing from this account was let through before.",
      w.shots.length || files.some((f) => f.inside || ["picture", "svg", "video", "audio"].includes(f.kind)) ? el("span", { class: "row", style: "margin-top:12px" }, all) : ""),
    el("section", { class: "card look" }, el("h2", {}, change ? "What changes" : "Texts"), changed.length ? rows(changed) : el("p", {}, "No text changes."),
      rest.length ? el("details", {}, el("summary", {}, "What stays the same"), rows(rest)) : null),
    w.broken ? el("p", { class: "card warn" }, w.broken) : null,
    w.shots.length ? el("section", { class: "card look", id: "shots" }, el("h2", {}, "Screenshots"), w.shots.map((s, i) => covered({ name: `Screenshot ${i + 1}`, ...s }, `/api/waiting/${id}/shot/${i}`))) : null,
    files.length ? el("section", { class: "card look", id: "app-files" }, el("h2", {}, "The app's files"),
      el("p", { class: "muted" }, [`${now.length} file${now.length === 1 ? "" : "s"}`, ...sum, `${kb(w.size)} together`].join(" · ")),
      el("p", { class: "muted", id: "fetched" }, "Downloaded when this was sent", sub.repo && w.version ? [" from ", el("a", { href: releaseOf(sub, w.version), target: "_blank", rel: "noopener noreferrer" }, `release ${w.version}`)] : "", ". Only exactly this file gets through."),
      w.compared ? el("p", { id: "compared" }, !fresh.length && !changes("removed") ? "All files are the same as in the version in the store."
        : counts(changes, changes("same"), `the version in the store${w.compared.version ? `, ${w.compared.version}` : ""}`)) : null,
      w.not_compared ? el("p", { class: "warn note-box", id: "not-compared" }, "The version in the store couldn't be loaded, so nothing is compared. Reload to try again, or look at it like a new app.") : null,
      closed.length ? el("div", { class: "warn note-box", id: "closed-files" }, el("b", {}, `${closed.length} ${w.compared ? "new or changed " : ""}file${closed.length === 1 ? "" : "s"} can't be shown here: `), closed.slice(0, 20).map((f) => `${f.name} (${kb(f.size)})`).join(", "), closed.length > 20 ? ` and ${closed.length - 20} more` : "") : null,
      w.unlisted ? el("p", { class: "warn note-box", id: "unlisted" }, `${kb(w.unlisted)} in the .xdc belong to none of its files. Something may be hidden there.`) : null,
      fileView(at, files, Boolean(w.compared)), el("div", { class: "row", style: "margin-top:12px" }, test))
      : !w.broken && !w.size ? el("p", { class: "card", id: "same-file" }, "The app's file doesn't change: it stays the one that is in the store or in the open submission.") : null,
    el("div", { class: "row end look-actions" }, no, yes),
  ].filter(Boolean));
}

const releaseOf = (sub, tag) => `https://${sub.forge || "github.com"}/${sub.repo}/releases/tag/${encodeURIComponent(tag)}`;
const kb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(0)} KB` : `${b} B`);
const KINDS = { picture: "picture", svg: "drawing", video: "video", audio: "sound", other: "can't be shown", text: "" };

/** Whether the first look on the page shows pictures right away, and the ones it has. */
let look = { open: false, boxes: new Set() };
/** A picture, video or sound. While it is covered it isn't even loaded. Nothing plays by itself. */
function covered(f, src) {
  const box = el("div", { class: "covered" });
  const what = KINDS[f.kind] || "picture";
  const name = () => el("p", {}, el("b", {}, f.name), ` · ${what}${f.size ? `, ${kb(f.size)}` : ""}`);
  let url = null, wanted = false;
  const cover = () => {
    wanted = false;
    if (url) URL.revokeObjectURL(url);
    url = null;
    box.replaceChildren(name(), el("button", { class: "btn", onclick: async () => { await show(); box.querySelector("button").focus(); } }, `Uncover this ${what}`));
  };
  const show = async () => {
    if (wanted) return;
    wanted = true;
    try {
      const blob = typeof src === "string" ? await load(src) : await src();
      if (!wanted) return; // covered again meanwhile
      url = URL.createObjectURL(blob);
      const media = f.kind === "video" ? el("video", { controls: true, preload: "metadata", src: url }) : f.kind === "audio" ? el("audio", { controls: true, src: url }) : el("img", { src: url, alt: f.name });
      media.addEventListener("error", () => media.replaceWith(el("p", { class: "muted" }, `The browser can't show this ${what}.`)));
      const hide = el("button", { class: "btn", onclick: () => { cover(); box.querySelector("button").focus(); } }, "Cover it again");
      box.replaceChildren(name(), hide, media);
    } catch (e) { wanted = false; failed(e); }
  };
  cover();
  look.boxes.add({ box, show, cover });
  if (look.open) show();
  return box;
}
async function load(src) {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`Couldn't load it (${res.status}).`);
  return res.blob();
}
/** What a file that isn't text starts with. */
function hex(bytes) {
  const out = [];
  for (let i = 0; i < Math.min(bytes.length, 4096); i += 16) {
    const row = [...bytes.slice(i, i + 16)];
    out.push(`${i.toString(16).padStart(6, "0")}  ${row.map((b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(47)}  ${row.map((b) => (b > 31 && b < 127 ? String.fromCharCode(b) : ".")).join("")}`);
  }
  return out.join("\n");
}
const drawing = (text) => new Blob([text], { type: "image/svg+xml" });
const MEDIA = ["picture", "video", "audio"];
/** Every file of a waiting app. Nothing is opened until someone picks it. With `compared`, each says what happened to it
 * since the version in the store, and a text shows its changes line by line. */
function fileView(at, files, compared) {
  const pane = el("div", { class: "editor looking", tabindex: "-1" }, el("p", { class: "muted" }, "Pick a file to look into it."));
  const lines = el("div", { class: "lines" }), diff = differ(lines, ["in the store", "as sent"]);
  const svgOf = (url) => async () => drawing(await (await load(url)).text());
  const media = (f, name, url, kind = f.kind, size = f.size) => covered({ name, kind, size }, kind === "svg" ? svgOf(url) : url);
  /** The same picture, sound or video before and now. What is in the store was looked at already, but stays covered with the rest. */
  const both = (f) => [f.change === "removed" ? null : media(f, compared ? `${f.name}, as sent` : f.name, at(f.name)),
    f.change === "removed" || (f.change === "changed" && [...MEDIA, "svg"].includes(f.before_kind)) ? media(f, `${f.name}, in the store`, at(f.name, "before"), f.before_kind || f.kind, f.before_size ?? f.size) : null].filter(Boolean);
  const show = async (f, btn) => {
    diff.close();
    pane.replaceChildren(el("p", { class: "muted" }, "Loading …")); // never the last file under this one's name
    if (MEDIA.includes(f.kind)) return pane.replaceChildren(...both(f));
    try {
      const gone = f.change === "removed", blob = await load(at(f.name, gone ? "before" : "file"));
      if (btn.getAttribute("aria-current") !== "true") return; // another one was picked meanwhile
      if (f.kind === "other") return pane.replaceChildren(el("p", {}, el("b", {}, f.name), ` can't be shown here (${kb(f.size)}). It starts like this:`), el("pre", { tabindex: "0", role: "region", "aria-label": f.name }, hex(new Uint8Array(await blob.slice(0, 4096).arrayBuffer()))));
      const text = await blob.text();
      const was = f.change === "changed" && ["text", "svg"].includes(f.before_kind) ? await (await load(at(f.name, "before"))).text() : "";
      if (btn.getAttribute("aria-current") !== "true") return;
      const all = [...text.matchAll(/data:(image|video|audio)\/[\w.+-]+(?:;[\w=-]+)*,[A-Za-z0-9+/=%._~!*'()-]*/g)].map((m) => m[0]);
      const inside = was ? all.filter((d) => !was.includes(d)) : all; // the others are in the store already
      const noted = f.inside && (inside.length || all.length < f.inside), many = was ? inside.length || f.inside : f.inside;
      pane.replaceChildren(...[
        ...(f.kind === "svg" ? both(f) : []),
        noted ? el("p", { class: "warn note-box" }, `${many} ${was && inside.length ? "new " : ""}picture${many === 1 ? " or sound is" : "s or sounds are"} written into this file.${all.length < f.inside ? " Some of them can't be shown here." : ""}`) : null,
        ...inside.slice(0, 200).map((d, i) => covered({ name: `Number ${i + 1}`, kind: { image: "picture", video: "video", audio: "audio" }[d.slice(5, 10)], size: d.length }, () => fromData(d))),
        compared ? lines : el("pre", { tabindex: "0", role: "region", "aria-label": f.name }, text)].filter(Boolean));
      if (compared) { lines.replaceChildren(); await diff.show(f.name, gone ? text : f.change === "same" ? text : was, gone ? "" : text); }
    } catch (e) { if (btn.getAttribute("aria-current") === "true") pane.replaceChildren(el("p", { class: "warn", role: "alert" }, e.message)); }
  };
  const note = (f) => [f.inside ? `${f.inside} inside` : "", KINDS[f.kind]].filter(Boolean).join(" · ");
  const tree = compared ? fileTree(files.map((f) => ({ ...f, kind: f.change, note: note(f) })), (f, b) => show(files.find((x) => x.name === f.name && x.change === f.change), b)) : null;
  const list = tree ? tree.list : el("div", { class: "files", role: "group", "aria-label": "Files" }, files.map((f) => {
    const b = el("button", { "data-file": f.name, onclick: () => show(f, b) }, el("span", {}, f.name),
      el("small", {}, [note(f), kb(f.size)].filter(Boolean).join(" · ")));
    return b;
  }));
  const pictures = files.filter((f) => (f.kind === "picture" || f.kind === "svg") && f.change !== "same");
  if (pictures.length > 1) {
    const b = el("button", { id: "all-pictures", onclick: () => {
      diff.close();
      pane.replaceChildren(...pictures.flatMap(both));
    } }, el("span", {}, compared ? "All changed pictures" : "All pictures"), el("small", {}, String(pictures.length)));
    list.prepend(b);
  }
  return el("div", {}, tree?.only, fileBrowser(list, pane));
}
function fromData(d) {
  const [head, body] = [d.slice(5, d.indexOf(",")), d.slice(d.indexOf(",") + 1)];
  const text = head.endsWith(";base64") ? atob(decodeURIComponent(body)) : decodeURIComponent(body);
  return new Blob([Uint8Array.from(text, (c) => c.charCodeAt(0))], { type: head.split(";")[0] });
}

// ---------- one pull request ----------
const LEVEL_ORDER = { error: 0, warn: 1, info: 2 };

async function showPr(n) {
  main.replaceChildren(el("p", { class: "muted" }, "Loading the review bundle…"));
  const data = await api(`/api/submissions/${n}`);
  const { pr } = data;
  const head = el("div", { class: "pr-head" },
    el("div", {},
      el("h1", {}, `#${pr.number} ${pr.title}`),
      el("div", { class: "muted" }, `by ${pr.author} · `, el("a", { href: pr.url, target: "_blank", rel: "noopener" }, "open on the forge"),
        ` · commit `, el("code", {}, pr.head_sha.slice(0, 12)), ` · ${pr.state}`)));
  if (!data.bundle) {
    main.replaceChildren(head, el("p", { class: "card" }, "The automatic checks haven't finished for this commit yet. Reload in a few minutes."));
    return;
  }
  const unreviewed = data.unreviewed || [];
  const allOk = data.apps.length && data.apps.every((a) => a.report.ok) && !unreviewed.length && !pr.other_base;
  const picks = new Map(); // app id -> ordered list of approved screenshot files
  const pages = new Map(); // app id -> the store page editor's state
  const badges = new Map(); // app id -> the Polished checklist's state
  const approve = el("button", { class: "btn primary", disabled: !allOk || pr.state !== "open", onclick: async () => {
    const shots = Object.fromEntries([...picks].map(([id, list]) => [id, [...list]]));
    const count = Object.values(shots).flat().length;
    const listing = {}, edited = [], open = [];
    const polished = Object.fromEntries([...badges].filter(([, b]) => b.answers.size).map(([id, b]) => [id, Object.fromEntries(b.answers)]));
    for (const [id, page] of pages) {
      const changes = pageChanges(page);
      if (changes) { listing[id] = changes; edited.push(id); }
      const errs = pageErrors(page);
      if (errs.length) return toast(`Fix the store page of ${id} first: ${errs[0]}`);
      open.push(...pageTodo(page, picks).filter((t) => !t.done).map((t) => `${id}: ${t.text}`));
    }
    const text = `This merges #${pr.number} into the store and adds ${count} screenshot(s)${edited.length ? `, with your edits to the store page of ${edited.join(", ")}` : ""}. The store updates on its next build.`
      + [...badges.values()].map((b) => (b.answers.size ? `\n\n${badgeOutcome(b)}` : "")).join("")
      + (open.length ? `\n\nNot done yet on the store page: ${open.join("; ")}.` : "");
    const note = await ask(open.length ? "Approve with an unfinished store page?" : "Approve and merge?", text, { ok: open.length ? "Approve anyway" : "Approve and merge" });
    if (note === null) return;
    approve.disabled = true;
    try {
      const r = await api(`/api/submissions/${n}/approve`, { head_sha: pr.head_sha, bundle_id: data.bundle_id, screenshots: shots, listing, polished, note });
      for (const b of badges.values()) { b.answers.clear(); b.save(); }
      toast(r.problems.length ? `Merged, but: ${r.problems.join("; ")}` : "Approved and merged.");
      await showPr(n);
      focusTitle();
    } catch (e) { failed(e); approve.disabled = false; }
  } }, "Approve and merge");
  const changes = el("button", { class: "btn danger", disabled: pr.state !== "open", onclick: async () => {
    const note = await ask("Request changes", "This posts your note as a comment on the pull request.", { placeholder: "What should change?", required: true, ok: "Post" });
    if (!note) return;
    try { await api(`/api/submissions/${n}/request-changes`, { head_sha: pr.head_sha, note }); toast("Comment posted."); await showPr(n); focusTitle(); }
    catch (e) { failed(e); }
  } }, "Request changes");
  head.append(el("div", { class: "row pr-actions" }, changes, approve));

  const sections = data.apps.map((app) => appSection(n, app, picks, pages, badges));
  const hist = data.decisions.length ? el("div", { class: "card" }, el("h3", {}, "History"),
    data.decisions.map((d) => el("div", {}, `${new Date(d.at * 1000).toLocaleString()}: ${d.by} ${d.decision === "approve" ? "approved" : "requested changes"} ${d.app_id} at ${d.head_sha.slice(0, 12)}${d.note ? `: ${d.note}` : ""}`))) : null;
  const notes = [];
  if (pr.other_base) notes.push(el("p", { class: "card warn", id: "other-base" }, `This pull request goes to the branch ${pr.other_base}, not to the store's, so the changes shown here aren't everything it would bring along. It can't be approved; the developer has to change its base branch.`));
  if (unreviewed.length) notes.push(el("p", { class: "card warn", id: "unreviewed" }, `This pull request also changes, removes or renames files that are not part of the app${data.apps.length === 1 ? "" : "s"} below: ${unreviewed.join(", ")}. It can't be approved here; it needs a normal code review on the forge.`));
  if (!data.apps.every((a) => a.report.ok)) notes.push(el("p", { class: "card warn" }, "The automatic checks found problems, so this can't be approved yet. The developer can fix them by pushing to the pull request."));
  main.replaceChildren(head, ...notes, ...sections, hist || "");
}

/** An xdcget import whose provenance the checks confirmed (an error on the "imported" marker means it came from any other pull request). */
const isImport = (report) => (report.submission || {}).imported === "xdcget" && !(report.findings || []).some((f) => f.code === "imported" && f.level === "error");

function appSection(n, app, picks, pages, badges) {
  // `listing`: a new version of a hand-picked app. Its file holds only the version, so there is no page to edit here.
  const r = app.report, sub = { ...r.listing, ...r.submission };
  const ch = app.changes && app.changes.from ? app.changes : null;
  const listing = r.listing_changes || [];
  const imported = isImport(r);
  const tabs = [...(ch || listing.length ? [["changes", "Changes"]] : []), ...(imported ? [["store", "Store page"]] : []), ["checks", "Checks"], ["ai", "AI report"],
    ["test", "Test"], ["shots", "Screenshots"], ...(imported || r.listing ? [] : [["store", "Store page"]]), ["polished", "Polished"], ["code", "Code"]];
  const body = el("div", { role: "tabpanel", id: `panel-${app.id}` });
  const bar = el("div", { class: "tabs", role: "tablist", "aria-label": `Review of ${sub.name || app.id}` });
  tabKeys(bar);
  const views = {};
  const open = (key) => {
    for (const b of bar.children) {
      b.setAttribute("aria-selected", String(b.dataset.key === key));
      b.tabIndex = b.dataset.key === key ? 0 : -1;
    }
    body.setAttribute("aria-labelledby", `tab-${app.id}-${key}`);
    if (key === "test") page.tested = true;
    // the store page shows the current screenshot picks and checklist, so it is drawn fresh each time
    if (!views[key] || key === "store") views[key] = render[key]();
    body.replaceChildren(views[key]);
  };
  for (const [key, label] of tabs) bar.append(el("button", { role: "tab", "data-key": key, id: `tab-${app.id}-${key}`, "aria-controls": `panel-${app.id}`, onclick: () => open(key) }, label));
  const render = {
    checks: () => checksView(r),
    ai: () => aiView(app.ai, sub),
    test: () => emulatorView(app),
    shots: () => shotsView(n, app, picks),
    code: () => codeView((name) => `/api/submissions/${n}/${app.id}/file/${name.split("/").map(encodeURIComponent).join("/")}`, app.report.files || []),
    changes: () => el("div", {}, listingView(listing), ch ? changesView(n, app, ch) : ""),
    store: () => storeView(n, app, page, picks),
    polished: () => polishedView(badges.get(app.id)),
  };
  // build the screenshot picks right away so Approve sends the defaults even if the tab is never opened
  defaultPicks(app, picks);
  if (!pages.has(app.id)) pages.set(app.id, newPage(app));
  const page = pages.get(app.id);
  if (!badges.has(app.id)) badges.set(app.id, newBadge(app));
  const s = el("section", { class: "card", style: "margin-bottom:16px" },
    el("div", { class: "row" },
      el("h2", { style: "margin:0" }, sub.name || r.manifest?.name || app.id),
      el("span", { class: `badge ${r.ok ? "ok" : "error"}` }, r.ok ? "checks passed" : "checks failed"),
      ch ? el("span", { class: "badge update" }, `update ${ch.from.version || ch.from.sha256.slice(0, 8)} → ${ch.to.version || ch.to.sha256.slice(0, 8)}`) : null,
      app.ai?.risk ? el("span", { class: `badge ${app.ai.risk}` }, `AI risk: ${app.ai.risk}`) : null,
      imported ? el("span", { class: "badge import" }, "imported from xdcget") : null,
      el("span", { class: "muted mono" }, `catalog/${app.id}.json`)),
    bar, body);
  open(ch || listing.length ? "changes" : imported ? "store" : "checks");
  return s;
}

function checksView(r) {
  const sub = { ...r.listing, ...r.submission };
  const findings = [...(r.findings || [])].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const apis = Object.entries(r.apis || {}).filter(([, f]) => f.length).map(([k, f]) => `${k} (${f.slice(0, 3).join(", ")}${f.length > 3 ? ", …" : ""})`);
  return el("div", { class: "grid2" },
    el("div", {},
      el("h3", {}, "Findings"),
      findings.length ? el("ul", { class: "findings" }, findings.map((f) => el("li", {},
        el("span", {}, el("span", { class: `badge ${f.level}` }, f.level)),
        el("div", {}, f.text, f.where ? el("div", { class: "where mono" }, f.where.join(", ")) : null)))) : el("p", { class: "muted" }, "Nothing found."),
      el("h3", { style: "margin-top:16px" }, "webxdc APIs used"),
      el("p", { class: "mono" }, apis.length ? apis.join("; ") : "none"),
      el("p", {}, "Claimed: ", el("b", {}, (r.claimed || []).join(", ") || "nothing"), " · Detected: ", el("b", {}, (r.detected || []).join(", ") || "nothing"))),
    el("div", {},
      el("h3", {}, "Submission"),
      el("table", { class: "kv" }, Object.entries({
        Source: sub.repo ? `${sub.forge || "github.com"}/${sub.repo}${sub.asset ? ` (${sub.asset})` : ""}` : sub.upload ? "uploaded file" : sub.xdc_url,
        "Source code": sub.source_code_url || r.manifest?.source_code_url,
        Version: r.version, Size: r.size ? `${(r.size / 1024).toFixed(0)} KB` : null,
        Subtitle: sub.subtitle, Description: sub.description, "Before you start": sub.before_you_start, Category: sub.category,
        Tags: (sub.tags || []).join(", "), Behaviour: (sub.behaviour || []).join(", "), License: sub.license,
        Donate: sub.donate, "Note to reviewers": sub.contact_note,
      }).filter(([, v]) => v).map(([k, v]) => el("tr", {}, el("th", { scope: "row" }, k), el("td", {}, String(v)))))));
}

function aiView(ai, sub) {
  if (!ai || ai.skipped) return el("p", { class: "muted" }, ai?.skipped || "No AI report.");
  const s = ai.suggested || {};
  const diff = (a, b) => JSON.stringify([...(a || [])].sort()) !== JSON.stringify([...(b || [])].sort());
  return el("div", {},
    el("p", {}, el("span", { class: `badge ${ai.risk}` }, `risk: ${ai.risk}`), " ", ai.summary || ""),
    ai.matches_description === false ? el("p", { class: "warn" }, "The AI thinks the app doesn't match its description.") : null,
    el("h3", {}, "Findings"),
    (ai.findings || []).length ? el("ul", { class: "findings" }, ai.findings.map((f) => el("li", {},
      el("span", {}, el("span", { class: `badge ${f.severity}` }, f.severity)),
      el("div", {}, el("b", {}, f.what || ""), f.why ? el("div", {}, f.why) : null, f.file ? el("div", { class: "where mono" }, `${f.file}${f.line ? `:${f.line}` : ""}`) : null)))) : el("p", { class: "muted" }, "None."),
    el("h3", { style: "margin-top:16px" }, "Suggestions"),
    el("table", { class: "kv" },
      el("tr", {}, el("th", { scope: "row" }, "Category"), el("td", {}, `${s.category || "-"}${s.category && s.category !== sub.category ? ` (submitted: ${sub.category})` : ""}`)),
      el("tr", {}, el("th", { scope: "row" }, "Behaviour"), el("td", {}, `${(s.behaviour || []).join(", ") || "-"}${diff(s.behaviour, sub.behaviour) ? ` (submitted: ${(sub.behaviour || []).join(", ") || "none"})` : ""}`)),
      el("tr", {}, el("th", { scope: "row" }, "Tags"), el("td", {}, (s.tags || []).join(", ") || "-"))),
    ai.notes ? el("p", {}, ai.notes) : null,
    el("p", { class: "muted" }, `${ai.provider} / ${ai.model}${ai.not_included?.length ? ` · not read (too big): ${ai.not_included.join(", ")}` : ""}`));
}

// ---------- store page: the reviewer rewrites the listing before approving ----------
// Submitters write their own store page; apps from the xdcget import come with a one-line description,
// so the reviewer writes it here (with the AI's draft at hand). Edits go with Approve and land in the
// merged catalog file. Only these fields can be edited; the server checks them again.
const LISTING = ["name", "subtitle", "description", "category", "tags", "behaviour", "license"];

function newPage(app) {
  const sub = app.report.submission || {};
  const values = Object.fromEntries(LISTING.map((k) => [k, Array.isArray(sub[k]) ? [...sub[k]] : sub[k] ?? (k === "tags" || k === "behaviour" ? [] : "")]));
  return { app, sub, values, ok: new Set(), tested: false, imported: isImport(app.report) };
}

const same = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a ?? "") === JSON.stringify(Array.isArray(b) ? [...b].sort() : b ?? "");

/** The edited fields, or null when the page is as submitted. */
function pageChanges(page) {
  const out = {};
  for (const k of LISTING) {
    const v = page.values[k], before = page.sub[k] ?? (k === "tags" || k === "behaviour" ? [] : "");
    if (!same(v, before)) out[k] = typeof v === "string" ? v.trim() : v;
  }
  return Object.keys(out).length ? out : null;
}

function pageErrors(page) {
  const sub = { ...page.sub };
  for (const k of LISTING) {
    const v = page.values[k];
    if (v === "" || (Array.isArray(v) && !v.length)) delete sub[k]; else sub[k] = typeof v === "string" ? v.trim() : v;
  }
  return validate(sub, page.app.id).filter((e) => LISTING.some((k) => e.includes(`"${k}"`)));
}

/** What an imported app's page still needs. A field counts as done once edited or marked as fine. */
function pageTodo(page, picks) {
  if (!page.imported) return [];
  const done = (k) => page.ok.has(k) || !same(page.values[k], page.sub[k] ?? (k === "behaviour" ? [] : ""));
  return [
    { key: "subtitle", text: "subtitle written", done: done("subtitle") },
    { key: "description", text: "description written", done: done("description") && page.values.description.trim().length >= 80 },
    { key: "category", text: "category checked", done: done("category") },
    { key: "behaviour", text: "chat behaviours picked", done: page.values.behaviour.length > 0 && done("behaviour") },
    { key: "shots", text: "screenshots picked", done: (picks.get(page.app.id) || []).length > 0 },
    { key: "license", text: "licence checked", done: done("license") && !!page.values.license.trim() },
    { key: "test", text: "tried in the Test tab", done: page.tested },
  ];
}

function storeView(n, app, page, picks) {
  const v = page.values, ai = app.ai && !app.ai.skipped ? app.ai.suggested || {} : {};
  const r = app.report;
  const root = el("div", { class: "store-edit" });
  const errBox = el("div", { class: "errs", role: "alert" });
  const todoBox = el("ul", { class: "todo" });
  const preview = el("div", { class: "preview", role: "region", "aria-label": "Store page preview" });
  let shownErrs = "";
  const refresh = () => {
    const errs = pageErrors(page);
    // only when the problems change, or screen readers would read them out at every key
    if (errs.join("\n") !== shownErrs) {
      shownErrs = errs.join("\n");
      errBox.replaceChildren(...errs.map((e, i) => el("p", { class: "warn", id: `err-${app.id}-${i}` }, e)));
      for (const k of LISTING) {
        const input = $(`#f-${CSS.escape(app.id)}-${k}`, root);
        const at = errs.findIndex((e) => e.includes(`"${k}"`));
        if (at < 0) { input?.removeAttribute("aria-invalid"); input?.removeAttribute("aria-describedby"); }
        else { input?.setAttribute("aria-invalid", "true"); input?.setAttribute("aria-describedby", `err-${app.id}-${at}`); }
      }
    }
    todoBox.replaceChildren(...pageTodo(page, picks).map((t) => el("li", { class: t.done ? "done" : "" }, el("span", { class: "tick", "aria-hidden": "true" }, t.done ? "✓" : "○"), t.text, el("span", { class: "visually-hidden" }, t.done ? " (done)" : " (to do)"))));
    preview.replaceChildren(...storePreview(n, app, page, picks));
    for (const [k, b] of okButtons) b.setAttribute("aria-pressed", String(page.ok.has(k)));
  };
  const set = (k, value) => { v[k] = value; refresh(); };
  const okButtons = new Map();
  const okButton = (k, label) => {
    if (!page.imported) return null;
    const b = el("button", { class: "chip ok-toggle", type: "button", title: "Mark as reviewed without changing it", "aria-label": `Looks good: ${label}`,
      onclick: () => { page.ok.has(k) ? page.ok.delete(k) : page.ok.add(k); refresh(); } }, "Looks good");
    okButtons.set(k, b);
    return b;
  };
  const counter = (k, max) => {
    const c = el("small", { class: "muted count" });
    const upd = () => { c.textContent = `${v[k].length} / ${max}`; c.classList.toggle("over", v[k].length > max); };
    upd();
    return [c, upd];
  };
  const suggestion = (k, label, show, apply) => {
    const has = Array.isArray(ai[k]) ? ai[k].length : ai[k];
    if (!has || same(ai[k], v[k])) return null;
    return el("div", { class: "suggest" }, el("span", { class: "muted" }, `AI ${label}: `), el("span", { class: k === "description" ? "pre" : "" }, show(ai[k])),
      el("button", { class: "link", type: "button", "aria-label": `Use this ${label}`, onclick: () => { apply(ai[k]); views(k); } }, "Use this"));
  };
  // redraw the form after "Use this" so inputs and suggestions show the new value
  // and put the focus on the field that changed
  const views = (k) => {
    const fresh = storeView(n, app, page, picks);
    root.replaceWith(fresh);
    const f = $(`#f-${CSS.escape(app.id)}-${k}`, fresh);
    (f.matches("input, select, textarea") ? f : $("input", f)).focus({ preventScroll: true });
  };

  const field = (k, label, input, extra = []) => {
    const id = `f-${app.id}-${k}`, many = input.localName === "div"; // a group of checkboxes
    if (many) for (const [a, x] of [["id", id], ["role", "group"], ["aria-labelledby", `${id}-label`]]) input.setAttribute(a, x);
    return el("div", { class: "field" },
      el("div", { class: "row between" }, el("label", many ? { id: `${id}-label` } : { for: id }, label), el("div", { class: "row" }, ...extra, okButton(k, label))), input);
  };

  const license = el("input", { id: `f-${app.id}-license`, value: v.license, placeholder: "SPDX id, for example MIT", spellcheck: "false",
    oninput: (e) => set("license", e.target.value) });
  const licenseFiles = (r.findings || []).filter((f) => f.code === "license-file").map((f) => el("p", { class: f.level === "error" ? "warn" : "muted" }, f.text));
  const name = el("input", { id: `f-${app.id}-name`, value: v.name, maxlength: String(LIMITS.name + 20), oninput: (e) => set("name", e.target.value) });
  const [subCount, subUpd] = counter("subtitle", LIMITS.subtitle);
  const subtitle = el("input", { id: `f-${app.id}-subtitle`, value: v.subtitle, oninput: (e) => { set("subtitle", e.target.value); subUpd(); } });
  const [descCount, descUpd] = counter("description", LIMITS.description);
  const desc = el("textarea", { id: `f-${app.id}-description`, rows: "9", oninput: (e) => { set("description", e.target.value); descUpd(); } });
  desc.value = v.description;
  const cat = el("select", { id: `f-${app.id}-category`, onchange: (e) => { set("category", e.target.value); views("category"); } },
    !CATEGORIES[v.category] ? el("option", { value: "", selected: true }, "Pick one") : null,
    Object.entries(CATEGORIES).map(([id, label]) => el("option", { value: id, selected: id === v.category }, label)));

  const toggle = (k, id, max) => (e) => {
    const list = v[k];
    if (e.target.checked) { if (list.length >= max) { e.target.checked = false; return toast(`At most ${max}.`); } list.push(id); }
    else list.splice(list.indexOf(id), 1);
    refresh();
  };
  const groups = BEHAVIOUR_GROUPS[v.category === "game" ? "game" : "app"];
  const shown = new Set(groups.flatMap(([, ids]) => ids));
  const extraB = v.behaviour.filter((b) => !shown.has(b)); // picked earlier under the other kind
  const behaviour = el("div", { class: "behaviours" },
    [...groups, ...(extraB.length ? [["Also picked", extraB]] : [])].map(([title, ids]) => el("fieldset", {}, el("legend", {}, title),
      ids.map((id) => el("label", { class: "check", title: BEHAVIOURS[id][1] },
        el("input", { type: "checkbox", checked: v.behaviour.includes(id), onchange: toggle("behaviour", id, 6) }),
        el("span", {}, el("b", {}, BEHAVIOURS[id][0]), el("small", { class: "muted" }, BEHAVIOURS[id][1])))))));
  const tagIds = [...TOPICS, ...Object.keys(CATEGORIES)].filter((t) => t !== v.category);
  const tags = el("div", { class: "tags" }, tagIds.map((t) => el("label", { class: "check chip" },
    el("input", { type: "checkbox", checked: v.tags.includes(t), onchange: toggle("tags", t, LIMITS.tags) }), CATEGORIES[t] || t)));

  const detected = (r.detected || []).length ? el("p", { class: "muted" }, "Detected in the code: ", (r.detected || []).map((b) => BEHAVIOURS[b]?.[0] || b).join(", ")) : null;
  const intro = page.imported
    ? el("div", { class: "card import-note" },
        el("b", {}, "Imported from the webxdc.org collection."),
        el("p", { class: "muted" }, "The developer didn't write this page: it is xdcget's one-line description plus our earlier picks. Make it a page worth showing before approving."),
        todoBox)
    : el("p", { class: "muted" }, "The store page as the developer wrote it. Edits here go with the approval, in the merged file.");

  root.append(intro,
    el("div", { class: "store-grid" },
      el("div", { class: "stack" },
        field("name", "Name", name),
        field("subtitle", "Subtitle", subtitle, [subCount]),
        suggestion("subtitle", "subtitle", (x) => x, (x) => { v.subtitle = x.slice(0, LIMITS.subtitle); }),
        field("description", "Description", desc, [descCount]),
        suggestion("description", "description", (x) => x, (x) => { v.description = x.slice(0, LIMITS.description); }),
        field("category", "Category", cat),
        suggestion("category", "category", (x) => CATEGORIES[x] || x, (x) => { if (CATEGORIES[x]) v.category = x; }),
        field("behaviour", "In the chat", behaviour),
        detected,
        suggestion("behaviour", "behaviours", (x) => x.map((b) => BEHAVIOURS[b]?.[0] || b).join(", "), (x) => { v.behaviour = x.filter((b) => b in BEHAVIOURS).slice(0, 6); }),
        field("tags", "Tags", tags),
        field("license", "Licence", license),
        licenseFiles,
        errBox),
      el("div", {}, el("h3", {}, "Preview"), preview)));
  refresh();
  return root;
}

function behaviourChip(id) {
  const [d, color] = BEHAVIOUR_ICONS[id] || [];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d || "");
  p.setAttribute("fill", color || "currentColor");
  svg.append(p);
  return el("span", { class: "bchip" }, svg, BEHAVIOURS[id]?.[0] || id);
}

function storePreview(n, app, page, picks) {
  const v = page.values, sub = page.sub;
  const icon = app.report.icon
    ? el("img", { class: "app-icon", src: `/api/submissions/${n}/${app.id}/icon`, alt: "" })
    : el("div", { class: "app-icon blank" }, (v.name || app.id).slice(0, 1).toUpperCase());
  const shots = (picks.get(app.id) || []).map((f) => el("img", { src: `/api/submissions/${n}/${app.id}/shot/${encodeURIComponent(f)}`, alt: "", loading: "lazy" }));
  return [
    el("div", { class: "phone" },
      el("div", { class: "row app-head" }, icon,
        el("div", {}, el("div", { class: "app-name" }, v.name || app.report.manifest?.name || app.id),
          el("div", { class: "muted" }, v.subtitle || "No subtitle"),
          el("div", { class: "muted small" }, [sub.author, CATEGORIES[v.category]].filter(Boolean).join(" · ")))),
      v.behaviour.length ? el("div", { class: "row bchips" }, v.behaviour.map(behaviourChip)) : null,
      el("div", { class: "pshots", role: "group", tabindex: "0", "aria-label": "Screenshots" }, shots.length ? shots : el("p", { class: "muted small" }, "No screenshots picked.")),
      el("div", { class: "pdesc" }, v.description.split(/\n\s*\n/).filter((p) => p.trim()).map((p) => el("p", {}, p.trim()))),
      v.tags.length ? el("div", { class: "row" }, v.tags.map((t) => el("span", { class: "chip" }, CATEGORIES[t] || t))) : null),
  ];
}

// ---------- Polished: the badge's checklist ----------
// The criteria come from site/polished.json. The automatic checks are filled in, the reviewer answers the rest.
// The answers go with Approve, which writes the record polished/<app id>.json. Without any answer nothing is
// written, so an update keeps the badge it has.
const SECTIONS = (await fetch("/static/polished.json").then((r) => r.json())).sections;
const ANSWERS = [["reviewer", "Met"], ["no", "Not met"], ["skip", "Doesn't apply"]];
const GUIDE = "https://github.com/experintellia/miniapps.chat/blob/main/docs/REVIEWING.md";

/** The answers are also kept in this browser, for this exact .xdc: testing takes a while, and new check results need a reload. */
function newBadge(app) {
  const checks = app.polished || {};
  const sub = { ...app.report.listing, ...app.report.submission };
  const key = `polished ${app.report.sha256} ${sub.before_you_start || ""}`;
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* starts empty */ }
  const known = new Set(SECTIONS.flatMap((s) => s.items.map((i) => i.id)));
  return { id: app.id, name: sub.name || app.report.manifest?.name || app.id, results: checks.results || {}, problem: checks.problem,
    errors: checks.errors || [], previous: checks.previous, listed: checks.listed, ran: Boolean(app.polished),
    answers: new Map(Object.entries(kept).filter(([id]) => known.has(id))),
    save() {
      try { this.answers.size ? localStorage.setItem(key, JSON.stringify(Object.fromEntries(this.answers))) : localStorage.removeItem(key); } catch { /* only until the page closes */ }
    } };
}

/** The titles of the required criteria that aren't met, and of those still open (the same rule as server/src/polished.rs). */
function unmet(answer) {
  const out = { no: [], open: [] };
  for (const s of SECTIONS) if (!s.bonus) for (const i of s.items) {
    const a = answer(i.id);
    if (a === "no") out.no.push(i.title); else if (!a) out.open.push(i.title);
  }
  return out;
}
const answerOf = (badge, id) => badge.answers.get(id) || badge.results[id]?.answer || null;
const hasBadge = (badge) => {
  if (!badge.previous?.checks) return false;
  const { no, open } = unmet((id) => badge.previous.checks[id]);
  return !no.length && !open.length;
};

/** One sentence: what approving does to the badge. */
function badgeOutcome(badge) {
  const { no, open } = unmet((id) => answerOf(badge, id)), had = hasBadge(badge);
  if (!badge.answers.size) return had ? `${badge.name} keeps its Polished badge.` : "No checklist is saved, because you haven't answered anything here.";
  if (!no.length && !open.length) return `${badge.name} ${had ? "keeps its" : "gets the"} Polished badge.`;
  const why = [no.length && `${no.length} not met`, open.length && `${open.length} not answered`].filter(Boolean).join(", ");
  return `${badge.name} ${had ? "loses its" : "doesn't get the"} Polished badge: ${why}.`;
}

function polishedView(badge) {
  const status = el("p", { class: "polished-status", role: "status" });
  const clear = el("button", { class: "link", type: "button", onclick: () => { badge.answers.clear(); refresh(); $("button", rows[0].buttons).focus(); } }, "Clear my answers");
  const rows = [];
  const refresh = () => {
    badge.save();
    const text = badgeOutcome(badge);
    if (status.textContent !== text) status.textContent = text; // or screen readers would repeat it at every answer
    clear.hidden = !badge.answers.size;
    for (const r of rows) {
      const a = answerOf(badge, r.id);
      r.mark.textContent = { auto: "✓", reviewer: "✓", skip: "–", no: "✗" }[a] || "○";
      r.mark.className = `mark ${{ auto: "met", reviewer: "met", no: "unmet" }[a] || ""}`;
      for (const b of r.buttons.children) b.setAttribute("aria-pressed", String(badge.answers.get(r.id) === b.dataset.answer));
    }
  };
  const row = (i, section) => {
    const auto = badge.results[i.id];
    const mark = el("span", { "aria-hidden": "true" });
    const buttons = el("div", { class: "row answers", role: "group", "aria-label": i.title }, ANSWERS
      .filter(([a]) => a !== "skip" || i.may_skip || section.bonus)
      .map(([a, label]) => el("button", { class: "chip", type: "button", "data-answer": a, onclick: () => {
        if (badge.answers.get(i.id) === a) badge.answers.delete(i.id); else badge.answers.set(i.id, a);
        refresh();
      } }, label)));
    rows.push({ id: i.id, mark, buttons });
    return el("li", { "data-criterion": i.id }, mark,
      el("div", {}, el("b", {}, i.title), el("div", { class: "muted" }, i.text),
        auto ? el("div", { class: `auto ${auto.answer === "no" ? "warn" : ""}` },
          `Automatic check: ${{ auto: "passed", no: "not met" }[auto.answer] || "please look"}, ${auto.why}`) : null),
      buttons);
  };
  const had = badge.previous ? el("p", { class: "muted" }, `The last checklist is from ${badge.previous.reviewed}${badge.previous.version ? `, version ${badge.previous.version}` : ""}. `
    + "You only need to answer here to review the app again: then this checklist, which starts over, replaces the old one.") : null;
  const notes = [
    !badge.ran && "The automatic checks for Polished didn't run for this commit, so those points are open too.",
    badge.problem && `The automatic checks stopped: ${badge.problem}`,
    badge.errors.length && `Errors on the console: ${badge.errors.slice(0, 5).join("; ")}`,
    badge.listed && `In the public results (reviews.json) this app is listed as "${badge.listed}". Approving doesn't change that.`,
  ].filter(Boolean);
  const root = el("div", { class: "polished" },
    el("p", { class: "muted" }, "Optional: an app doesn't need the badge to be approved. Use the app in the Test tab with two members first. ",
      el("a", { href: GUIDE, target: "_blank", rel: "noopener" }, "How to test")),
    had, notes.map((t) => el("p", { class: "warn" }, t)),
    el("div", { class: "row between" }, status, clear),
    SECTIONS.map((s) => [el("h3", {}, s.title, s.bonus ? el("span", { class: "muted" }, " (never required)") : null),
      s.examples ? el("details", {}, el("summary", {}, "What to expect from which app"),
        el("table", { class: "kv" }, s.examples.map(([kind, expected]) => el("tr", {}, el("th", { scope: "row" }, kind), el("td", {}, expected))))) : null,
      el("ul", { class: "criteria" }, s.items.map((i) => row(i, s)))]).flat());
  refresh();
  return root;
}

// ---------- emulator: several chat members side by side ----------
function emulatorView(app) {
  const wrap = el("div", { class: "emu", role: "group", tabindex: "0", "aria-label": "Chat members" }); // scrolls sideways
  const log = el("div", { class: "log", role: "log", tabindex: "0", "aria-label": "Event log" });
  let chat;
  const start = (members) => { chat?.stop(); chat = new Chat(app, members, wrap, log); };
  const count = el("select", { "aria-label": "Chat members", onchange: () => start(Number(count.value)) },
    [2, 3, 4].map((k) => el("option", { value: k }, `${k} members`)));
  const view = el("div", {},
    el("p", { class: "muted" }, `Each frame is one chat member running the app in a sandbox. Updates and realtime data go between them like in a chat. ${app.sandbox_origin
      ? "Each member has its own storage, which stays when you reopen the app and is cleared on Reset."
      : "Storage is in memory: it resets when you reopen the app or press Reset, and IndexedDB isn't available."}`),
    el("div", { class: "row", style: "margin-bottom:10px" }, count,
      el("button", { class: "btn", onclick: () => start(Number(count.value)) }, "Reset"),
      el("button", { class: "btn", onclick: () => chat.reopen() }, "Reopen app"),
      el("button", { class: "btn", onclick: (e) => {
        chat.offline = !chat.offline;
        if (!chat.offline) chat.flush();
        e.target.textContent = chat.offline ? "Go online (deliver queued updates)" : "Go offline";
        chat.write(chat.offline ? "offline: updates are held back" : "online again");
      } }, "Go offline")),
    wrap, log);
  start(2);
  return view;
}

class Chat {
  constructor(app, members, wrap, log) {
    this.updates = []; this.serial = 0; this.log = log; this.offline = false; this.queue = [];
    this.frames = []; this.listening = new Set(); this.realtime = new Set();
    // with a sandbox domain every member gets its own origin; a new random label per chat clears storage
    const label = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, "0")).join("");
    this.origins = Array.from({ length: members }, (_, i) => app.sandbox_origin ? app.sandbox_origin.replace("{label}", `${label}-${i}`) : null);
    this.onmsg = (e) => this.handle(e);
    window.addEventListener("message", this.onmsg);
    log.replaceChildren();
    wrap.replaceChildren(...Array.from({ length: members }, (_, i) => {
      const f = el("iframe", { sandbox: `allow-scripts allow-forms allow-modals allow-pointer-lock${this.origins[i] ? " allow-same-origin" : ""}`,
        src: `${this.origins[i] || ""}${app.sandbox}/${i}/index.html`, title: `${["Alice", "Bob", "Carol", "Dave"][i]} (member ${i + 1})` });
      this.frames.push(f);
      return el("div", { class: "peer" }, el("h4", {}, ["Alice", "Bob", "Carol", "Dave"][i]), f);
    }));
  }
  /** Close and open the app in every member, like leaving the chat and coming back; the updates stay. */
  reopen() {
    this.listening.clear(); this.realtime.clear();
    for (const f of this.frames) f.src = f.src;
    this.write("app reopened in every member");
  }
  stop() { window.removeEventListener("message", this.onmsg); }
  write(text) { this.log.prepend(el("div", {}, `${new Date().toLocaleTimeString()} ${text}`)); }
  send(i, msg) { this.frames[i].contentWindow?.postMessage({ __xdcemu: 1, ...msg }, this.origins[i] || "*"); }
  flush() { for (const q of this.queue.splice(0)) this.deliver(q); }
  deliver(u) { for (const i of this.listening) this.send(i, { type: "update", update: u }); }
  handle(e) {
    const i = this.frames.findIndex((f) => f.contentWindow === e.source);
    if (i < 0 || (this.origins[i] && e.origin !== this.origins[i]) || !e.data?.__xdcemu) return;
    const d = e.data, who = ["Alice", "Bob", "Carol", "Dave"][i];
    if (d.type === "listen") {
      this.listening.add(i);
      for (const u of this.updates) if (u.serial > d.serial) this.send(i, { type: "update", update: u });
      this.send(i, { type: "replayed" });
    } else if (d.type === "send-update") {
      const u = { ...d.update, serial: ++this.serial, max_serial: this.serial };
      this.updates.push(u);
      for (const x of this.updates) x.max_serial = this.serial;
      const size = JSON.stringify(d.update).length;
      this.write(`${who} sendUpdate #${u.serial} (${size} bytes)${d.description ? ` "${d.description}"` : ""}${u.summary ? ` summary: ${u.summary}` : ""}${u.info ? ` info: ${u.info}` : ""}${u.notify ? " (notify)" : ""}`);
      if (size > 128000) this.write(`  ⚠ larger than sendUpdateMaxSize`);
      if (this.offline) this.queue.push(u); else this.deliver(u);
    } else if (d.type === "rt-join") { this.realtime.add(i); this.write(`${who} joined the realtime channel`); }
    else if (d.type === "rt-leave") { this.realtime.delete(i); this.write(`${who} left the realtime channel`); }
    else if (d.type === "rt-send") {
      if (this.offline) return this.write(`${who} realtime data dropped (offline)`);
      for (const j of this.realtime) if (j !== i) this.send(j, { type: "rt-data", data: d.data });
      this.write(`${who} realtime ${d.data.length} bytes`);
    } else if (d.type === "send-to-chat") this.write(`${who} sendToChat: ${d.text || ""}${d.file ? ` [file ${d.file.name}]` : ""}`);
    else if (d.type === "import-files") this.write(`${who} importFiles ${JSON.stringify(d.filter)} (returns nothing here)`);
    else if (d.type === "error") this.write(`${who} error: ${d.text}`);
  }
}

// ---------- screenshots ----------
function defaultPicks(app, picks) {
  if (picks.has(app.id)) return;
  // an update keeps the store's current screenshots unless the reviewer picks new ones
  if (app.changes?.from) { picks.set(app.id, []); return; }
  const shots = app.screenshots?.shots || [];
  const preferred = shots.filter((s) => s.by !== "auto");
  picks.set(app.id, (preferred.length ? preferred : shots).map((s) => s.file));
}

function shotsView(n, app, picks) {
  const shots = app.screenshots?.shots || [];
  const grid = el("div", { class: "shots" });
  // redraws the pictures; the control that was used keeps the focus
  const redraw = (file, kind, text) => {
    draw();
    const shot = [...grid.children].find((f) => f.dataset.file === file);
    (shot.querySelector(kind) || shot.querySelector("input")).focus();
    say(text);
  };
  const draw = () => {
    const order = picks.get(app.id);
    const sorted = [...shots].sort((a, b) => (order.indexOf(a.file) + 1 || 99) - (order.indexOf(b.file) + 1 || 99));
    grid.replaceChildren(...sorted.map((s) => {
      const pos = order.indexOf(s.file), what = s.caption || s.file;
      return el("figure", { "data-file": s.file, class: `shot ${pos >= 0 ? "on" : ""}`, style: "margin:0" },
        el("img", { src: `/api/submissions/${n}/${app.id}/shot/${encodeURIComponent(s.file)}`, alt: what, loading: "lazy" }),
        el("div", { class: "row" },
          el("label", { class: "row", style: "font-weight:600" }, el("input", { type: "checkbox", style: "width:auto", "aria-label": `${pos >= 0 ? `#${pos + 1}` : "use"}: ${what}`, checked: pos >= 0, onchange: (e) => {
            const list = picks.get(app.id);
            if (e.target.checked) list.push(s.file); else list.splice(list.indexOf(s.file), 1);
            redraw(s.file, "input", `${list.length} picked`);
          } }), pos >= 0 ? `#${pos + 1}` : "use"),
          pos > 0 ? el("button", { class: "link", title: "Move earlier", "aria-label": `← earlier: ${what}`, onclick: () => { const l = picks.get(app.id); l.splice(pos, 1); l.splice(pos - 1, 0, s.file); redraw(s.file, "button", `Now #${pos}`); } }, "← earlier") : null),
        el("figcaption", { class: "muted", style: "font-size:12px" }, `${{ ai: "AI, in use", auto: "automatic, first screen", author: "from the developer" }[s.by] || s.by}${s.caption ? `: ${s.caption}` : ""}`));
    }));
  };
  draw();
  return el("div", {},
    el("p", { class: "muted" }, app.changes?.from
      ? "This is an update: the store keeps its current screenshots unless you pick new ones here."
      : "Pick the screenshots the store shows, in order. They are committed to the store with the merge."),
    (app.screenshots?.notes || []).map((t) => el("p", { class: "muted" }, t)),
    shots.length ? grid : el("p", {}, "No screenshot candidates."));
}

// ---------- code viewer (Monaco, read only) ----------
let monacoReady = null;
function loadMonaco() {
  if (monacoReady) return monacoReady;
  monacoReady = new Promise((resolve, reject) => {
    // Workers come from another origin when Monaco is on a CDN; a tiny same-origin blob starts them.
    window.MonacoEnvironment = { getWorkerUrl: () => URL.createObjectURL(new Blob(
      [`self.MonacoEnvironment={baseUrl:${JSON.stringify(new URL(MONACO + "/..", location.href).href + "/")}};importScripts(${JSON.stringify(new URL(MONACO + "/base/worker/workerMain.js", location.href).href)});`],
      { type: "text/javascript" })) };
    const s = el("script", { src: `${MONACO}/loader.js` });
    s.onload = () => { window.require.config({ paths: { vs: MONACO } }); window.require(["vs/editor/editor.main"], () => {
      // on changed lines Monaco's own dark colours are too close to the code's: fainter lines, lighter comments, < and >
      const change = { insertedLine: "#9bb95512", insertedText: "#9ccc2c1a", removedLine: "#ff000024", removedText: "#ff000030" };
      window.monaco.editor.defineTheme("dark", { base: "vs-dark", inherit: true,
        colors: Object.fromEntries(Object.entries(change).map(([k, v]) => [`diffEditor.${k}Background`, v])),
        rules: [{ token: "comment", foreground: "7fb069" }, ...["html", "xml"].map((l) => ({ token: `delimiter.${l}`, foreground: "b4b4b4" }))] });
      resolve(window.monaco);
    }, reject); };
    s.onerror = () => reject(new Error("Monaco could not be loaded"));
    document.head.append(s);
  });
  return monacoReady;
}

const LANG = { js: "javascript", mjs: "javascript", html: "html", htm: "html", css: "css", json: "json", md: "markdown", svg: "xml", toml: "ini", txt: "plaintext" };

// ---------- file list and the open file ----------
const phone = matchMedia("(max-width: 800px)"); // the same width as in review.css
/** The list of files with the open one beside it. On a phone the list has the page to itself, and a file opens over the
 * whole screen, with steps to the next one (only through the changes, if there are any). Back closes it, the browser's too. */
function fileBrowser(list, pane) {
  const box = el("div", { class: "code" }, list, pane);
  const mark = el("span"), name = el("h2", { id: `file-${++browsers}` }), place = el("span", { class: "muted", role: "status" });
  const prev = el("button", { class: "btn", onclick: () => step(-1) }, "‹ Previous"), next = el("button", { class: "btn", onclick: () => step(1) }, "Next ›");
  const sheet = el("dialog", { class: "file-sheet", "aria-labelledby": name.id },
    el("div", { class: "sheet-head" }, el("button", { class: "backlink", onclick: () => history.back() }, "‹ Files"), mark, name),
    el("div", { class: "sheet-foot" }, prev, place, next));
  const current = () => list.querySelector('button[aria-current="true"]');
  const stops = () => {
    const files = [...list.querySelectorAll("button[data-file]")], changed = files.filter((b) => b.matches(".change:not(.same)"));
    return changed.length ? changed : files;
  };
  const near = (way) => {
    const at = current(), side = way > 0 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const there = stops().filter((b) => at && at.compareDocumentPosition(b) & side);
    return way > 0 ? there[0] : there.at(-1);
  };
  const label = () => {
    const at = current(), all = stops(), i = all.indexOf(at), what = all[0]?.matches(".change") ? " changes" : "";
    name.textContent = at?.dataset.file || at?.querySelector("span")?.textContent || "";
    mark.replaceChildren(at?.querySelector(".mark")?.cloneNode(true) || "");
    place.textContent = i < 0 ? "" : `${i + 1} of ${all.length}${all.length > 1 ? what : ""}`;
    prev.disabled = !near(-1);
    next.disabled = !near(1);
  };
  const step = (way) => {
    near(way)?.click();
    pane.scrollTop = 0;
    const used = way > 0 ? next : prev;
    if (used.disabled) (way > 0 ? prev : next).focus(); // the focus must not get lost on a button that went grey
  };
  const close = () => {
    removeEventListener("popstate", close);
    if (!sheet.open) return;
    sheet.close();
    box.append(pane);
    sheet.remove();
    const at = current();
    at?.focus({ preventScroll: true });
    at?.scrollIntoView({ block: "nearest" });
  };
  sheet.addEventListener("cancel", (e) => { e.preventDefault(); history.back(); });
  phone.addEventListener("change", () => { if (sheet.open && !phone.matches) history.back(); });
  list.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (phone.matches && !sheet.open) {
      sheet.querySelector(".sheet-head").after(pane); // before the file is loaded, so that it is drawn for this size
      box.append(sheet);
      sheet.showModal();
      history.pushState({ file: true }, "");
      addEventListener("popstate", close);
    }
    for (const o of list.querySelectorAll("button")) o.setAttribute("aria-current", String(o === b));
    label();
  }, true);
  return box;
}
let browsers = 0;
/** What makes room for the code on a phone. */
const slim = () => (phone.matches ? { minimap: { enabled: false }, fontSize: 12, lineNumbersMinChars: 3, glyphMargin: false, folding: false, lineDecorationsWidth: 12, renderOverviewRuler: false, overviewRulerLanes: 0, scrollbar: { verticalScrollbarSize: 8 } } : {});

/** The files of an app; `at` gives the address of one. */
function codeView(at, files) {
  const list = el("div", { class: "files", role: "group", "aria-label": "Files" });
  const pane = el("div", { class: "editor" });
  let editor = null;
  const show = async (f, btn) => {
    const res = await fetch(at(f.name));
    const text = await res.text();
    if (btn.getAttribute("aria-current") !== "true") return; // another one was picked meanwhile
    const lang = LANG[f.name.split(".").pop().toLowerCase()] || "plaintext";
    try {
      const monaco = await loadMonaco();
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      if (!editor) { pane.replaceChildren(); editor = monaco.editor.create(pane, { readOnly: true, domReadOnly: true, automaticLayout: true, minimap: { enabled: true }, theme: dark ? "dark" : "vs", wordWrap: "on", scrollBeyondLastLine: false, ...slim() }); }
      editor.updateOptions({ ariaLabel: f.name });
      const old = editor.getModel();
      editor.setModel(monaco.editor.createModel(text, lang));
      old?.dispose();
    } catch {
      pane.replaceChildren(el("pre", { tabindex: "0", role: "region", "aria-label": f.name }, text)); // no Monaco (offline, blocked CDN): plain text
    }
  };
  for (const f of files) {
    const b = el("button", { "data-file": f.name, onclick: () => show(f, b) }, el("span", {}, f.name), el("small", {}, f.size > 1024 ? `${(f.size / 1024).toFixed(0)} KB` : `${f.size} B`));
    list.append(b);
  }
  const first = files.find((f) => f.name === "index.html") || files[0];
  if (first && !phone.matches) setTimeout(() => list.children[files.indexOf(first)].click(), 0);
  return fileBrowser(list, pane);
}

// ---------- update review: what changed since the approved version ----------
/** The store listing's old and new values: a new source, author or donation link matters as much as new code. */
function listingView(changes) {
  if (!changes.length) return "";
  const show = (v) => (v === null ? el("span", { class: "muted" }, "none") : Array.isArray(v) ? v.join(", ") : String(v));
  return el("div", { style: "margin-bottom:16px" }, el("h3", {}, "Store listing"),
    el("table", { class: "kv", id: "listing-changes" },
      el("tr", {}, ...["Field", "Approved version", "This pull request"].map((t) => el("th", { scope: "col" }, t))),
      changes.map((c) => el("tr", {}, el("th", { scope: "row" }, c.field), el("td", {}, show(c.before)), el("td", {}, show(c.after))))));
}
const MARKS = { changed: "M", added: "A", removed: "D", same: "" };
/** Files as a folder tree. `kind` says what happened to each since the version in the store: changed, added, removed or
 * same. Changes come first; folders without changes start collapsed, and everything unchanged can be hidden. */
function fileTree(all, show) {
  const root = { dirs: new Map(), files: [] };
  for (const f of all) {
    const parts = f.name.split("/");
    let node = root;
    for (const d of parts.slice(0, -1)) {
      if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: [] });
      node = node.dirs.get(d);
    }
    node.files.push({ f, base: parts.at(-1) });
  }
  const changes = (node) => node.files.filter(({ f }) => f.kind !== "same").length + [...node.dirs.values()].reduce((n, d) => n + changes(d), 0);
  const list = el("div", { class: "files tree", role: "group", "aria-label": "Files" });
  const fileButton = ({ f, base }, depth) => {
    const b = el("button", { class: `change ${f.kind}`, "data-file": f.name, style: `padding-left:${8 + depth * 14}px`, onclick: () => show(f, b) },
      el("span", {}, el("b", { class: `mark ${f.kind}`, title: f.kind, "aria-hidden": "true" }, MARKS[f.kind]), " ", base,
        f.kind === "same" ? null : el("span", { class: "visually-hidden" }, `, ${f.kind}, `)),
      el("small", {}, [f.note, f.kind === "changed" ? `${sized(f.before_size)} → ${sized(f.size)}` : sized(f.size), f.minified && "minified"].filter(Boolean).join(" · ")));
    return b;
  };
  const byName = (a, b) => a.localeCompare(b);
  const draw = (node, depth) => [
    ...[...node.dirs.entries()].sort(([a, x], [b, y]) => !changes(x) - !changes(y) || byName(a, b)).map(([name, d]) => {
      const n = changes(d);
      return el("details", { class: `dir${n ? "" : " same"}`, open: n > 0 },
        el("summary", { style: `padding-left:${8 + depth * 14}px` }, el("span", {}, `${name}/`), n ? el("small", { class: "count" }, `${n} change${n > 1 ? "s" : ""}`) : el("small", {}, "unchanged")),
        ...draw(d, depth + 1));
    }),
    ...node.files.sort((a, b) => (a.f.kind === "same") - (b.f.kind === "same") || byName(a.base, b.base)).map((f) => fileButton(f, depth)),
  ];
  list.append(...draw(root, 0));
  const some = all.some((f) => f.kind === "same") && all.some((f) => f.kind !== "same");
  const only = some ? el("label", { class: "check only-changes" }, el("input", { type: "checkbox", onchange: (e) => list.classList.toggle("only", e.target.checked) }), " Only changes") : null;
  return { list, only, first: list.querySelector(".change.changed") || list.querySelector(".change:not(.same)") };
}
const sized = (b) => (b >= 10240 ? `${(b / 1024).toFixed(0)} KB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);

/** Shows two texts line by line in `pane`. Returns a function that does; without Monaco it shows the new text. */
function differ(pane, labels) {
  let editor = null;
  const close = () => { const m = editor?.getModel(); editor?.dispose(); m?.original.dispose(); m?.modified.dispose(); editor = null; };
  const show = async (name, before, after) => {
    const lang = LANG[name.split(".").pop().toLowerCase()] || "plaintext";
    try {
      const monaco = await loadMonaco();
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      if (!editor) { pane.replaceChildren(); editor = monaco.editor.createDiffEditor(pane, { readOnly: true, originalEditable: false, automaticLayout: true, theme: dark ? "dark" : "vs", renderSideBySide: pane.clientWidth > 700, diffWordWrap: "on", wordWrap: "on", scrollBeyondLastLine: false, ...slim() }); }
      const old = editor.getModel();
      // in one column Monaco draws all of a removed line at once, which takes many seconds for a minified file
      const long = before.split("\n").some((line) => line.length > 20000);
      editor.setModel(null);
      editor.updateOptions({ renderSideBySide: long || pane.clientWidth > 700, useInlineViewWhenSpaceIsLimited: !long,
        originalAriaLabel: `${name}, ${labels[0]}`, modifiedAriaLabel: `${name}, ${labels[1]}` });
      editor.setModel({ original: monaco.editor.createModel(before, lang), modified: monaco.editor.createModel(after, lang) });
      old?.original.dispose(); old?.modified.dispose();
      // open where the first change is (Monaco's folding of unchanged lines draws its bars over the code
      // in this version, so the whole file stays and the change is scrolled into view instead)
      const reveal = editor.onDidUpdateDiff(() => {
        reveal.dispose();
        const first = editor?.getLineChanges()?.[0];
        if (first) editor.getModifiedEditor().revealLineInCenter(first.modifiedStartLineNumber);
      });
    } catch {
      editor = null;
      pane.replaceChildren(el("p", { class: "warn note-box" }, "The comparison line by line couldn't be loaded. This is the whole file."), el("pre", { tabindex: "0", role: "region", "aria-label": name }, after || before));
    }
  };
  return { show, close };
}

const counts = (n, same, version) => `Files: ${n("changed")} changed, ${n("added")} added, ${n("removed")} removed, ${same} unchanged since ${version}.`;
function changesView(n, app, ch) {
  const enc = (name) => name.split("/").map(encodeURIComponent).join("/");
  const rows = ["changed", "added", "removed"].flatMap((kind) => ch[kind].map((f) => ({ ...f, kind })));
  // every file of the new version plus the removed ones
  const known = new Set(rows.map((f) => f.name));
  const all = [...rows, ...(app.report.files || []).filter((f) => !known.has(f.name)).map((f) => ({ ...f, kind: "same" }))];
  const pane = el("div", { class: "editor" }), diff = differ(pane, ["approved version", "this pull request"]);
  const { list, only, first } = fileTree(all, async (f, btn) => {
    if (f.binary) { diff.close(); pane.replaceChildren(el("p", { class: "muted", style: "padding:16px" }, `Binary file, ${f.kind}.`)); return; }
    const get = async (where) => (await fetch(`/api/submissions/${n}/${app.id}/${where}/${enc(f.name)}`)).text();
    const [before, after] = await Promise.all([f.kind === "added" ? "" : get("previous"), f.kind === "removed" ? "" : get("file")]);
    if (btn.getAttribute("aria-current") !== "true") return; // another one was picked meanwhile
    await diff.show(f.name, before, after); // (for an unchanged file both sides are the same, so it just shows it)
  });
  if (first && !phone.matches) setTimeout(() => first.click(), 0);
  const summary = el("p", {}, ch.from.sha256 === ch.to.sha256
    ? "The .xdc is identical to the approved version."
    : counts((k) => ch[k].length, ch.unchanged, `the approved version${ch.from.version ? ` ${ch.from.version}` : ""}`));
  const hint = rows.some((f) => f.minified) ? el("p", { class: "muted" }, "Minified files are hard to read in a diff, but which files changed, and how much, still tells you a lot.") : null;
  return el("div", {}, summary, hint || "", rows.length ? [only || "", fileBrowser(list, pane)] : "");
}

// ---------- routing ----------
/** The page's title follows the screen, and the focus goes to its heading. */
function focusTitle() {
  const h = $("h1", main);
  document.title = h ? `${h.textContent} · ${SITE}` : HOME_TITLE;
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}
async function route() {
  const m = location.hash.match(/^#\/(pr|waiting)\/(\d+)/);
  try { await (!m ? showList() : m[1] === "pr" ? showPr(Number(m[2])) : showWaiting(Number(m[2]))); }
  catch (e) { main.replaceChildren(el("p", { class: "card warn" }, `Could not load: ${e.message}`)); }
  focusTitle();
}
addEventListener("hashchange", route);
api("/api/me").then((me) => { $("#me").textContent = `${me.name || "Unnamed account"} · ${me.role}`; route(); }).catch(() => {});
