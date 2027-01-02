// Downloads per app, most in the last 30 days first. The bar compares an app with the top one.
const $ = (s) => document.querySelector(s);

function row(app, top, known) {
  const info = known[app.app] || {};
  const tr = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  const bar = document.createElement("span");
  bar.className = "bar";
  bar.style.width = `${top ? (100 * app.last30) / top : 0}%`;
  const text = document.createElement("span");
  text.append(info.name || app.app, bar);
  const line = document.createElement("span");
  line.className = "app-line";
  if (info.icon) {
    const icon = document.createElement("img");
    Object.assign(icon, { className: "app-icon-s", src: info.icon, alt: "", width: 36, height: 36, loading: "lazy" });
    line.append(icon);
  }
  line.append(text);
  name.append(line);
  tr.append(name, ...[app.last30, app.total].map((n) => {
    const td = document.createElement("td");
    td.className = "num";
    td.textContent = n.toLocaleString("en");
    return td;
  }));
  return tr;
}

async function load() {
  const res = await fetch("/api/downloads");
  if (res.status === 401) { location.href = "/login?next=/downloads"; return; }
  if (res.status === 403 && !res.headers.get("x-passkey")) { $("#note").textContent = "Only reviewers can see this."; return; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { apps, counting } = await res.json();
  const json = (path) => fetch(path).then((r) => (r.ok ? r.json() : {}), () => ({}));
  const [{ apps: known = {} }, me] = await Promise.all([json("/api/moderation/apps"), json("/api/me")]);
  if (me.role) $("#me").textContent = `${me.name || "Unnamed account"} · ${me.role}`;
  $("#note").textContent = !counting ? "Downloads aren't counted at the moment: XDCSTORE_APPS isn't set on this server."
    : apps.length ? "" : "No downloads counted yet.";
  $("#rows").replaceChildren(...apps.map((a) => row(a, apps[0].last30, known)));
  $("#card").hidden = !apps.length;
}
load().catch((e) => { $("#note").textContent = `Couldn't load the numbers: ${e.message}`; });
