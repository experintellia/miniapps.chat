"use strict";
// Guided submit form: upload → describe → integration levels → public PR.

const $ = (id) => document.getElementById(id);
let upload = null;      // token from /api/inspect
let detection = null;
let behaviours = [];

// what each level needs in the code, for gentle warnings
const NEEDS = {
  collaborative: ["sendUpdate", "Your code doesn't seem to call sendUpdate, which shared state needs."],
  realtime: ["joinRealtimeChannel", "Your code doesn't seem to call joinRealtimeChannel, which live updates need."],
  "live-only": ["joinRealtimeChannel", "Your code doesn't seem to call joinRealtimeChannel."],
};

(async function init() {
  const cfg = await config();
  $("max-mb").textContent = cfg.max_xdc_mb;
  document.querySelectorAll(".forge-name").forEach((el) => (el.textContent = cfg.forge === "no forge" ? "the store's repository" : cfg.forge));
  if (cfg.store_url) { $("store-link").href = cfg.store_url; $("store-link").hidden = false; }
  $("category").append(h("option", { value: "" }, "Choose…"), ...cfg.categories.map((c) => h("option", { value: c.id }, c.label)));
  behaviours = cfg.behaviours;
})();

// ---------- step 1: upload ----------
const drop = $("drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  if (e.dataTransfer.files[0]) inspect(e.dataTransfer.files[0]);
});
$("file").addEventListener("change", () => $("file").files[0] && inspect($("file").files[0]));

async function inspect(file) {
  showMsg($("upload-msg"), "Reading the app…", "warn");
  const form = new FormData();
  form.append("xdc", file);
  try {
    const r = await api("/api/inspect", { method: "POST", form });
    upload = r.upload;
    detection = r.inspection.detection;
    showMsg($("upload-msg"), "");
    showInspection(file, r);
    prefill(r.inspection);
    $("form").hidden = false;
  } catch (e) {
    showMsg($("upload-msg"), e.message);
  }
}

function showInspection(file, r) {
  const i = r.inspection;
  $("inspection").hidden = false;
  $("i-file").textContent = `${file.name} · ${fmtSize(r.size)}`;
  $("i-name").textContent = i.name || "(no name in manifest.toml)";
  $("i-files").textContent = `${i.files.length} files${i.has_icon ? ", with icon" : ", no icon.png (the store shows a placeholder)"}`;
  $("i-apis").replaceChildren(...(i.detection.apis.length ? i.detection.apis.map((a) => h("span", { class: "chip accent" }, a)) : ["none"]));
  $("i-flags-wrap").hidden = !i.detection.flags.length;
  $("i-flags").replaceChildren(...i.detection.flags.map((f) => h("li", {}, f)));
}

function prefill(i) {
  if (!$("name").value && i.name) $("name").value = i.name;
  if (!$("app_id").value) $("app_id").value = slug(i.name || "");
  if (!$("source_code_url").value && i.source_code_url) $("source_code_url").value = i.source_code_url;
  const suggested = new Set(i.detection.suggested_behaviour);
  $("levels").replaceChildren(...behaviours.map((b) => {
    const box = h("input", { type: "checkbox", value: b.id, checked: suggested.has(b.id), onchange: levelsChanged });
    return h("label", { class: "level" + (suggested.has(b.id) ? " on" : "") }, box,
      h("span", {}, h("b", {}, b.label, suggested.has(b.id) ? h("span", { class: "chip ok" }, "found in code") : null), h("span", { class: "d" }, b.help)));
  }));
  levelsChanged();
}

function chosenLevels() {
  return [...$("levels").querySelectorAll("input:checked")].map((i) => i.value);
}

function levelsChanged() {
  $("levels").querySelectorAll("label").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked));
  const warnings = chosenLevels().filter((l) => NEEDS[l] && !detection.apis.includes(NEEDS[l][0])).map((l) => NEEDS[l][1]);
  const chosen = chosenLevels();
  if (chosen.includes("this-device-only") && chosen.includes("collaborative"))
    warnings.push("“This device only” and “Shared with the chat” rarely go together.");
  showMsg($("level-warn"), warnings.join(" "), "warn");
}

// ---------- submit ----------
$("accept").addEventListener("change", () => {
  $("submit").disabled = !$("accept").checked;
  $("submit-hint").hidden = $("accept").checked;
});
$("name").addEventListener("input", () => {
  if (!$("app_id").dataset.touched) $("app_id").value = slug($("name").value);
});
$("app_id").addEventListener("input", () => ($("app_id").dataset.touched = "1"));

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("submit");
  const body = {
    upload,
    app_id: $("app_id").value.trim(),
    name: $("name").value.trim(),
    subtitle: $("subtitle").value.trim(),
    description: $("description").value.trim(),
    category: $("category").value,
    behaviour: chosenLevels(),
    tags: $("tags").value.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
    source_code_url: $("source_code_url").value.trim(),
    license: $("license").value.trim(),
    author: $("author").value.trim(),
    notes_for_reviewer: $("notes_for_reviewer").value.trim(),
    accept_public: $("accept").checked,
  };
  btn.disabled = true;
  showMsg($("submit-msg"), "Opening the pull request…", "warn");
  try {
    const r = await api("/api/submit", { method: "POST", json: body });
    $("form").hidden = true;
    $("step-upload").hidden = true;
    $("done").hidden = false;
    if (r.pr_url) { $("pr-link").href = r.pr_url; $("pr-link").textContent = r.pr_url; }
    else $("pr-link").textContent = "(no forge configured on this server: kept locally)";
    $("manage-link").value = r.manage_url;
    $("manage-open").href = r.manage_url;
    window.scrollTo(0, 0);
  } catch (err) {
    showMsg($("submit-msg"), err.message);
    btn.disabled = false;
  }
});

$("copy").addEventListener("click", async () => {
  $("manage-link").select();
  try { await navigator.clipboard.writeText($("manage-link").value); $("copy").textContent = "Copied"; } catch {}
});
