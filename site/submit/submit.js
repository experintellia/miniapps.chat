// Guided submit form: builds catalog/<id>.json and checks it with the same rules as CI (schema.js). In the static
// store it opens GitHub's "new file" page with it, which forks the repository and proposes a pull request. The
// store's service shows the same form to signed-in developers (/developer/submit) and sends it itself
// (server/src/submit.rs), also for changes: ?app=<id> is an app in the store, ?pr=<number> an open submission.
import { CATEGORIES, TOPICS, BEHAVIOURS, BEHAVIOUR_ICONS, BEHAVIOUR_GROUPS, SHARES_NOTHING, NEEDS_UPDATES, NEEDS_REALTIME, LIMITS, validate, toFile } from "./schema.js";

const $ = (s) => document.querySelector(s);
const form = $("#form");
const REPO = document.querySelector('meta[name="xdcstore-repo"]').content;
const BRANCH = document.querySelector('meta[name="xdcstore-branch"]').content;
const SERVICE = (document.querySelector('meta[name="xdcstore-service"]')?.content || "").replace(/\/+$/, "");
const FORGEJO = document.querySelector('meta[name="xdcstore-forgejo-servers"]').content.split(/\s+/).filter(Boolean);
const ON_SERVICE = document.querySelector('meta[name="xdcstore-mode"]')?.content === "service";
// only GitHub has a page that takes the finished file; with the data on another server, people send the app on the service
const ON_GITHUB = !REPO.includes("://");
for (const e of document.querySelectorAll("[data-mode]")) e.hidden = (e.dataset.mode === "service") !== ON_SERVICE;
if (!ON_GITHUB) $("#open-pr").hidden = true;
if (SERVICE && !ON_SERVICE) {
  $("#to-service").hidden = false;
  $("#service-link").href = `${SERVICE}/developer/submit`;
}
let editing = null; // what the service gave us to change: { id, sub, update, pr }
let sending = false; // the form is on its way (or done)
// On the service they end in the account's number (see load), so whoever signs in next in this browser neither
// sees what somebody typed nor sends an app under their name.
let DRAFT = "xdcstore-submit-draft";
let PROFILE = "xdcstore-developer";
let me = ""; // the account this page was opened with

// ---------- step 1: the developer profile (once) ----------
const devForm = $("#dev");
function loadProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE) || "null"); } catch { return null; }
}
let profile = ON_SERVICE ? null : loadProfile();
function showProfile() {
  const has = Boolean(profile?.name);
  devForm.hidden = has;
  form.hidden = !has;
  $("#dev-summary").hidden = !has;
  if (has) $("#dev-shown").textContent = profile.name;
  devForm.elements.namedItem("dev_name").value = profile?.name || "";
  devForm.elements.namedItem("dev_donate").value = profile?.donate || "";
  devForm.elements.namedItem("dev_url").value = profile?.url || "";
}
devForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = devForm.elements.namedItem("dev_name").value.trim();
  const donate = devForm.elements.namedItem("dev_donate").value.trim();
  const url = devForm.elements.namedItem("dev_url").value.trim();
  const bad = (u) => u && !/^https:\/\/\S+$/.test(u);
  const says = (field, text) => devForm.elements.namedItem(field).setCustomValidity(text);
  says("dev_name", name ? "" : "Enter your name, handle or team.");
  says("dev_url", bad(url) ? "Use a link that starts with https://" : "");
  says("dev_donate", bad(donate) ? "Use a link that starts with https://" : "");
  if (!devForm.reportValidity()) return; // focuses the first field with a problem and says what's wrong
  profile = { name, ...(url ? { url } : {}), ...(donate ? { donate } : {}) };
  // while changing one app, this is about that app alone, unless nothing is kept yet
  if (!editing || !loadProfile()) try { localStorage.setItem(PROFILE, JSON.stringify(profile)); } catch { /* private mode: kept for this visit */ }
  showProfile();
  update();
  focusStep(form);
});
devForm.addEventListener("input", (e) => e.target.setCustomValidity(""));
$("#dev-edit").addEventListener("click", () => { devForm.hidden = false; form.hidden = true; $("#dev-summary").hidden = true; focusStep(devForm); });
// The button that was pressed disappears with its step, so the focus moves to the next step's title.
function focusStep(step) {
  const title = step.querySelector("legend");
  title.tabIndex = -1;
  title.focus();
}
if (ON_SERVICE) $("#source-upload").hidden = false;

// ---------- the Forgejo servers this store reads releases from ----------
const list = (words, or) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${or} ${words.at(-1)}`);
const serverName = (host) => (host === "codeberg.org" ? "Codeberg" : host);
$("#forgejo-title").textContent = `${FORGEJO.length === 1 ? serverName(FORGEJO[0]) : "Forgejo"} releases`;
$("#forgejo-hint").textContent = `The same for ${list(FORGEJO.map(serverName), "and")}. On another Forgejo server? Choose this to see what you can do.`;
$("#forgejo-repo").textContent = FORGEJO.length === 1 ? serverName(FORGEJO[0]) : "Forgejo";
$("#forge-list").textContent = list(FORGEJO, "and");
form.elements.namedItem("forge").append(...FORGEJO.map((h) => el("option", { value: h }, h)));
$("#forge-row").hidden = FORGEJO.length === 1;
$("#ask-server").href = `${new URL(REPO, "https://github.com/").href}/issues/new?${new URLSearchParams({ title: "Add a Forgejo server: ",
  body: "Address of the server:\nApp I want to submit:\n" })}`;
form.querySelector('.source-card:has([value="codeberg"])').hidden = !FORGEJO.length; // a store can leave them out
const pickSource = (source) => { form.elements.namedItem("source").value = source; update(); };
$("#use-link").addEventListener("click", () => { pickSource("url"); form.elements.namedItem("xdc_url").focus(); });
/** The server in a pasted repository link, or "" for just owner/name. */
const hostIn = (repo) => /^https?:\/\/([^/]+)\//i.exec(repo)?.[1].toLowerCase().replace(/^www\./, "") || "";
// a pasted link says which server it is, so the form follows it
form.elements.namedItem("repo").addEventListener("change", (e) => {
  const host = hostIn(e.target.value.trim());
  if (FORGEJO.includes(host)) form.elements.namedItem("forge").value = host;
  if (host) pickSource(host === "github.com" || !FORGEJO.length ? "repo" : "codeberg");
});
// and choosing another server by hand drops the one in the link
const repoPath = (repo) => repo.replace(/^https?:\/\/[^/]+\//i, "").replace(/\/releases(\/.*)?$/, "").replace(/\/+$/, "").replace(/\.git$/, "");
form.addEventListener("change", (e) => {
  if (e.target.name !== "source" && e.target.name !== "forge") return;
  const repo = form.elements.namedItem("repo");
  repo.value = repoPath(repo.value.trim());
});

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v);
  e.append(...kids);
  return e;
}

// categories, topic chips and behaviours come from the shared schema
const cat = $("#category");
cat.append(el("option", { value: "" }, "Choose…"), ...Object.entries(CATEGORIES).map(([id, label]) => el("option", { value: id }, label)));
const topicLabel = (t) => CATEGORIES[t] || t.replace("game:", "").replace(/^./, (c) => c.toUpperCase());
function drawTags() {
  const checked = new Set([...form.querySelectorAll('input[name="tags"]:checked')].map((i) => i.value));
  const options = [...TOPICS, ...Object.keys(CATEGORIES).filter((c) => c !== cat.value)];
  $("#tags").replaceChildren(...options.map((t) => el("label", { class: "chip" },
    el("input", { type: "checkbox", name: "tags", value: t, checked: checked.has(t) }), topicLabel(t))));
}
const needs = (b) => (NEEDS_UPDATES.includes(b) ? "uses webxdc.sendUpdate" : NEEDS_REALTIME.includes(b) ? "uses webxdc.joinRealtimeChannel" : "");
const SVG = "http://www.w3.org/2000/svg";
function behaviourTile(id) {
  const [label, text] = BEHAVIOURS[id], [path, color] = BEHAVIOUR_ICONS[id];
  const ic = el("span", { class: "fi", "aria-hidden": "true" });
  ic.style.setProperty("--c", color);
  const svg = document.createElementNS(SVG, "svg"), p = document.createElementNS(SVG, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); p.setAttribute("d", path); svg.append(p); ic.append(svg);
  return el("label", { class: "behaviour" },
    el("input", { type: "checkbox", name: "behaviour", value: id }), ic,
    el("span", { class: "bt" }, el("b", {}, label), el("span", {}, text), needs(id) ? el("small", {}, needs(id)) : ""));
}
// Groups per kind; a behaviour in both (solo, live-only, this-device-only) keeps its tick when the kind changes.
function drawBehaviours() {
  const kind = form.elements.namedItem("kind").value;
  const ticked = new Set([...form.querySelectorAll('input[name="behaviour"]:checked')].map((i) => i.value));
  $("#behaviour").replaceChildren(...BEHAVIOUR_GROUPS[kind].map(([title, ids], i) => el("div", { class: "bgroup", role: "group", "aria-labelledby": `bgroup-${i}` },
    el("h3", { id: `bgroup-${i}` }, title), el("div", { class: "btiles" }, ...ids.map(behaviourTile)))));
  for (const i of form.querySelectorAll('input[name="behaviour"]')) i.checked = ticked.has(i.value);
}
// "Just for you" and the sharing behaviours exclude each other: ticking one unticks the others.
$("#behaviour").addEventListener("change", (e) => {
  const t = e.target;
  if (t.name !== "behaviour" || !t.checked) return;
  const solo = SHARES_NOTHING.includes(t.value) && t.value === "solo";
  for (const i of form.querySelectorAll('input[name="behaviour"]:checked'))
    if (i !== t && (solo ? !SHARES_NOTHING.includes(i.value) : i.value === "solo")) i.checked = false;
});
for (const r of form.querySelectorAll('input[name="kind"]')) r.addEventListener("change", drawBehaviours);
// the category says most of the time whether it's a game
cat.addEventListener("change", () => { form.elements.namedItem("kind").value = cat.value === "game" ? "game" : "app"; drawBehaviours(); });

function collect() {
  const f = new FormData(form);
  const get = (k) => (f.get(k) || "").toString().trim();
  const sub = { subtitle: get("subtitle"), description: get("description"), category: get("category") };
  const source = f.get("source");
  if (source === "repo" || source === "codeberg") {
    const host = hostIn(get("repo")) || (source === "codeberg" ? get("forge") : "github.com");
    sub.repo = repoPath(get("repo"));
    if (host !== "github.com") sub.forge = host;
    if (get("asset")) sub.asset = get("asset");
  } else if (source === "upload") {
    sub.upload = true;
    if (get("upload_source_code_url")) sub.source_code_url = get("upload_source_code_url");
  } else {
    sub.xdc_url = get("xdc_url");
    sub.source_code_url = get("source_code_url");
  }
  if (get("app_name")) sub.name = get("app_name");
  if (profile?.name) sub.author = profile.name;
  if (profile?.url) sub.author_url = profile.url;
  if (profile?.donate) sub.donate = profile.donate;
  for (const k of ["before_you_start", "license", "contact_note"]) if (get(k)) sub[k] = get(k);
  if (f.get("rights_confirmed")) sub.rights_confirmed = true;
  const tags = f.getAll("tags").map(String), behaviour = [...form.querySelectorAll('input[name="behaviour"]:checked')].map((i) => i.value);
  if (tags.length) sub.tags = tags;
  if (behaviour.length) sub.behaviour = behaviour;
  const shots = get("screenshot_urls").split(/\s+/).filter(Boolean);
  if (shots.length) sub.screenshot_urls = shots;
  return { id: get("app_id"), sub };
}

// ---------- problems: which field each one is about ----------
// validate() (shared with CI) names the fields of the file; here people see the form's own labels.
const FIELD = { name: "app_name", tags: "tags", behaviour: "behaviour" }; // the others have the same name in the form
const inputFor = (key) => form.elements.namedItem(key === "source_code_url" && form.elements.namedItem("source").value === "upload" ? "upload_source_code_url" : FIELD[key] || key);
const control = (key) => { const f = inputFor(key); return f instanceof RadioNodeList ? f[0] : f; };
function labelOf(field) {
  if (field.name === "tags") return "Topics";
  if (field.name === "behaviour") return "How it works in the chat";
  if (field.name === "rights_confirmed") return "Permission to publish";
  const label = field.closest("label").cloneNode(true);
  for (const x of label.querySelectorAll("small, input, select, textarea, [hidden]")) x.remove();
  return label.textContent.trim().replace(/\s+/g, " ");
}
/** { text, field } for a problem from validate(). */
function explain(problem) {
  if (problem.startsWith("The file name must be the app id")) return { text: problem, field: control("app_id") };
  let field = null;
  const text = problem.replace(/"(\w+)"/g, (all, key) => {
    const f = control(key);
    if (!f) return all;
    field ||= key === "xdc_url" && problem.startsWith("With ") ? null : f;
    return `"${labelOf(f)}"`;
  });
  return { text, field };
}
// The explanation in <small> belongs to the description of a field, not to its name.
function describeFields() {
  for (const label of document.querySelectorAll("form > fieldset label, form [data-source] label")) {
    const field = label.querySelector("input:not([type=radio]):not([type=checkbox]), textarea, select"), hint = label.querySelector("small");
    if (!field || !hint) continue;
    hint.id ||= `hint-${field.name}`;
    field.setAttribute("aria-label", labelOf(field));
    field.setAttribute("aria-describedby", hint.id);
  }
}
const visited = new Set(); // a field is only called wrong once someone has been there
form.addEventListener("focusout", (e) => { if (e.target.name) { visited.add(e.target.name); update(); } });
let problems = [], countTimer;
function showProblems() {
  $("#problems").replaceChildren(...problems.map(({ text }, i) => el("li", { id: `problem-${i}` }, text)));
  describeFields();
  for (const f of form.elements) f.removeAttribute("aria-invalid");
  problems.forEach(({ field }, i) => {
    if (!field || !visited.has(field.name)) return;
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", `problem-${i} ${field.getAttribute("aria-describedby") || ""}`.trim());
  });
  clearTimeout(countTimer); // said once typing pauses, not on every key
  countTimer = setTimeout(() => {
    const text = problems.length ? `${problems.length} thing${problems.length === 1 ? "" : "s"} still to fix` : "Ready to send";
    if (visited.size && $("#problems-count").textContent !== text) $("#problems-count").textContent = text;
  }, 1000);
}
function goToFirstProblem() {
  for (const { field } of problems) if (field) visited.add(field.name);
  showProblems();
  problems.find((p) => p.field)?.field.focus();
}

function update() {
  const source = form.elements.namedItem("source").value;
  for (const d of form.querySelectorAll("[data-source]")) d.hidden = !d.dataset.source.split(" ").includes(source);
  const { id, sub } = collect();
  problems = validate(sub, id || undefined, FORGEJO).map(explain);
  if (!id) problems.unshift({ text: "Choose an app id.", field: control("app_id") });
  const upload = source === "upload";
  if (upload) {
    const file = form.elements.namedItem("xdc_file").files[0];
    if (!file && !editing) problems.push({ text: "Choose the .xdc file.", field: control("xdc_file") });
    else if (file?.size > 20 * 1024 * 1024) problems.push({ text: "The .xdc is larger than 20 MB.", field: control("xdc_file") });
  }
  if (ON_SERVICE && !form.elements.namedItem("accept_public").checked)
    problems.push({ text: "Confirm that the submission is public and stays public.", field: control("accept_public") });
  $("#upload").setAttribute("aria-disabled", String(problems.length > 0 || sending));
  showProblems();
  const file = toFile(sub);
  $("#preview").textContent = `catalog/${id || "<app id>"}.json\n\n${file}`;
  const link = $("#open-pr");
  if (problems.length || ON_SERVICE || !ON_GITHUB) {
    link.removeAttribute("href");
    link.setAttribute("aria-disabled", "true");
  } else {
    const q = new URLSearchParams({ filename: `catalog/${id}.json`, value: file, message: `Add ${sub.name || id}` });
    link.href = `https://github.com/${REPO}/new/${BRANCH}?${q}`;
    link.setAttribute("aria-disabled", "false");
  }
  if (!sending) try { localStorage.setItem(DRAFT, JSON.stringify({ id, source, sub, ...(editing ? { from: editing.from } : {}) })); } catch { /* private mode */ }
}
const forgetDraft = () => { try { localStorage.removeItem(DRAFT); } catch { /* private mode */ } };

function restore() {
  let d;
  try { d = JSON.parse(localStorage.getItem(DRAFT) || "null"); } catch { return; }
  if (d) fillIn(d);
}
function fillIn(d) {
  const field = (k) => form.elements.namedItem(k);
  field("app_id").value = d.id || "";
  field("source").value = d.source || "repo";
  const s = d.sub || {};
  if (FORGEJO.includes(s.forge)) field("forge").value = s.forge;
  field("app_name").value = s.name || "";
  if (s.upload && s.source_code_url) field("upload_source_code_url").value = s.source_code_url;
  if (d.source === "upload" && !ON_SERVICE) field("source").value = "repo";
  for (const k of ["repo", "asset", "xdc_url", "source_code_url", "subtitle", "description", "before_you_start", "category", "license", "contact_note"])
    if (field(k)) field(k).value = s[k] || "";
  if (s.forge && !FORGEJO.includes(s.forge) && s.repo) field("repo").value = `https://${s.forge}/${s.repo}`; // a server the store doesn't read (any more)
  field("screenshot_urls").value = (s.screenshot_urls || []).join("\n");
  field("rights_confirmed").checked = s.rights_confirmed === true;
  drawTags();
  for (const i of form.querySelectorAll('input[name="tags"]')) i.checked = (s.tags || []).includes(i.value);
  const b = s.behaviour || [];
  form.elements.namedItem("kind").value = s.category === "game" || b.some((x) => BEHAVIOUR_GROUPS.game[0][1].includes(x) && x !== "solo") ? "game" : "app";
  drawBehaviours();
  for (const i of form.querySelectorAll('input[name="behaviour"]')) i.checked = b.includes(i.value);
}

// not ready yet: the button stays reachable and leads to what is missing
$("#open-pr").addEventListener("click", (e) => { if (problems.length) { e.preventDefault(); goToFirstProblem(); } });
$("#open-pr").addEventListener("keydown", (e) => { if (e.key === "Enter" && problems.length) { e.preventDefault(); goToFirstProblem(); } });
cat.addEventListener("change", drawTags);
form.addEventListener("input", update);
form.addEventListener("change", update);
form.addEventListener("submit", (e) => e.preventDefault());
$("#copy").addEventListener("click", async () => {
  const { sub } = collect();
  await navigator.clipboard.writeText(toFile(sub)).then(() => { $("#copy").textContent = "Copied"; }, () => { $("#copy").textContent = "Copy failed"; });
  setTimeout(() => { $("#copy").textContent = "Copy the file"; }, 2000);
});
// On the service: it checks the basics and opens the pull request itself (server/src/submit.rs).
$("#upload").addEventListener("click", async () => {
  if (sending) return;
  if (problems.length) return goToFirstProblem();
  const { id, sub } = collect();
  const body = new FormData();
  body.set("me", me); // first, so that a file isn't sent for nothing
  body.set("app_id", id);
  body.set("meta", JSON.stringify(sub));
  body.set("accept_public", "1");
  if (editing?.update) body.set("update", "1");
  const file = form.elements.namedItem("xdc_file").files[0];
  if (sub.upload && file) body.set("xdc", file);
  const status = $("#upload-status");
  const busy = (on) => { sending = on; $("#upload").setAttribute("aria-disabled", String(on)); };
  busy(true); // not disabled, which would drop the keyboard focus
  status.textContent = "Sending…";
  try {
    const res = await fetch(`/api/dev/submissions${editing?.pr ? `/${editing.pr}` : ""}`, { method: "POST", headers: { "x-xdcstore": "1" }, body });
    const out = await res.json().catch(() => ({}));
    if (res.status === 401) { // the draft is kept
      const here = encodeURIComponent(location.pathname + location.search);
      status.replaceChildren("You aren't signed in anymore. What you typed is kept. ", el("a", { href: `/login?next=${here}` }, "Sign in again"));
      busy(false);
      return;
    }
    if (!res.ok) {
      status.textContent = [out.error || `The store answered ${res.status}.`, ...(out.problems || [])].join(" ");
      busy(false);
      return;
    }
    forgetDraft();
    location.href = `/developer/waiting/${out.waiting}`;
  } catch {
    status.textContent = "Couldn't reach the store. Try again later.";
    busy(false);
  }
});

/** What the service says about ?app= and ?pr=, and whether submissions are open at all. */
async function load() {
  const q = new URLSearchParams(location.search), app = q.get("app"), waiting = q.get("waiting");
  let pr = q.get("pr");
  if (waiting) { $("#back").href = `/developer/waiting/${Number(waiting)}`; $("#back").textContent = "‹ Submission"; }
  else if (pr) { $("#back").href = `/developer/submission/${Number(pr)}`; $("#back").textContent = "‹ Submission"; }
  else if (app) { $("#back").href = `/developer/app/${encodeURIComponent(app)}`; $("#back").textContent = "‹ App"; }
  else $("#back").textContent = "‹ Your apps";
  const ask = waiting ? `?waiting=${Number(waiting)}` : pr ? `?pr=${Number(pr)}` : app ? `?app=${encodeURIComponent(app)}` : "";
  const res = await fetch(`/api/dev/form${ask}`).catch(() => null);
  if (res?.status === 401) { location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`; return false; }
  const out = (await res?.json().catch(() => null)) || {};
  if (!res?.ok || !out.open) {
    $("#closed").textContent = !res ? "Couldn't reach the store. Try again later." : out.error || "Submissions aren't open yet.";
    $("#closed").hidden = false;
    for (const s of ["#dev", "#dev-summary", "#form", "#permanent", "#lead"]) $(s).hidden = true;
    return false;
  }
  me = out.me;
  DRAFT += `:${out.me}`;
  PROFILE += `:${out.me}`;
  profile = loadProfile();
  if (waiting) pr = out.pr;
  if (out.id) {
    DRAFT += waiting ? `:waiting:${Number(waiting)}` : pr ? `:pr:${Number(pr)}` : `:app:${out.id}`;
    startEditing({ ...out, waiting: Boolean(waiting), pr: pr ? Number(pr) : null, from: JSON.stringify(out.sub) });
  }
  return true;
}
/** What was typed before and never sent, unless the app changed since: then it would undo that change. */
function restoreChange(e) {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT) || "null"); } catch { /* private mode */ }
  if (d?.from !== e.from) return forgetDraft();
  const { author, author_url, donate, ...typed } = d.sub;
  const before = JSON.stringify(collect().sub);
  if (author) profile = { name: author, ...(author_url ? { url: author_url } : {}), ...(donate ? { donate } : {}) };
  fillIn({ ...d, id: e.id, sub: typed });
  if (JSON.stringify(collect().sub) === before) return;
  const again = el("button", { type: "button", class: "link" }, "Start over");
  again.addEventListener("click", () => { forgetDraft(); location.reload(); });
  $("#kept").replaceChildren("This is what you typed before. It wasn't sent yet. ", again);
  $("#kept").hidden = false;
}
function startEditing(e) {
  editing = e;
  const { sub } = e, kind = sub.repo ? (sub.forge ? "codeberg" : "repo") : sub.upload ? "upload" : "url";
  if (sub.author) profile = { name: sub.author, ...(sub.author_url ? { url: sub.author_url } : {}), ...(sub.donate ? { donate: sub.donate } : {}) };
  $("#title").textContent = e.pr || e.waiting ? "Change your submission" : "Change the store page";
  document.title = document.title.replace("Submit an app", $("#title").textContent);
  $("#lead").textContent = e.waiting ? "It still waits for a first look by a reviewer. Only our reviewers can see it until then." : e.pr ? "A reviewer has a first look at the change. Then the automatic checks run again." : "A reviewer looks at the change before the store shows it.";
  fillIn({ id: e.id, source: kind, sub });
  restoreChange(e);
  form.elements.namedItem("app_id").readOnly = true;
  $("#file-label").textContent = "New .xdc file, if it changed";
  const fixed = e.update && kind !== "url";
  // an uploaded app stays one, and the other way round
  for (const i of form.querySelectorAll('input[name="source"]')) i.closest(".source-card").hidden = (i.value === "upload") !== (kind === "upload");
  $("#sources").hidden = e.update || kind === "upload";
  if (fixed && sub.repo) {
    $("#from").textContent = `From the releases of ${sub.forge || "github.com"}/${sub.repo}. The store finds new versions by itself.`;
    $("#from").hidden = false;
    for (const d of form.querySelectorAll("[data-source]")) d.classList.add("fixed");
  }
  $("#upload").textContent = e.pr || e.waiting ? "Save the changes" : "Send the change";
}
drawTags();
drawBehaviours();
// Back shows the page as it was, and the app may have changed since
addEventListener("pageshow", (e) => { if (e.persisted && ON_SERVICE) location.reload(); });
if (ON_SERVICE) {
  form.hidden = devForm.hidden = true;
  if (await load()) { if (!editing) restore(); showProfile(); update(); }
} else {
  showProfile();
  restore();
  update();
}
