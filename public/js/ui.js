// Small UI helpers shared by every page.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export const peso = n => "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = n => Number(n || 0).toLocaleString("en-PH", { maximumFractionDigits: 2 });

const pad = n => String(n).padStart(2, "0");
export function currentMonth() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
export function today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function shiftMonth(m, delta) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function monthLabel(m, short = false) {
  if (!m) return "—";
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString("en-US", { month: short ? "short" : "long", year: "numeric" });
}
export function fmtDate(s) {
  if (!s) return "—";
  const [y, m, d] = String(s).split("-");
  return d ? `${m}/${d}/${y}` : s;
}
/** Accepts 12/1/2025, 12/01/2025 or 2025-12-01 → 2025-12-01 */
export function normalizeDate(v) {
  if (!v) return "";
  v = String(v).trim();
  let m;
  if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) {
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${y}-${pad(m[1])}-${pad(m[2])}`;
  }
  return "";
}

const TONES = {
  PASSED: "ok", PENDING: "warn", FAILED: "bad", YES: "ok", NO: "bad",
  submitted: "warn", verified: "ok", returned: "bad", missing: "muted",
  pending: "warn", released: "ok", completed: "ok",
  in: "ok", out: "dark", monthly: "gold", event: "dark",
};
const LABELS = { submitted: "For review", verified: "Verified", returned: "Returned", missing: "Not submitted",
  pending: "Pending", released: "Released", completed: "Completed", in: "Money in", out: "Money out",
  monthly: "Monthly reward", event: "Event award" };
export function badge(value, tone) {
  if (!value) return '<span class="muted">—</span>';
  return `<span class="badge badge-${tone || TONES[value] || "muted"}">${esc(LABELS[value] || value)}</span>`;
}

export function toast(msg, type = "ok") {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
  const t = document.createElement("div");
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.classList.add("out"), 3200);
  setTimeout(() => t.remove(), 3600);
}

export function friendlyError(e) {
  const code = e?.code || "";
  const map = {
    "auth/invalid-credential": "Incorrect ID / email or password.",
    "auth/invalid-login-credentials": "Incorrect ID / email or password.",
    "auth/wrong-password": "Incorrect password.",
    "auth/user-not-found": "No account found.",
    "auth/invalid-email": "Please enter a valid email.",
    "auth/email-already-in-use": "This SID already has a login account.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
    "auth/network-request-failed": "No internet connection.",
    "auth/requires-recent-login": "Please sign out and sign in again, then retry.",
    "permission-denied": "You don't have permission to do that.",
    "unavailable": "Can't reach the server. Check your internet connection.",
  };
  return map[code] || e?.message || "Something went wrong.";
}

const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.8-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
/** Adds a show/hide (eye) button to every password box inside root. */
export function enhancePasswords(root = document) {
  $$('input[type="password"]', root).forEach(input => {
    if (input.closest(".pw-wrap")) return;
    const wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pw-toggle";
    btn.setAttribute("aria-label", "Show password");
    btn.innerHTML = EYE;
    btn.onclick = () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.innerHTML = show ? EYE_OFF : EYE;
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      input.focus();
    };
    wrap.appendChild(btn);
  });
  // hide passwords again when a form is submitted
  $$("form", root).forEach(f => {
    if (f.dataset.pwReset) return;
    f.dataset.pwReset = "1";
    f.addEventListener("submit", () => $$(".pw-wrap input", f).forEach(i => {
      if (i.type === "text") { i.type = "password"; const b = i.nextElementSibling; b.innerHTML = EYE; b.setAttribute("aria-label", "Show password"); }
    }));
  });
}

export function closeModal() { $("#modal")?.remove(); }

export function openModal({ title, body, footer = "", size = "" }) {
  closeModal();
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  wrap.id = "modal";
  wrap.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">×</button></div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ""}
    </div>`;
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) closeModal(); });
  wrap.addEventListener("click", e => { if (e.target.closest("[data-close]")) closeModal(); });
  document.body.appendChild(wrap);
  enhancePasswords(wrap);
  setTimeout(() => wrap.querySelector("input:not([readonly]),select,textarea")?.focus(), 30);
  return wrap;
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

export function confirmDialog(message, { okText = "Confirm", danger = false } = {}) {
  return new Promise(resolve => {
    const m = openModal({
      title: "Please confirm",
      body: `<p>${esc(message)}</p>`,
      footer: `<button class="btn btn-ghost" data-close>Cancel</button>
               <button class="btn ${danger ? "btn-danger" : "btn-gold"}" id="cfmOk">${esc(okText)}</button>`,
      size: "sm",
    });
    let done = false;
    $("#cfmOk", m).onclick = () => { done = true; closeModal(); resolve(true); };
    new MutationObserver((_, obs) => { if (!document.body.contains(m)) { obs.disconnect(); if (!done) resolve(false); } })
      .observe(document.body, { childList: true });
  });
}

/** Reads every [name] field inside a container into an object. */
export function formValues(root) {
  const out = {};
  $$("[name]", root).forEach(el => {
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "number") out[el.name] = el.value === "" ? 0 : Number(el.value);
    else out[el.name] = el.value.trim();
  });
  return out;
}

/** Runs an async action with the button disabled; shows errors as a toast. */
export async function busy(btn, fn, label = "Saving…") {
  const text = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = label; }
  try { return await fn(); }
  catch (e) { console.error(e); toast(friendlyError(e), "error"); }
  finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.textContent = text; } }
}

export function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}

export function downloadCSV(filename, rows) {
  const csv = rows.map(r => r.map(v => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function field(label, control, hint = "") {
  return `<label class="field"><span>${esc(label)}</span>${control}${hint ? `<small>${hint}</small>` : ""}</label>`;
}

// Installable app: register the service worker on every page.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
