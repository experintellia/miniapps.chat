// Small helpers shared by all pages. User and app data only ever reach the DOM as text.
"use strict";

/** h("div", {class: "x", onclick}, "text", child) */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

async function api(path, { method = "GET", json, form, headers = {} } = {}) {
  const opts = { method, headers: { "x-requested-with": "xdc-store", ...headers }, credentials: "same-origin" };
  if (json !== undefined) { opts.body = JSON.stringify(json); opts.headers["content-type"] = "application/json"; }
  if (form) opts.body = form;
  const res = await fetch(path, opts);
  const type = res.headers.get("content-type") || "";
  const body = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && location.pathname.startsWith("/review")) location.href = "/review/login";
    throw new Error((body && body.error) || `${res.status} ${res.statusText}`);
  }
  return body;
}

let _config;
function config() { return (_config ||= api("/api/config")); }

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTime(unix) {
  return new Date(unix * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function slug(s) {
  return (s || "").toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 40);
}

const STATUS_CHIP = { pending: "accent", approved: "ok", rejected: "bad", withdrawn: "" };
const CHECKS_LABEL = { missing: "No checks yet", running: "Checks running", succeeded: "Checks passed", failed: "Checks failed" };
const CHECKS_CHIP = { missing: "", running: "accent", succeeded: "ok", failed: "bad" };

function statusChip(status) { return h("span", { class: `chip ${STATUS_CHIP[status] ?? ""}` }, status); }
function checksChip(state) { return h("span", { class: `chip ${CHECKS_CHIP[state] ?? ""}` }, CHECKS_LABEL[state] || state); }

function showMsg(el, text, kind = "error") {
  el.replaceChildren();
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `msg ${kind}`;
  el.textContent = text;
}
