"use strict";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

if (params.get("code")) {
  // back from GitHub: trade the one-time code for the app's credentials
  $("start").hidden = true;
  history.replaceState(null, "", location.pathname);
  api("/api/setup/github-app/convert", { method: "POST", json: { code: params.get("code"), state: params.get("state") || "" } })
    .then((r) => {
      $("result").hidden = false;
      $("install").href = `${r.html_url}/installations/new`;
      $("env").textContent = [
        "FORGE=github",
        `GITHUB_APP_ID=${r.id}`,
        `FORGE_WEBHOOK_SECRET=${r.webhook_secret}`,
        "FORGE_REPO=<owner>/<store repository>",
        "GITHUB_APP_PRIVATE_KEY_FILE=/etc/xdc-store/github-app.pem",
        "",
        "# contents of github-app.pem:",
        r.pem,
      ].join("\n");
    })
    .catch((e) => { $("start").hidden = false; showMsg($("msg"), e.message); });
}

$("gh-form").addEventListener("submit", async (e) => {
  if ($("gh-form").dataset.ready) return; // second pass: let the browser post to GitHub
  e.preventDefault();
  try {
    const r = await api("/api/setup/github-app/manifest", { method: "POST", json: { org: $("org").value.trim(), name: $("name").value } });
    $("manifest").value = r.manifest;
    $("gh-form").action = r.action;
    $("gh-form").dataset.ready = "1";
    $("gh-form").submit();
  } catch (err) { showMsg($("msg"), err.message); }
});
