"use strict";
const $ = (id) => document.getElementById(id);
let all = [];
let filter = "pending";

function render() {
  const rows = all.filter((s) => filter === "all" || s.status === filter);
  $("empty").hidden = rows.length > 0;
  $("rows").replaceChildren(...rows.map((s) => h("tr", {},
    h("td", {}, h("a", { href: `/review/${s.id}` }, h("b", {}, s.name)), h("div", { class: "muted small mono" }, `${s.app_id} · v${s.version}`)),
    h("td", {}, s.author || ""),
    h("td", {}, statusChip(s.status)),
    h("td", {}, checksChip(s.checks_state)),
    h("td", { class: "small muted" }, fmtTime(s.updated_at)))));
  $("filters").replaceChildren(...["pending", "approved", "rejected", "withdrawn", "all"].map((f) =>
    h("button", { class: "btn small" + (f === filter ? " on" : ""), type: "button", onclick: () => { filter = f; render(); } },
      f, f === "all" ? "" : ` (${all.filter((s) => s.status === f).length})`)));
}

(async () => {
  all = (await api("/api/review/submissions")).submissions;
  render();
})();

$("logout").addEventListener("click", async () => { await api("/api/review/logout", { method: "POST" }); location.href = "/review/login"; });
