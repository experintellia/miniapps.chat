// Downloads per app, most in the last 30 days first. The bar compares an app with the top one.
const $ = (s) => document.querySelector(s);

function row(app, top) {
  const tr = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  const bar = document.createElement("span");
  bar.className = "bar";
  bar.style.width = `${top ? (100 * app.last30) / top : 0}%`;
  name.append(app.app, bar);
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
  if (res.status === 403) { $("#note").textContent = "Only reviewers can see this."; return; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { apps, counting } = await res.json();
  $("#note").textContent = !counting ? "Downloads aren't counted at the moment: XDCSTORE_APPS isn't set on this server."
    : apps.length ? "" : "No downloads counted yet.";
  $("#rows").replaceChildren(...apps.map((a) => row(a, apps[0].last30)));
  $("#card").hidden = !apps.length;
}
load().catch((e) => { $("#note").textContent = `Couldn't load the numbers: ${e.message}`; });
