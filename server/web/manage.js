"use strict";
// The private manage page: the token lives in the URL fragment and goes out only as a header.
const $ = (id) => document.getElementById(id);
const id = location.pathname.split("/").pop();
const token = location.hash.slice(1);
const auth = { "x-manage-token": token };

async function load() {
  try {
    const s = await api(`/api/manage/${id}`, { headers: auth });
    $("title").textContent = s.name;
    $("status").replaceChildren(statusChip(s.status));
    $("version").textContent = s.version;
    $("pr").replaceChildren(s.pr_url ? h("a", { href: s.pr_url, target: "_blank", rel: "noopener" }, s.pr_url) : "—");
    $("checks").replaceChildren(checksChip(s.checks_state), s.checks_url ? h("a", { href: s.checks_url, target: "_blank", rel: "noopener", class: "small" }, " details") : "");
    $("note").textContent = s.review_note || "—";
    $("updated").textContent = fmtTime(s.updated_at);
    $("status-card").hidden = false;
    $("update-card").hidden = s.status !== "pending";
  } catch (e) {
    $("title").textContent = "Submission";
    showMsg($("msg"), e.message);
  }
}

$("file").addEventListener("change", async () => {
  const form = new FormData();
  form.append("xdc", $("file").files[0]);
  showMsg($("up-msg"), "Uploading…", "warn");
  try {
    const r = await api(`/api/manage/${id}/version`, { method: "POST", form, headers: auth });
    showMsg($("up-msg"), `Version ${r.version} uploaded. Checks run again.`, "ok");
    load();
  } catch (e) { showMsg($("up-msg"), e.message); }
});

$("withdraw").addEventListener("click", async () => {
  if (!confirm("Withdraw this submission? The pull request is closed; it stays in the public history.")) return;
  try { await api(`/api/manage/${id}/withdraw`, { method: "POST", headers: auth }); load(); }
  catch (e) { showMsg($("up-msg"), e.message); }
});

load();
