"use strict";
const $ = (id) => document.getElementById(id);
const id = location.pathname.split("/").pop();
let data, cfg, emulator;
let picked = [];

// ---------- tabs ----------
$("tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("button")?.dataset.tab;
  if (!tab) return;
  $("tabs").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === tab));
  document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== tab));
  if (tab === "code") openCode();
});

async function load() {
  [data, cfg] = await Promise.all([api(`/api/review/submissions/${id}`), config()]);
  const s = data.submission;
  document.title = `Review: ${s.name}`;
  $("title").textContent = s.name;
  $("sub-meta").replaceChildren(statusChip(s.status), ` ${s.app_id} · version ${s.version} · by ${s.author || "?"} · submitted ${fmtTime(s.created_at)}`);
  if (s.pr_url) { $("pr-link").href = s.pr_url; $("pr-link").hidden = false; }
  $("xdc-link").href = `/api/review/submissions/${id}/xdc`;
  renderChecks();
  renderShots();
  renderReport();
  renderDetails();
  renderVerify();
  const closed = s.status !== "pending";
  ["approve", "ask", "decline"].forEach((b) => ($(b).disabled = closed));
  if (closed) showMsg($("decision-msg"), `This submission is ${s.status}.${data.review_note ? ` Note: ${data.review_note}` : ""}`, "warn");
}

function renderChecks() {
  const s = data.submission;
  $("checks").replaceChildren(checksChip(s.checks_state),
    data.checks_url ? h("a", { href: data.checks_url, target: "_blank", rel: "noopener" }, " CI run") : "",
    " ",
    h("button", { class: "btn small ghost", type: "button", onclick: refresh }, "Refresh"));
}

async function refresh() {
  try { await api(`/api/review/submissions/${id}/refresh`, { method: "POST" }); await load(); }
  catch (e) { showMsg($("decision-msg"), e.message); }
}

// ---------- screenshots ----------
function captionOf(file) {
  return (data.report?.screenshots || []).find((c) => c.file === file)?.caption || file;
}

function renderShots() {
  const shots = data.screenshots || [];
  $("shots-count").textContent = shots.length ? ` ${shots.length}` : "";
  $("no-shots").hidden = shots.length > 0;
  $("shots").replaceChildren(...shots.map((f) => {
    const order = picked.indexOf(f);
    return h("button", { type: "button", class: "shot" + (order >= 0 ? " on" : ""), onclick: () => togglePick(f) },
      h("span", { class: "order" }, order >= 0 ? order + 1 : ""),
      h("img", { src: `/api/review/submissions/${id}/screenshots/${encodeURIComponent(f)}`, alt: captionOf(f), loading: "lazy" }),
      h("span", { class: "cap" }, captionOf(f)));
  }));
}

function togglePick(f) {
  const i = picked.indexOf(f);
  if (i >= 0) picked.splice(i, 1);
  else if (picked.length < 6) picked.push(f);
  renderShots();
}

// ---------- AI report ----------
const RISK_CHIP = { low: "ok", medium: "warn", high: "bad" };

function renderReport() {
  const r = data.report;
  const root = $("report");
  if (!r) {
    $("risk-tab").replaceChildren();
    root.replaceChildren(h("p", { class: "muted" }, "No report yet. It arrives when the checks finish."));
    return;
  }
  $("risk-tab").replaceChildren(h("span", { class: `chip ${RISK_CHIP[r.risk] || ""}`, style: "margin:0 0 0 6px" }, r.risk || "?"));
  const findings = (r.findings || []).slice().sort((a, b) => sevRank(b.severity) - sevRank(a.severity));
  root.replaceChildren(
    h("div", { class: "risk" }, h("span", { class: `chip ${RISK_CHIP[r.risk] || ""}` }, `risk: ${r.risk || "unknown"}`),
      h("span", { class: "muted small" }, r.ai?.used ? `by ${r.ai.model}` : "AI not configured: static checks only")),
    h("p", {}, r.summary || ""),
    h("p", { class: "muted small" }, "AI and pattern checks miss things and raise false alarms. Treat this as pointers for your own look at the code."),
    ...findings.map((f) => h("div", { class: `finding ${f.severity || ""}` },
      h("b", {}, f.title || "Finding"), " ", h("span", { class: `chip ${RISK_CHIP[f.severity] || ""}` }, f.severity || "info"),
      f.file ? h("button", { class: "btn small ghost", type: "button", onclick: () => jumpTo(f.file) }, f.file) : "",
      h("div", { class: "small" }, f.detail || ""),
      f.evidence ? h("div", { class: "evidence mono" }, f.evidence) : "")),
    data.report_md ? h("details", {}, h("summary", {}, "As posted on the pull request"), h("pre", { class: "raw" }, data.report_md)) : "");
}

function sevRank(s) { return { high: 3, medium: 2, low: 1 }[s] || 0; }

function jumpTo(file) {
  $("tabs").querySelector('[data-tab="code"]').click();
  openCode().then(() => openFile(file));
}

// ---------- details ----------
function kv(el, pairs) {
  el.replaceChildren(...pairs.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v ?? "—")]));
}

function renderDetails() {
  const m = data.meta, i = data.inspection;
  const label = (lid) => cfg.behaviours.find((b) => b.id === lid)?.label || lid;
  kv($("meta"), [
    ["Name", m.name], ["Tagline", m.subtitle || "—"], ["Category", m.category],
    ["Integration levels", (m.behaviour || []).map((b) => h("span", { class: "chip accent" }, label(b)))],
    ["Tags", (m.tags || []).map((t) => h("span", { class: "chip" }, t))],
    ["Description", h("div", { style: "white-space:pre-wrap" }, m.description)],
    ["Developer", m.author], ["License", m.license || "—"],
    ["Source code", m.source_code_url ? h("a", { href: m.source_code_url, target: "_blank", rel: "noopener noreferrer" }, m.source_code_url) : "—"],
  ]);
  kv($("detected"), [
    ["Manifest name", i.name || "—"], ["min_api", i.min_api || "—"],
    ["Files", `${i.files.length} · ${fmtSize(i.files.reduce((a, f) => a + f.size, 0))} unpacked`],
    ["webxdc APIs", i.detection.apis.length ? i.detection.apis.map((a) => h("span", { class: "chip accent" }, a)) : "none"],
    ["Suggested levels", i.detection.suggested_behaviour.map((b) => h("span", { class: "chip" }, label(b)))],
  ]);
  $("flags").replaceChildren(...i.detection.flags.map((f) => h("li", {}, f)));
}

// ---------- decision ----------
function renderVerify() {
  const claimed = new Set(data.meta.behaviour || []);
  $("verify").replaceChildren(...cfg.behaviours.filter((b) => claimed.has(b.id) || true).map((b) =>
    h("label", { hidden: !claimed.has(b.id) && !data.inspection.detection.suggested_behaviour.includes(b.id) },
      h("input", { type: "checkbox", value: b.id, checked: claimed.has(b.id) }),
      h("span", {}, b.label, claimed.has(b.id) ? "" : h("span", { class: "chip", style: "margin-left:6px" }, "not claimed"), h("small", {}, b.help)))));
  $("verify").append(h("button", { class: "btn small ghost", type: "button", onclick: (e) => {
    $("verify").querySelectorAll("label[hidden]").forEach((l) => (l.hidden = false)); e.target.remove();
  } }, "Show all levels"));
}

async function decide(kind) {
  const note = $("note").value.trim();
  const msg = $("decision-msg");
  try {
    if (kind === "approve") {
      const behaviour = [...$("verify").querySelectorAll("input:checked")].map((i) => i.value);
      const shotsNote = picked.length ? `${picked.length} screenshot(s)` : "no screenshots";
      if (!confirm(`Approve ${data.submission.name} with ${shotsNote} and merge the pull request? It goes live with the next store build.`)) return;
      showMsg(msg, "Committing screenshots and merging…", "warn");
      await api(`/api/review/submissions/${id}/approve`, { method: "POST", json: { screenshots: picked, behaviour, note } });
      showMsg(msg, "Approved and merged.", "ok");
    } else if (kind === "decline") {
      if (!confirm("Decline and close the pull request? Your note is posted publicly.")) return;
      await api(`/api/review/submissions/${id}/reject`, { method: "POST", json: { note } });
      showMsg(msg, "Declined.", "ok");
    } else {
      await api(`/api/review/submissions/${id}/comment`, { method: "POST", json: { body: note } });
      showMsg(msg, "Comment posted. The developer can upload a new version with their link.", "ok");
      return;
    }
    await load();
  } catch (e) { showMsg(msg, e.message); }
}
$("approve").addEventListener("click", () => decide("approve"));
$("decline").addEventListener("click", () => decide("decline"));
$("ask").addEventListener("click", () => decide("ask"));

// ---------- code viewer (Monaco, read-only) ----------
let monacoReady, editor, currentFile;

function loadMonaco() {
  return (monacoReady ||= new Promise((resolve) => {
    const base = data.monaco_base_url;
    const workerBase = new URL(base, location.href).href;
    window.MonacoEnvironment = {
      getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(
        `self.MonacoEnvironment={baseUrl:${JSON.stringify(workerBase + "/")}};importScripts(${JSON.stringify(workerBase + "/vs/base/worker/workerMain.js")});`)}`,
    };
    const s = document.createElement("script");
    s.src = `${base}/vs/loader.js`;
    s.onload = () => {
      window.require.config({ paths: { vs: `${base}/vs` } });
      window.require(["vs/editor/editor.main"], () => resolve(window.monaco), () => resolve(null));
    };
    s.onerror = () => resolve(null); // fall back to plain text
    document.head.append(s);
  }));
}

const LANG = { js: "javascript", mjs: "javascript", cjs: "javascript", ts: "typescript", html: "html", htm: "html", css: "css",
  json: "json", map: "json", md: "markdown", toml: "ini", svg: "xml", xml: "xml", webmanifest: "json" };

let codeOpened;
function openCode() {
  if (codeOpened) return codeOpened;
  const files = data.inspection.files;
  const text = (p) => /\.(html?|m?js|cjs|ts|css|json|map|md|toml|txt|svg|xml|webmanifest)$/i.test(p);
  $("tree").replaceChildren(...files.map((f) => h("button", { type: "button", dataset: { path: f.path }, disabled: !text(f.path),
    title: text(f.path) ? f.path : "binary file", onclick: () => openFile(f.path) }, h("span", {}, f.path), h("span", { class: "size" }, fmtSize(f.size)))));
  const first = files.find((f) => f.path === "index.html") || files.find((f) => text(f.path));
  codeOpened = first ? openFile(first.path) : Promise.resolve();
  return codeOpened;
}

async function openFile(path) {
  currentFile = path;
  $("tree").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.path === path));
  const [monaco, body] = await Promise.all([loadMonaco(), api(`/api/review/submissions/${id}/source?path=${encodeURIComponent(path)}`).catch((e) => `// ${e.message}`)]);
  if (currentFile !== path) return;
  const lang = LANG[path.split(".").pop().toLowerCase()] || "plaintext";
  if (!monaco) {
    $("editor").replaceChildren(h("pre", {}, body));
    return;
  }
  if (!editor) {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    editor = monaco.editor.create($("editor"), { readOnly: true, domReadOnly: true, automaticLayout: true, theme: dark ? "vs-dark" : "vs",
      minimap: { enabled: true }, wordWrap: $("wrap").checked ? "on" : "off", fontSize: 12, scrollBeyondLastLine: false,
      // the app's code is data: no links, no hovers that fetch anything
      links: false, hover: { enabled: false } });
  }
  const old = editor.getModel();
  editor.setModel(monaco.editor.createModel(body, lang));
  old?.dispose();
}
$("wrap").addEventListener("change", () => editor?.updateOptions({ wordWrap: $("wrap").checked ? "on" : "off" }));

// ---------- start ----------
load().then(() => {
  emulator = new Emulator($("peers"), data.sandbox_base, $("log"));
  emulator.mount();
  $("emu-reset").addEventListener("click", () => emulator.reset(true));
}).catch((e) => showMsg($("decision-msg"), e.message));
