import {
  auth, db, onAuthStateChanged, signOut, collection, doc, onSnapshot, addDoc, setDoc, updateDoc,
  deleteDoc, writeBatch, serverTimestamp, isAdmin, cleanSid,
} from "./firebase.js";
import { AGENCY_NAME, AGENCIES } from "./firebase-config.js";
import { DEFAULT_RULES, NO_RECRUITER, rulesFrom, tier, slug, hostBonus, recruiterTotals } from "./referral.js";
import {
  $, $$, esc, peso, num, toast, openModal, closeModal, confirmDialog, formValues, busy, friendlyError,
  currentMonth, shiftMonth, monthLabel, today, fmtDate, normalizeDate, badge, parseCSV, downloadCSV, field,
} from "./ui.js";

/* ============================== State ============================== */
const COLS = ["broadcasters", "recruiters", "reports", "rewards", "transactions", "referralPayouts", "settings", "events"];
const S = {
  broadcasters: [], recruiters: [], reports: [], rewards: [], transactions: [], referralPayouts: [], settings: [], events: [],
  month: currentMonth(), view: null, agency: localStorage.getItem("agencyFilter") || "",
  f: { bSearch: "", bStatus: "", rSearch: "", rStatus: "", wSearch: "", wType: "", wStatus: "", cSearch: "", cDir: "", recSearch: "" },
};

const sum = (arr, f) => arr.reduce((t, x) => t + (Number(f(x)) || 0), 0);
const norm = s => String(s || "").trim().toUpperCase();
const find = (list, id) => S[list].find(x => x.id === id);
/** The roster record for a report/reward — by its id, or by SID # if the host was deleted and re-imported. */
const hostOf = x => find("broadcasters", x?.broadcasterId) || (x?.sid ? S.broadcasters.find(b => b.sid === x.sid) : null);
/* ---- Agencies ---- */
const AG = Object.fromEntries(AGENCIES.map(a => [a.id, a]));
const agencyName = id => AG[id]?.name || "Unassigned";
const agencyShort = id => AG[id]?.short || "Unassigned";
const agencyOf = x => x?.agency || hostOf(x)?.agency || "";
const agencyBadge = id => badge(agencyShort(id), String(id).startsWith("oxymoron") ? "dark" : id ? "gold" : "muted");
const agencyOptions = (sel, { blank = "" } = {}) =>
  (blank ? `<option value="">${esc(blank)}</option>` : "") +
  AGENCIES.map(a => `<option value="${a.id}" ${sel === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("");
/** Records visible under the agency switcher (recruiters with no agency show everywhere). */
const A = list => !S.agency ? S[list] : S[list].filter(x =>
  list === "recruiters" ? !x.agency || x.agency === S.agency || S.broadcasters.some(b => b.agency === S.agency && norm(b.recruiter) === norm(x.name))
  : list === "events" ? !x.agency || x.agency === S.agency
  : agencyOf(x) === S.agency);
const inMonth = list => A(list).filter(x => x.month === S.month);
const userNum = id => parseInt(String(id || "").replace(/\D/g, ""), 10) || 0;
const agOrder = id => { const i = AGENCIES.findIndex(a => a.id === id); return i < 0 ? 99 : i; };
const hostsSorted = () => [...A("broadcasters")].sort((a, b) => agOrder(a.agency) - agOrder(b.agency) || userNum(a.userId) - userNum(b.userId) || String(a.name).localeCompare(b.name));
const matches = (q, ...vals) => !q || vals.some(v => String(v ?? "").toLowerCase().includes(q.toLowerCase()));
const emptyRow = (cols, text) => `<tr class="empty"><td colspan="${cols}">${esc(text)}</td></tr>`;
const HOST_LEVELS = ["S-LEVEL", "A-LEVEL", "B-LEVEL", "C-LEVEL", "D-LEVEL"];
const IN_CATEGORIES = ["Agency earnings", "Platform payout", "Event prize", "Other income"];
const OUT_CATEGORIES = ["Monthly reward", "Event award", "Host salary", "Referral bonus", "Recruiter commission", "Operating expense", "Other expense"];

async function run(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); }
  catch (e) { console.error(e); toast(friendlyError(e), "error"); }
}

$$("[data-agency]").forEach(e => (e.textContent = AGENCY_NAME));
document.title = `Admin · ${AGENCY_NAME}`;

/* ============================== Auth ============================== */
onAuthStateChanged(auth, async user => {
  if (!user) return location.replace("index.html");
  try {
    if (!(await isAdmin(user.uid))) { await signOut(auth); return location.replace("index.html?e=notadmin"); }
  } catch (e) { $("#view").innerHTML = `<div class="alert alert-bad">${esc(friendlyError(e))}</div>`; return; }
  $("#adminEmail").textContent = user.email;
  start();
});

let started = false;
function start() {
  if (started) return;
  started = true;
  const loaded = new Set();
  COLS.forEach(c => onSnapshot(collection(db, c),
    snap => { S[c] = snap.docs.map(d => ({ id: d.id, ...d.data() })); loaded.add(c); refresh(); if (loaded.size === COLS.length) scheduleSync(); },
    err => toast(friendlyError(err), "error")));
  $("#agencySelect").innerHTML = agencyOptions(S.agency, { blank: "All agencies" });
  $("#agencySelect").value = AG[S.agency] ? S.agency : (S.agency = "");
  $("#agencySelect").onchange = e => { S.agency = e.target.value; localStorage.setItem("agencyFilter", S.agency); header(); refresh(); };
  $("#monthInput").value = S.month;
  $("#monthInput").addEventListener("change", e => e.target.value && setMonth(e.target.value));
  $("#prevMonth").onclick = () => setMonth(shiftMonth(S.month, -1));
  $("#nextMonth").onclick = () => setMonth(shiftMonth(S.month, 1));
  $("#logoutBtn").onclick = () => signOut(auth);
  window.addEventListener("hashchange", route);
  route();
}
/** Copies each host's current recruiter + agency onto their reports so recruiters can see them. */
let syncTimer = null, syncing = false;
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncReports, 1500); }
async function syncReports() {
  if (syncing) return;
  const ops = [];
  const ids = new Set(S.reports.map(r => r.id));
  S.reports.forEach(r => {
    const b = hostOf(r);
    if (!b) return;
    const want = { broadcasterId: b.id, sid: b.sid, userId: b.userId, name: b.name, recruiter: norm(b.recruiter), agency: b.agency || "" };
    if (r.broadcasterId !== b.id) {
      // host was deleted and re-imported: move the report to the new host's id (reports are stored as <hostId>_<month>)
      const newId = `${b.id}_${r.month}`;
      if (ids.has(newId)) return; // the host already has a report for that month under the new id — keep both, admin can check
      ids.add(newId);
      const { id, ...data } = r;
      ops.push(bt => bt.set(doc(db, "reports", newId), { ...data, ...want }));
      ops.push(bt => bt.delete(doc(db, "reports", r.id)));
    } else if ((r.recruiter ?? null) !== want.recruiter || (r.agency || "") !== want.agency) {
      ops.push(bt => bt.update(doc(db, "reports", r.id), { recruiter: want.recruiter, agency: want.agency }));
    }
  });
  S.rewards.forEach(w => {
    const b = hostOf(w);
    if (b && w.broadcasterId !== b.id) ops.push(bt => bt.update(doc(db, "rewards", w.id), { broadcasterId: b.id, agency: b.agency || "", userId: b.userId, name: b.name }));
  });
  if (!ops.length) return;
  syncing = true;
  try {
    for (let i = 0; i < ops.length; i += 450) {
      const batch = writeBatch(db);
      ops.slice(i, i + 450).forEach(op => op(batch));
      await batch.commit();
    }
  } catch (e) { console.warn("report sync", e); }
  finally { syncing = false; }
}
function setMonth(m) { S.month = m; $("#monthInput").value = m; header(); refresh(); }

/* ============================== Router ============================== */
const VIEWS = {
  dashboard:    { title: "Dashboard",    sub: "Agency overview",                       month: true,  mount: mountDashboard,    update: updateDashboard },
  calendar:     { title: "Calendar",     sub: "Events and activities each month",      month: true,  mount: mountCalendar,     update: updateCalendar },
  broadcasters: { title: "Broadcasters", sub: "Master roster of all hosts",            month: false, mount: mountBroadcasters, update: updateBroadcasters },
  reports:      { title: "Host Reports", sub: "Coins, live days and live hours",       month: true,  mount: mountReports,      update: updateReports },
  rewards:      { title: "Rewards",      sub: "Monthly rewards and event awards",      month: true,  mount: mountRewards,      update: updateRewards },
  recruiters:   { title: "Recruiters",   sub: "Recruiters, their hosts and commissions", month: true, mount: mountRecruiters,  update: updateRecruiters },
  referrals:    { title: "Referral Bonus", sub: "Recruiters' monthly referral bonuses", month: true, mount: mountReferrals, update: updateReferrals },
  cashflow:     { title: "Cash Flow",    sub: "Money in and money out",                month: true,  mount: mountCashflow,     update: updateCashflow },
};
function route() {
  closeModal();
  const key = location.hash.slice(1);
  S.view = VIEWS[key] ? key : "dashboard";
  $$(".nav a").forEach(a => a.classList.toggle("active", a.dataset.view === S.view));
  header();
  const el = $("#view");
  const fresh = el.cloneNode(false); // drop old listeners
  el.replaceWith(fresh);
  VIEWS[S.view].mount(fresh);
  VIEWS[S.view].update();
}
function header() {
  const v = VIEWS[S.view];
  $("#viewTitle").textContent = v.title;
  $("#viewSub").textContent = [v.sub, S.agency ? agencyName(S.agency) : "All agencies", v.month ? monthLabel(S.month) : ""].filter(Boolean).join(" · ");
  $("#monthPicker").hidden = !v.month;
}
function refresh() { if (S.view) VIEWS[S.view].update(); }

/** Binds a click handler for [data-act] buttons inside a view. */
function onAct(el, handlers) {
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-act]");
    if (b && handlers[b.dataset.act]) handlers[b.dataset.act](b.dataset.id, b);
  });
}
function bindFilter(id, key, update) {
  const el = $("#" + id);
  el.value = S.f[key];
  el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => { S.f[key] = el.value; update(); });
}

/* ============================== Dashboard ============================== */
function mountDashboard(el) {
  el.innerHTML = `
    <div class="stats six" id="dStats"></div>
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Money in vs money out</h3>
          <div class="legend"><span><i style="background:var(--gold)"></i>In</span><span><i style="background:var(--black)"></i>Out</span></div></div>
        <div class="bars" id="dChart"></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Top hosts by coins</h3><a href="#reports" class="link">All reports →</a></div>
        <div id="dTop"></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3>Upcoming events</h3><a href="#calendar" class="link">Open calendar →</a></div>
      <div id="dEvents"></div>
    </div>
    <div class="card" id="dAgencyCard">
      <div class="card-head"><h3>By agency</h3><span class="muted small">Pick an agency at the top to see only its numbers</span></div>
      <div class="table-wrap" id="dAgency"></div>
    </div>
    <div class="card">
      <div class="card-head"><h3>Pending rewards to release</h3><a href="#rewards" class="link">Manage rewards →</a></div>
      <div class="table-wrap" id="dPending"></div>
    </div>`;
  onAct(el, { release: id => releaseReward(find("rewards", id)) });
}
function updateDashboard() {
  const tx = inMonth("transactions").filter(t => t.status !== "pending");
  const moneyIn = sum(tx.filter(t => t.direction === "in"), t => t.amount);
  const moneyOut = sum(tx.filter(t => t.direction === "out"), t => t.amount);
  const net = moneyIn - moneyOut;
  const allPending = A("rewards").filter(r => r.status === "pending");
  const reps = inMonth("reports");
  const hostsAll = A("broadcasters");
  const active = hostsAll.filter(b => b.status === "PASSED");
  const registered = hostsAll.filter(b => b.uid).length;

  $("#dStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Net this month</div><div class="stat-value">${peso(net)}</div><div class="stat-foot">${peso(moneyIn)} in · ${peso(moneyOut)} out</div></div>
    <div class="stat"><div class="stat-label">Money in</div><div class="stat-value pos">${peso(moneyIn)}</div><div class="stat-foot">Completed this month</div></div>
    <div class="stat"><div class="stat-label">Money out</div><div class="stat-value">${peso(moneyOut)}</div><div class="stat-foot">Hosts, recruiters &amp; expenses</div></div>
    <div class="stat goldish"><div class="stat-label">Pending rewards</div><div class="stat-value">${peso(sum(allPending, r => r.amount))}</div><div class="stat-foot">${allPending.length} waiting for release</div></div>
    <div class="stat"><div class="stat-label">Reports in</div><div class="stat-value">${reps.length} / ${active.length}</div><div class="stat-foot">${num(sum(reps, r => r.coins))} coins · ${num(sum(reps, r => r.hours))} hrs</div></div>
    <div class="stat"><div class="stat-label">Hosts</div><div class="stat-value">${hostsAll.length}</div><div class="stat-foot">${registered} registered · ${active.length} passed</div></div>`;

  const months = [-5, -4, -3, -2, -1, 0].map(d => shiftMonth(S.month, d));
  const data = months.map(m => {
    const t = A("transactions").filter(x => x.month === m && x.status !== "pending");
    return { m, i: sum(t.filter(x => x.direction === "in"), x => x.amount), o: sum(t.filter(x => x.direction === "out"), x => x.amount) };
  });
  const max = Math.max(1, ...data.flatMap(d => [d.i, d.o]));
  $("#dChart").innerHTML = data.map(d => `
    <div class="bar-col ${d.m === S.month ? "current" : ""}" title="${monthLabel(d.m)}: in ${peso(d.i)}, out ${peso(d.o)}">
      <div class="bar-pair"><div class="bar in" style="height:${(d.i / max) * 100}%"></div><div class="bar out" style="height:${(d.o / max) * 100}%"></div></div>
      <div class="bar-label">${monthLabel(d.m, true).split(" ")[0]}</div>
    </div>`).join("");

  const top = [...reps].sort((a, b) => (b.coins || 0) - (a.coins || 0)).slice(0, 6);
  $("#dTop").innerHTML = top.length ? `
    <table class="table table-plain"><thead><tr><th>#</th><th>Host</th><th class="num">Coins</th><th class="num">Hours</th><th class="num">Days</th></tr></thead>
    <tbody>${top.map((r, i) => `<tr><td><span class="rank ${i === 0 ? "r1" : ""}">${i + 1}</span></td>
      <td><div class="strong">${esc(r.name)}</div><div class="muted small">${esc(r.userId)}</div></td>
      <td class="num strong">${num(r.coins)}</td><td class="num">${num(r.hours)}</td><td class="num">${num(r.days)}</td></tr>`).join("")}</tbody></table>`
    : `<div class="empty-state">No reports submitted for ${monthLabel(S.month)} yet.</div>`;

  const up = A("events").filter(e => (e.endDate || e.date) >= today()).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  $("#dEvents").innerHTML = up.length ? `<div class="agenda">${up.map(agendaItem).join("")}</div>`
    : `<div class="empty-state">No upcoming events. <a href="#calendar" class="link">Add one in the Calendar</a>.</div>`;
  $("#dAgencyCard").hidden = !!S.agency;
  if (!S.agency) {
    const ids = [...AGENCIES.map(a => a.id), ...(S.broadcasters.some(b => !AG[b.agency]) ? [""] : [])];
    $("#dAgency").innerHTML = `<table class="table table-plain"><thead><tr><th>Agency</th><th class="num">Hosts</th><th class="num">Reports</th><th class="num">Coins</th><th class="num">Live hours</th><th class="num">Money in</th><th class="num">Money out</th><th class="num">Pending rewards</th></tr></thead><tbody>
      ${ids.map(id => {
        const own = x => (agencyOf(x) || "") === id;
        const t = tx.filter(own), rp = reps.filter(own);
        return `<tr><td class="strong">${esc(agencyName(id))}</td>
          <td class="num">${S.broadcasters.filter(own).length}</td><td class="num">${rp.length}</td>
          <td class="num">${num(sum(rp, r => r.coins))}</td><td class="num">${num(sum(rp, r => r.hours))}</td>
          <td class="num pos">${peso(sum(t.filter(x => x.direction === "in"), x => x.amount))}</td>
          <td class="num">${peso(sum(t.filter(x => x.direction === "out"), x => x.amount))}</td>
          <td class="num">${peso(sum(allPending.filter(own), r => r.amount))}</td></tr>`;
      }).join("")}</tbody></table>`;
  }
  const pend = [...allPending].sort((a, b) => String(a.month).localeCompare(b.month)).slice(0, 8);
  $("#dPending").innerHTML = `<table class="table table-plain"><thead><tr><th>Host</th><th>Reward</th><th>Month</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${pend.length ? pend.map(r => `<tr><td><div class="strong">${esc(r.name)}</div>${S.agency ? "" : `<div class="muted small">${esc(agencyShort(agencyOf(r)))}</div>`}</td><td>${badge(r.type)} ${r.title && !["Monthly reward", "Event award"].includes(r.title) ? `<span class="muted">${esc(r.title)}</span>` : ""}</td>
      <td>${monthLabel(r.month)}</td><td class="num strong">${peso(r.amount)}</td>
      <td class="actions"><button class="btn btn-gold btn-sm" data-act="release" data-id="${r.id}">Release</button></td></tr>`).join("")
      : emptyRow(5, "Nothing pending — all rewards are released.")}</tbody></table>`;
}

/* ============================== Broadcasters ============================== */
function mountBroadcasters(el) {
  el.innerHTML = `
    <div class="toolbar">
      <div class="search"><input id="bSearch" placeholder="Search name, User ID, SID # or recruiter"></div>
      <select id="bStatus"><option value="">All status</option><option>PASSED</option><option>PENDING</option><option>FAILED</option></select>
      <div class="spacer"></div>
      <button class="btn btn-danger" data-act="delSel" id="delSelBtn" hidden>Delete selected</button>
      <button class="btn btn-outline" data-act="export">Export CSV</button>
      <button class="btn btn-outline" data-act="import">Import CSV</button>
      <button class="btn btn-gold" data-act="add">+ Add Broadcaster</button>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th class="sel"><input type="checkbox" id="bAll" title="Select all shown"></th><th>Agency</th><th>User ID</th><th>SID #</th><th>Broadcaster Name</th><th>Recruiter</th><th>Audition Date</th><th>Status</th><th>Contract Date</th><th>Orientation</th><th>Host Level</th><th>Account</th><th></th></tr></thead>
      <tbody id="bBody"></tbody></table></div></div>
    <p class="muted small" id="bCount"></p>`;
  bindFilter("bSearch", "bSearch", updateBroadcasters);
  bindFilter("bStatus", "bStatus", updateBroadcasters);
  S.sel = new Set();
  el.addEventListener("change", e => {
    if (e.target.id === "bAll") {
      shownHosts().forEach(b => (e.target.checked ? S.sel.add(b.id) : S.sel.delete(b.id)));
      updateBroadcasters();
    } else if (e.target.matches("[data-sel]")) {
      e.target.checked ? S.sel.add(e.target.dataset.sel) : S.sel.delete(e.target.dataset.sel);
      updateSelection();
    }
  });
  onAct(el, {
    delSel: () => deleteBroadcasters([...S.sel].map(id => find("broadcasters", id)).filter(Boolean)),
    add: () => broadcasterModal(),
    edit: id => broadcasterModal(find("broadcasters", id)),
    import: () => importModal(),
    export: () => downloadCSV(`roster-${S.agency || "all"}-${today()}.csv`, [
      ["AGENCY", "USER ID", "SID #", "BROADCASTER NAME", "RECRUITER", "AUDITION DATE", "STATUS", "CONTRACT DATE", "ORIENTATION", "HOST LEVEL", "REGISTERED"],
      ...hostsSorted().map(b => [agencyName(b.agency), b.userId, b.sid, b.name, b.recruiter, fmtDate(b.auditionDate), b.status, fmtDate(b.contractDate), b.orientation, b.hostLevel, b.uid ? "YES" : "NO"]),
    ]),
  });
}
function shownHosts() {
  const { bSearch: q, bStatus: st } = S.f;
  return hostsSorted().filter(b => (!st || b.status === st) && matches(q, b.name, b.userId, b.sid, b.recruiter));
}
function updateSelection() {
  const shown = shownHosts();
  [...S.sel].forEach(id => { if (!find("broadcasters", id)) S.sel.delete(id); });
  const btn = $("#delSelBtn");
  btn.hidden = !S.sel.size;
  btn.textContent = `Delete selected (${S.sel.size})`;
  const all = $("#bAll");
  all.checked = shown.length > 0 && shown.every(b => S.sel.has(b.id));
  all.indeterminate = !all.checked && shown.some(b => S.sel.has(b.id));
}
async function deleteBroadcasters(list) {
  if (!list.length) return;
  const reg = list.filter(b => b.uid).length;
  const m = openModal({
    title: `Delete ${list.length} broadcaster${list.length === 1 ? "" : "s"}?`, size: "sm",
    body: `<p>This removes them from the roster${S.agency ? ` of <b>${esc(agencyName(S.agency))}</b>` : ""}. Their past reports, rewards and cash flow records are kept.</p>
      ${reg ? `<div class="alert alert-warn"><b>${reg}</b> of them already registered. If you import them again, use the <b>same SID #</b> and they can keep signing in.</div>` : ""}
      ${field(`Type DELETE to confirm`, `<input id="delConfirm" autocomplete="off" placeholder="DELETE">`)}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" id="delGo" disabled>Delete ${list.length}</button>`,
  });
  $("#delConfirm", m).oninput = e => ($("#delGo", m).disabled = e.target.value.trim().toUpperCase() !== "DELETE");
  $("#delGo", m).onclick = e => busy(e.target, async () => {
    for (let i = 0; i < list.length; i += 450) {
      const batch = writeBatch(db);
      list.slice(i, i + 450).forEach(b => batch.delete(doc(db, "broadcasters", b.id)));
      await batch.commit();
    }
    S.sel.clear();
    toast(`Deleted ${list.length} broadcaster${list.length === 1 ? "" : "s"}`);
    closeModal();
  }, "Deleting…");
}
function updateBroadcasters() {
  const rows = shownHosts();
  $("#bBody").innerHTML = rows.length ? rows.map(b => `
    <tr class="${S.sel.has(b.id) ? "selected" : ""}">
      <td class="sel"><input type="checkbox" data-sel="${b.id}" ${S.sel.has(b.id) ? "checked" : ""}></td>
      <td>${agencyBadge(b.agency)}</td>
      <td class="strong">${esc(b.userId)}</td>
      <td class="mono">${esc(b.sid)}</td>
      <td class="strong">${esc(b.name)}</td>
      <td>${esc(b.recruiter || "—")}</td>
      <td>${fmtDate(b.auditionDate)}</td>
      <td>${badge(b.status)}</td>
      <td>${fmtDate(b.contractDate)}</td>
      <td>${badge(b.orientation)}</td>
      <td>${b.hostLevel ? badge(b.hostLevel, "dark") : '<span class="muted">—</span>'}</td>
      <td>${b.uid ? badge("Registered", "ok") : badge("Not yet", "muted")}</td>
      <td class="actions"><button class="btn btn-outline btn-sm" data-act="edit" data-id="${b.id}">Edit</button></td>
    </tr>`).join("") : emptyRow(13, A("broadcasters").length ? "No broadcasters match your search." : "No broadcasters yet. Add one or import your roster CSV.");
  $("#bCount").textContent = `Showing ${rows.length} of ${A("broadcasters").length} broadcasters${S.agency ? " in " + agencyName(S.agency) : ""} · tick the boxes to delete several at once`;
  updateSelection();
}

function nextUserId(agency) {
  const max = Math.max(10000, ...S.broadcasters.filter(b => b.agency === agency).map(b => userNum(b.userId)));
  return "S" + (max + 1);
}
function recruiterOptions() {
  const names = new Set([...S.recruiters.map(r => r.name), ...S.broadcasters.map(b => b.recruiter)].filter(Boolean).map(n => n.trim()));
  return [...names].sort().map(n => `<option value="${esc(n)}">`).join("");
}

function broadcasterModal(b = null) {
  const startAg = S.agency || AGENCIES[0].id;
  const v = b || { agency: startAg, userId: nextUserId(startAg), status: "PASSED", orientation: "YES", auditionDate: today() };
  const locked = !!b?.uid;
  const sel = (name, opts) => `<select name="${name}">${opts.map(o => `<option ${v[name] === o ? "selected" : ""}>${o}</option>`).join("")}</select>`;
  const m = openModal({
    title: b ? `Edit ${b.name}` : "Add broadcaster",
    size: "lg",
    body: `
      <div class="form-grid">
        <div class="full">${field("Agency", `<select name="agency" required>${agencyOptions(v.agency, { blank: AG[v.agency] ? "" : "Select agency…" })}</select>`)}</div>
        ${field("User ID", `<input name="userId" value="${esc(v.userId)}" required>`)}
        ${field("SID # (StarMaker ID)", `<input name="sid" value="${esc(v.sid || "")}" inputmode="numeric" ${locked ? "readonly" : ""} required>`,
          locked ? "Locked — this host already registered with this SID #." : "The host uses this to sign up and sign in.")}
        ${field("Broadcaster name", `<input name="name" value="${esc(v.name || "")}" required>`)}
        ${field("Recruiter", `<input name="recruiter" list="recList" value="${esc(v.recruiter || "")}"><datalist id="recList">${recruiterOptions()}</datalist>`)}
        ${field("Audition date", `<input name="auditionDate" type="date" value="${esc(v.auditionDate || "")}">`)}
        ${field("Status", sel("status", ["PASSED", "PENDING", "FAILED"]))}
        ${field("Contract date", `<input name="contractDate" type="date" value="${esc(v.contractDate || "")}">`)}
        ${field("Orientation", sel("orientation", ["YES", "NO", "PENDING"]))}
        ${field("Host level", `<input name="hostLevel" list="lvlList" value="${esc(v.hostLevel || "")}" placeholder="e.g. S-LEVEL"><datalist id="lvlList">${HOST_LEVELS.map(l => `<option value="${l}">`).join("")}</datalist>`)}
        ${b ? field("Account", `<div style="padding-top:8px">${b.uid ? badge("Registered", "ok") + ` <button type="button" class="linkish small" id="unlinkBtn">Unlink account</button>` : badge("Not registered yet", "muted")}</div>`) : ""}
      </div>`,
    footer: `${b ? `<button class="btn btn-ghost left" id="delBtn" style="color:var(--bad)">Delete</button>` : ""}
      <button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">${b ? "Save changes" : "Add broadcaster"}</button>`,
  });

  if (!b) $("[name=agency]", m).onchange = e => { $("[name=userId]", m).value = nextUserId(e.target.value); };
  $("#saveBtn", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    d.sid = cleanSid(d.sid);
    if (!AG[d.agency]) return toast("Please choose the agency.", "error");
    d.name = d.name.toUpperCase();
    d.recruiter = d.recruiter.toUpperCase();
    d.hostLevel = d.hostLevel.toUpperCase();
    if (!d.userId || !d.sid || !d.name) return toast("User ID, SID # and name are required.", "error");
    if (S.broadcasters.some(x => x.id !== b?.id && x.sid === d.sid)) return toast("Another broadcaster already uses this SID #.", "error");
    if (S.broadcasters.some(x => x.id !== b?.id && x.agency === d.agency && norm(x.userId) === norm(d.userId))) return toast(`Another broadcaster in ${agencyName(d.agency)} already uses this User ID.`, "error");
    if (b) {
      const batch = writeBatch(db);
      batch.update(doc(db, "broadcasters", b.id), { ...d, updatedAt: serverTimestamp() });
      // keep the copies on reports/rewards in sync
      const changed = ["sid", "name", "userId", "agency"].filter(k => d[k] !== b[k]);
      if (changed.length) {
        const patch = { sid: d.sid, name: d.name, userId: d.userId, agency: d.agency };
        S.reports.filter(r => r.broadcasterId === b.id).forEach(r => batch.update(doc(db, "reports", r.id), patch));
        S.rewards.filter(r => r.broadcasterId === b.id).forEach(r => batch.update(doc(db, "rewards", r.id), patch));
      }
      await batch.commit();
      toast("Broadcaster updated");
    } else {
      await addDoc(collection(db, "broadcasters"), { ...d, uid: null, createdAt: serverTimestamp() });
      toast(`${d.name} added to ${agencyShort(d.agency)} — they can now sign up with SID # ${d.sid}`);
    }
    closeModal();
  });

  $("#delBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Delete ${b.name} from the roster? Their reports and rewards stay in the records.`, { okText: "Delete", danger: true }))) return;
    run(() => deleteDoc(doc(db, "broadcasters", b.id)), "Broadcaster deleted");
  });
  $("#unlinkBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Unlink ${b.name}'s login? To let them sign up again, also delete their user in Firebase console → Authentication.`, { okText: "Unlink", danger: true }))) return;
    run(() => updateDoc(doc(db, "broadcasters", b.id), { uid: null }), "Account unlinked");
  });
}

function importModal() {
  const m = openModal({
    title: "Import roster from CSV",
    body: `
      <p class="muted">In Google Sheets: <b>File → Download → Comma-separated values (.csv)</b>, then choose the file here.
      Columns used: USER ID, SID #, BROADCASTER NAME, RECRUITER, AUDITION DATE, STATUS, CONTRACT DATE, ORIENTATION, NEW HOST LEVEL.
      Hosts are matched by <b>SID #</b>.</p>
      ${field("Import into agency", `<select id="csvAgency">${agencyOptions(S.agency, { blank: S.agency ? "" : "Select agency…" })}</select>`, "Import one branch's sheet at a time.")}
      <label class="check"><input type="checkbox" id="csvUpdate" checked> Update hosts already in the roster with the new file's details</label>
      <p class="muted small" style="margin:-6px 0 14px 28px">Keeps their login, reports and rewards. Untick to skip them instead.</p>
      ${field("CSV file", `<input type="file" id="csvFile" accept=".csv,text/csv">`)}
      <div id="csvPreview"></div>`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="impBtn" disabled>Import</button>`,
  });
  let rows = [], updates = [];
  $("#csvAgency", m).onchange = () => $("#csvFile", m).dispatchEvent(new Event("change"));
  $("#csvUpdate", m).onchange = () => $("#csvFile", m).dispatchEvent(new Event("change"));
  $("#csvFile", m).onchange = async e => {
    const file = $("#csvFile", m).files[0];
    const agency = $("#csvAgency", m).value;
    if (!file) return;
    const all = parseCSV(await file.text());
    const normH = h => String(h || "").toUpperCase().replace(/[^A-Z]/g, "");
    // the header row is the first row (of the first 15) that has a SID column — skips title rows above it
    const hIdx = all.slice(0, 15).findIndex(r => r.some(c => /^SID/.test(normH(c))));
    if (hIdx < 0) { $("#csvPreview", m).innerHTML = `<div class="alert alert-bad">Couldn't find a "SID #" column in the first rows of this file.</div>`; $("#impBtn", m).disabled = true; return; }
    const rawHead = all[hIdx];
    const head = rawHead.map(normH);
    const data = all.slice(hIdx + 1);
    // exact names first, then "contains" matches
    const col = (exact, contains = [], not = []) => {
      let i = head.findIndex(h => exact.includes(h));
      if (i < 0 && contains.length) i = head.findIndex(h => contains.some(c => h.includes(c)) && !not.some(n => h.includes(n)));
      return i;
    };
    const ix = {
      userId: col(["USERID", "ID"], ["USERID"]),
      sid: col(["SID", "SIDNO", "SIDNUMBER", "STARMAKERID"], ["SID"]),
      name: col(["BROADCASTERNAME", "BROADCASTER", "NAME", "HOSTNAME", "HOST"], ["BROADCASTER", "HOSTNAME"]),
      recruiter: col(["RECRUITER", "REFERREDBY", "RECRUITEDBY", "REFERRER", "RECRUITERNAME", "AGENT"], ["RECRUIT", "REFERREDBY", "REFERRER"], ["BONUS", "TOTAL"]),
      auditionDate: col(["AUDITIONDATE"], ["AUDITION"]), status: col(["STATUS"], ["STATUS"]),
      contractDate: col(["CONTRACTDATE"], ["CONTRACT"]), orientation: col(["ORIENTATION"], ["ORIENTATION"]),
      hostLevel: col(["NEWHOSTLEVEL", "HOSTLEVEL", "LEVEL"], ["LEVEL"]),
    };
    if (ix.sid < 0 || ix.name < 0) { $("#csvPreview", m).innerHTML = `<div class="alert alert-bad">Couldn't find the "SID #" and "BROADCASTER NAME" columns.</div>`; $("#impBtn", m).disabled = true; return; }
    const LBL = { userId: "User ID", sid: "SID #", name: "Name", recruiter: "Recruiter", auditionDate: "Audition date", status: "Status", contractDate: "Contract date", orientation: "Orientation", hostLevel: "Host level" };
    const colsInfo = `<div class="small muted" style="margin-top:8px"><b>Columns found:</b> ${Object.entries(ix).map(([k, i]) =>
      i >= 0 ? `${LBL[k]} ← “${esc(rawHead[i].trim())}”` : `<span class="${k === "recruiter" ? "neg" : ""}">${LBL[k]} ✗ not found</span>`).join(" · ")}</div>`;
    const bySid = new Map(S.broadcasters.map(b => [b.sid, b]));
    const doUpdate = $("#csvUpdate", m).checked;
    const seen = new Set();
    if (!AG[agency]) { $("#csvPreview", m).innerHTML = `<div class="alert alert-warn">Choose which agency this sheet belongs to.</div>`; $("#impBtn", m).disabled = true; return; }
    let next = userNum(nextUserId(agency));
    let skipped = 0;
    rows = []; updates = [];
    for (const r of data) {
      const get = k => (ix[k] >= 0 ? String(r[ix[k]] ?? "").trim() : "");
      const sid = cleanSid(get("sid"));
      if (!sid || !get("name") || seen.has(sid)) { skipped++; continue; }
      seen.add(sid);
      const d = {
        agency, sid, name: get("name").toUpperCase(), recruiter: get("recruiter").toUpperCase(),
        auditionDate: normalizeDate(get("auditionDate")), status: (get("status") || "PASSED").toUpperCase(),
        contractDate: normalizeDate(get("contractDate")), orientation: (get("orientation") || "").toUpperCase(),
        hostLevel: get("hostLevel").toUpperCase(),
      };
      const old = bySid.get(sid);
      if (old) {
        if (!doUpdate) { skipped++; continue; }
        // only overwrite columns the sheet actually has
        const patch = { agency, name: d.name };
        ["recruiter", "auditionDate", "status", "contractDate", "orientation", "hostLevel"].forEach(k => { if (ix[k] >= 0) patch[k] = d[k]; });
        if (get("userId")) patch.userId = get("userId");
        updates.push({ old, patch });
      } else {
        rows.push({ ...d, userId: get("userId") || "S" + next++, uid: null });
      }
    }
    const moved = updates.filter(u => u.old.agency && u.old.agency !== agency).length;
    $("#csvPreview", m).innerHTML = `<div class="alert alert-ok"><b>${rows.length}</b> new · <b>${updates.length}</b> to update${skipped ? ` · ${skipped} skipped (blank, repeated${doUpdate ? "" : " or already in roster"})` : ""}.</div>
      ${ix.recruiter < 0 ? `<div class="alert alert-warn">No recruiter column found, so recruiters won't be filled in. Rename that column in your sheet to <b>RECRUITER</b> and download the CSV again.</div>` : ""}
      ${colsInfo}
      ${moved ? `<div class="alert alert-warn">${moved} of the hosts to update are currently in another agency and will be moved to ${esc(agencyName(agency))}.</div>` : ""}`;
    $("#impBtn", m).disabled = !rows.length && !updates.length;
  };
  $("#impBtn", m).onclick = e => busy(e.target, async () => {
    const ops = [
      ...rows.map(r => b => b.set(doc(collection(db, "broadcasters")), { ...r, createdAt: serverTimestamp() })),
      ...updates.map(({ old, patch }) => b => b.update(doc(db, "broadcasters", old.id), { ...patch, updatedAt: serverTimestamp() })),
    ];
    for (let i = 0; i < ops.length; i += 450) {
      const batch = writeBatch(db);
      ops.slice(i, i + 450).forEach(op => op(batch));
      await batch.commit();
    }
    toast(`${agencyName($("#csvAgency", m).value)}: ${rows.length} added, ${updates.length} updated`);
    closeModal();
  }, "Importing…");
}

/* ============================== Reports ============================== */
function mountReports(el) {
  el.innerHTML = `
    <div class="chips" id="rChips"></div>
    <div class="toolbar">
      <div class="search"><input id="rSearch" placeholder="Search host or User ID"></div>
      <select id="rStatus"><option value="">All</option><option value="submitted">For review</option><option value="verified">Verified</option><option value="returned">Returned</option><option value="missing">Not submitted</option></select>
      <div class="spacer"></div>
      <button class="btn btn-outline" data-act="export">Export CSV</button>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th>User ID</th><th>Host</th><th class="num">Coins</th><th class="num">Live days</th><th class="num">Live hours</th><th>Last update</th><th>Status</th><th></th></tr></thead>
      <tbody id="rBody"></tbody></table></div></div>`;
  bindFilter("rSearch", "rSearch", updateReports);
  bindFilter("rStatus", "rStatus", updateReports);
  onAct(el, {
    edit: id => reportModal(find("broadcasters", id)),
    verify: id => { const r = find("reports", id); run(() => updateDoc(doc(db, "reports", id), { status: "verified", verifiedAt: serverTimestamp() }), `${r.name}'s report verified`); },
    unverify: id => run(() => updateDoc(doc(db, "reports", id), { status: "submitted" }), "Report re-opened"),
    return: id => returnModal(find("reports", id)),
    reward: id => rewardModal(null, { broadcasterId: id, type: "monthly", title: "Monthly reward" }),
    export: () => downloadCSV(`reports-${S.agency || "all"}-${S.month}.csv`, [
      ["AGENCY", "MONTH", "USER ID", "SID #", "HOST", "COINS", "LIVE DAYS", "LIVE HOURS", "STATUS", "HOST NOTE", "ADMIN NOTE"],
      ...reportRows().filter(x => x.r).map(({ b, r }) => [agencyName(b.agency), S.month, b.userId, b.sid, b.name, r.coins, r.days, r.hours, r.status, r.notes, r.adminNote]),
    ]),
  });
}
function reportRows() {
  const reps = inMonth("reports");
  const ids = new Set(reps.map(r => r.broadcasterId));
  return hostsSorted()
    .filter(b => b.status === "PASSED" || ids.has(b.id))
    .map(b => ({ b, r: reps.find(r => r.broadcasterId === b.id) }));
}
function updateReports() {
  const all = reportRows();
  const reps = all.filter(x => x.r).map(x => x.r);
  $("#rChips").innerHTML = `
    <span class="chip">Submitted <b>${reps.length}</b> / ${all.length}</span>
    <span class="chip">For review <b>${reps.filter(r => r.status === "submitted").length}</b></span>
    <span class="chip">Verified <b>${reps.filter(r => r.status === "verified").length}</b></span>
    <span class="chip">Total coins <b>${num(sum(reps, r => r.coins))}</b></span>
    <span class="chip">Total live hours <b>${num(sum(reps, r => r.hours))}</b></span>`;
  const { rSearch: q, rStatus: st } = S.f;
  const rows = all.filter(({ b, r }) => matches(q, b.name, b.userId, b.sid) && (!st || (r ? r.status : "missing") === st));
  $("#rBody").innerHTML = rows.length ? rows.map(({ b, r }) => {
    const upd = r?.updatedAt?.toDate ? r.updatedAt.toDate().toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
    let acts = "";
    if (!r) acts = `<button class="btn btn-outline btn-sm" data-act="edit" data-id="${b.id}">Enter</button>`;
    else {
      if (r.status === "submitted") acts += `<button class="btn btn-gold btn-sm" data-act="verify" data-id="${r.id}">Verify</button><button class="btn btn-outline btn-sm" data-act="return" data-id="${r.id}">Return</button>`;
      if (r.status === "verified") acts += `<button class="btn btn-outline btn-sm" data-act="unverify" data-id="${r.id}">Re-open</button>`;
      acts += `<button class="btn btn-outline btn-sm" data-act="edit" data-id="${b.id}">Edit</button><button class="btn btn-dark btn-sm" data-act="reward" data-id="${b.id}">+ Reward</button>`;
    }
    return `<tr>
      <td class="strong">${esc(b.userId)}</td>
      <td><div class="strong">${esc(b.name)}</div>${S.agency ? "" : `<div class="muted small">${esc(agencyShort(b.agency))}</div>`}${r?.notes ? `<div class="muted small" title="${esc(r.notes)}">“${esc(r.notes.slice(0, 40))}${r.notes.length > 40 ? "…" : ""}”</div>` : ""}</td>
      <td class="num strong">${r ? num(r.coins) : "—"}</td><td class="num">${r ? num(r.days) : "—"}</td><td class="num">${r ? num(r.hours) : "—"}</td>
      <td class="muted">${upd}</td><td>${badge(r ? r.status : "missing")}</td>
      <td><div class="actions">${acts}</div></td></tr>`;
  }).join("") : emptyRow(8, "No hosts match.");
}
function reportModal(b) {
  const id = `${b.id}_${S.month}`;
  const r = find("reports", id) || { coins: 0, days: 0, hours: 0, status: "verified" };
  const m = openModal({
    title: `${b.name} · ${monthLabel(S.month)}`,
    body: `
      <div class="form-grid">
        ${field("Coins", `<input name="coins" type="number" min="0" step="1" value="${r.coins}">`)}
        ${field("Live days", `<input name="days" type="number" min="0" max="31" step="1" value="${r.days}">`)}
        ${field("Live hours", `<input name="hours" type="number" min="0" step="0.1" value="${r.hours}">`)}
        ${field("Status", `<select name="status">${["submitted", "verified", "returned"].map(s => `<option value="${s}" ${r.status === s ? "selected" : ""}>${{ submitted: "For review", verified: "Verified", returned: "Returned" }[s]}</option>`).join("")}</select>`)}
        <div class="full">${field("Note to host", `<textarea name="adminNote">${esc(r.adminNote || "")}</textarea>`)}</div>
      </div>
      ${r.notes ? `<p class="muted small">Host note: “${esc(r.notes)}”</p>` : ""}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">Save report</button>`,
  });
  $("#saveBtn", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    await setDoc(doc(db, "reports", id), {
      ...d, broadcasterId: b.id, agency: b.agency || "", recruiter: norm(b.recruiter), sid: b.sid, userId: b.userId, name: b.name, month: S.month,
      updatedAt: serverTimestamp(), ...(find("reports", id) ? {} : { createdAt: serverTimestamp(), enteredBy: "admin" }),
    }, { merge: true });
    toast("Report saved");
    closeModal();
  });
}
function returnModal(r) {
  const m = openModal({
    title: `Return report to ${r.name}`,
    size: "sm",
    body: `${field("What should the host fix?", `<textarea name="adminNote" placeholder="e.g. Coins don't match the StarMaker screenshot">${esc(r.adminNote || "")}</textarea>`)}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-dark" id="okBtn">Return to host</button>`,
  });
  $("#okBtn", m).onclick = e => busy(e.target, async () => {
    await updateDoc(doc(db, "reports", r.id), { status: "returned", adminNote: $("[name=adminNote]", m).value.trim() });
    toast("Report returned to host");
    closeModal();
  });
}

/* ============================== Rewards ============================== */
function mountRewards(el) {
  el.innerHTML = `
    <div class="stats" id="wStats"></div>
    <div class="toolbar">
      <div class="search"><input id="wSearch" placeholder="Search host or reward"></div>
      <select id="wType"><option value="">All types</option><option value="monthly">Monthly reward</option><option value="event">Event award</option></select>
      <select id="wStatus"><option value="">All status</option><option value="pending">Pending</option><option value="released">Released</option></select>
      <div class="spacer"></div>
      <button class="btn btn-outline" data-act="export">Export CSV</button>
      <button class="btn btn-gold" data-act="add">+ Add Reward</button>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th>Host</th><th>Type</th><th>Title</th><th class="num">Amount</th><th>Status</th><th>Released</th><th>Notes</th><th></th></tr></thead>
      <tbody id="wBody"></tbody></table></div></div>`;
  bindFilter("wSearch", "wSearch", updateRewards);
  bindFilter("wType", "wType", updateRewards);
  bindFilter("wStatus", "wStatus", updateRewards);
  onAct(el, {
    add: () => rewardModal(),
    edit: id => rewardModal(find("rewards", id)),
    release: id => releaseReward(find("rewards", id)),
    undo: id => undoRelease(find("rewards", id)),
    export: () => downloadCSV(`rewards-${S.agency || "all"}-${S.month}.csv`, [
      ["AGENCY", "MONTH", "USER ID", "SID #", "HOST", "TYPE", "TITLE", "AMOUNT", "STATUS", "RELEASED", "NOTES"],
      ...inMonth("rewards").map(r => [agencyName(agencyOf(r)), r.month, r.userId, r.sid, r.name, r.type, r.title, r.amount, r.status, r.releasedAt || "", r.notes || ""]),
    ]),
  });
}
function updateRewards() {
  const rw = inMonth("rewards");
  const pend = rw.filter(r => r.status === "pending"), rel = rw.filter(r => r.status === "released");
  $("#wStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Total rewards</div><div class="stat-value">${peso(sum(rw, r => r.amount))}</div><div class="stat-foot">${rw.length} rewards this month</div></div>
    <div class="stat goldish"><div class="stat-label">Pending</div><div class="stat-value">${peso(sum(pend, r => r.amount))}</div><div class="stat-foot">${pend.length} not yet released</div></div>
    <div class="stat"><div class="stat-label">Released</div><div class="stat-value pos">${peso(sum(rel, r => r.amount))}</div><div class="stat-foot">${rel.length} paid out</div></div>
    <div class="stat"><div class="stat-label">Event awards</div><div class="stat-value">${peso(sum(rw.filter(r => r.type === "event"), r => r.amount))}</div><div class="stat-foot">${rw.filter(r => r.type === "event").length} awards</div></div>`;
  const { wSearch: q, wType: t, wStatus: st } = S.f;
  const rows = rw.filter(r => (!t || r.type === t) && (!st || r.status === st) && matches(q, r.name, r.userId, r.title))
    .sort((a, b) => (a.status === b.status ? String(a.name).localeCompare(b.name) : a.status === "pending" ? -1 : 1));
  $("#wBody").innerHTML = rows.length ? rows.map(r => `
    <tr>
      <td><div class="strong">${esc(r.name)}</div><div class="muted small">${esc(r.userId)}${S.agency ? "" : ` · ${esc(agencyShort(agencyOf(r)))}`}</div></td>
      <td>${badge(r.type)}</td><td class="wrap">${esc(r.title || "—")}</td>
      <td class="num strong">${peso(r.amount)}</td><td>${badge(r.status)}</td>
      <td>${fmtDate(r.releasedAt)}</td><td class="wrap muted">${esc(r.notes || "")}</td>
      <td><div class="actions">
        ${r.status === "pending" ? `<button class="btn btn-gold btn-sm" data-act="release" data-id="${r.id}">Release</button>` : `<button class="btn btn-outline btn-sm" data-act="undo" data-id="${r.id}">Undo</button>`}
        <button class="btn btn-outline btn-sm" data-act="edit" data-id="${r.id}">Edit</button></div></td>
    </tr>`).join("") : emptyRow(8, rw.length ? "No rewards match your filters." : `No rewards for ${monthLabel(S.month)} yet.`);
}
function rewardModal(r = null, preset = {}) {
  const v = r || { type: "monthly", title: "Monthly reward", month: S.month, amount: "", ...preset };
  const m = openModal({
    title: r ? "Edit reward" : "Add reward",
    body: `
      <div class="form-grid">
        <div class="full">${field("Host", `<select name="broadcasterId" required ${r ? "disabled" : ""}><option value="">Select host…</option>
          ${hostsSorted().map(b => `<option value="${b.id}" ${v.broadcasterId === b.id ? "selected" : ""}>${esc(b.name)} · ${esc(b.userId)}${S.agency ? "" : ` · ${esc(agencyShort(b.agency))}`}</option>`).join("")}</select>`)}</div>
        ${field("Type", `<select name="type"><option value="monthly" ${v.type === "monthly" ? "selected" : ""}>Monthly reward</option><option value="event" ${v.type === "event" ? "selected" : ""}>Event award</option></select>`)}
        ${field("Month", `<input name="month" type="month" value="${esc(v.month)}" required>`)}
        ${field("Title", `<input name="title" value="${esc(v.title || "")}" placeholder="e.g. Christmas PK Event – 1st place">`)}
        ${field("Amount (₱)", `<input name="amount" type="number" min="0" step="0.01" value="${esc(v.amount)}" required>`)}
        <div class="full">${field("Notes", `<textarea name="notes" placeholder="Optional — visible to the host">${esc(v.notes || "")}</textarea>`)}</div>
      </div>
      ${r?.status === "released" ? `<div class="alert alert-warn">Already released — changing the amount also updates the Cash Flow record.</div>` : ""}`,
    footer: `${r ? `<button class="btn btn-ghost left" id="delBtn" style="color:var(--bad)">Delete</button>` : ""}
      <button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">${r ? "Save" : "Add reward"}</button>`,
  });
  $("[name=type]", m).onchange = e => {
    const t = $("[name=title]", m);
    if (!t.value || t.value === "Monthly reward") t.value = e.target.value === "monthly" ? "Monthly reward" : "";
  };
  $("#saveBtn", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    const b = find("broadcasters", r ? r.broadcasterId : d.broadcasterId);
    if (!r && !b) return toast("Please select a host.", "error");
    if (!(d.amount > 0)) return toast("Enter an amount greater than 0.", "error");
    delete d.broadcasterId;
    if (r) {
      const batch = writeBatch(db);
      batch.update(doc(db, "rewards", r.id), { ...d, updatedAt: serverTimestamp() });
      S.transactions.filter(t => t.rewardId === r.id).forEach(t => batch.update(doc(db, "transactions", t.id), { amount: d.amount, notes: d.title }));
      await batch.commit();
      toast("Reward updated");
    } else {
      await addDoc(collection(db, "rewards"), {
        ...d, broadcasterId: b.id, agency: b.agency || "", sid: b.sid, userId: b.userId, name: b.name,
        status: "pending", createdAt: serverTimestamp(),
      });
      toast("Reward added as pending");
    }
    closeModal();
  });
  $("#delBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog("Delete this reward? Its Cash Flow record is removed too.", { okText: "Delete", danger: true }))) return;
    run(async () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, "rewards", r.id));
      S.transactions.filter(t => t.rewardId === r.id).forEach(t => batch.delete(doc(db, "transactions", t.id)));
      await batch.commit();
    }, "Reward deleted");
  });
}
async function releaseReward(r) {
  if (!r) return;
  if (!(await confirmDialog(`Release ${peso(r.amount)} to ${r.name}? It will be recorded as money out today.`, { okText: "Release" }))) return;
  run(async () => {
    const batch = writeBatch(db);
    batch.update(doc(db, "rewards", r.id), { status: "released", releasedAt: today() });
    batch.set(doc(collection(db, "transactions")), {
      direction: "out", agency: agencyOf(r), category: r.type === "event" ? "Event award" : "Monthly reward",
      payeeType: "host", payeeId: r.broadcasterId, payeeName: r.name,
      amount: Number(r.amount) || 0, date: today(), month: today().slice(0, 7),
      status: "completed", rewardId: r.id, notes: r.title || "", createdAt: serverTimestamp(),
    });
    await batch.commit();
  }, `Released ${peso(r.amount)} to ${r.name}`);
}
async function undoRelease(r) {
  if (!(await confirmDialog(`Mark ${r.name}'s reward as pending again? The money-out record will be removed.`, { okText: "Mark pending" }))) return;
  run(async () => {
    const batch = writeBatch(db);
    batch.update(doc(db, "rewards", r.id), { status: "pending", releasedAt: null });
    S.transactions.filter(t => t.rewardId === r.id).forEach(t => batch.delete(doc(db, "transactions", t.id)));
    await batch.commit();
  }, "Reward set back to pending");
}

/* ============================== Recruiters ============================== */
function mountRecruiters(el) {
  el.innerHTML = `
    <div class="toolbar">
      <div class="search"><input id="recSearch" placeholder="Search recruiter"></div>
      <div class="spacer"></div>
      <button class="btn btn-outline" data-act="sync" title="Create recruiter records for every recruiter name used in the roster">Sync from roster</button>
      <button class="btn btn-gold" data-act="add">+ Add Recruiter</button>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th>Recruiter</th><th>Hosts in</th><th>SID #</th><th>Account</th><th>Contact</th><th class="num">Commission</th><th class="num">Hosts</th><th class="num">Hosts' coins</th><th class="num">Paid this month</th><th class="num">Pending</th><th class="num">Paid all-time</th><th></th></tr></thead>
      <tbody id="recBody"></tbody></table></div></div>`;
  bindFilter("recSearch", "recSearch", updateRecruiters);
  onAct(el, {
    add: () => recruiterModal(),
    edit: id => recruiterModal(find("recruiters", id)),
    hosts: id => hostsOfModal(find("recruiters", id)),
    pay: id => { const r = find("recruiters", id); txModal(null, { direction: "out", category: "Recruiter commission", payeeType: "recruiter", payeeId: r.id, agency: S.agency || r.agency || "" }); },
    sync: async () => {
      const have = new Set(S.recruiters.map(r => norm(r.name)));
      const missing = [...new Set(A("broadcasters").map(b => norm(b.recruiter)).filter(n => n && !have.has(n)))];
      if (!missing.length) return toast("All roster recruiters are already listed.");
      run(async () => {
        const batch = writeBatch(db);
        missing.forEach(name => {
          batch.set(doc(collection(db, "recruiters")), { name, agency: "", contact: "", commissionRate: 0, notes: "", createdAt: serverTimestamp() });
        });
        await batch.commit();
      }, `Added ${missing.length} recruiters from the roster`);
    },
  });
}
function updateRecruiters() {
  const q = S.f.recSearch;
  const reps = inMonth("reports");
  const rows = [...A("recruiters")].sort((a, b) => String(a.name).localeCompare(b.name)).filter(r => matches(q, r.name, r.contact, r.sid));
  $("#recBody").innerHTML = rows.length ? rows.map(r => {
    const hosts = A("broadcasters").filter(b => norm(b.recruiter) === norm(r.name));
    const ids = new Set(hosts.map(h => h.id));
    const tx = A("transactions").filter(t => t.payeeType === "recruiter" && (t.payeeId === r.id || (!t.payeeId && norm(t.payeeName) === norm(r.name))));
    const done = tx.filter(t => t.status !== "pending");
    return `<tr>
      <td class="strong">${esc(r.name)}</td><td>${(() => {
        const ags = [...new Set(S.broadcasters.filter(b => norm(b.recruiter) === norm(r.name)).map(b => b.agency || ""))].sort((a, b) => agOrder(a) - agOrder(b));
        return ags.length ? ags.map(agencyBadge).join(" ") : r.agency ? agencyBadge(r.agency) : '<span class="muted">—</span>';
      })()}</td>
      <td class="mono">${esc(r.sid || "—")}</td><td>${r.uid ? badge("Registered", "ok") : r.sid ? badge("Not yet", "muted") : '<span class="muted small">add SID #</span>'}</td>
      <td>${esc(r.contact || "—")}</td>
      <td class="num">${r.commissionRate ? num(r.commissionRate) + "%" : "—"}</td>
      <td class="num"><button class="linkish" data-act="hosts" data-id="${r.id}">${hosts.length}</button></td>
      <td class="num">${num(sum(reps.filter(x => ids.has(x.broadcasterId)), x => x.coins))}</td>
      <td class="num strong">${peso(sum(done.filter(t => t.month === S.month), t => t.amount))}</td>
      <td class="num">${peso(sum(tx.filter(t => t.status === "pending"), t => t.amount))}</td>
      <td class="num">${peso(sum(done, t => t.amount))}</td>
      <td><div class="actions"><button class="btn btn-dark btn-sm" data-act="pay" data-id="${r.id}">Record payout</button><button class="btn btn-outline btn-sm" data-act="edit" data-id="${r.id}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(12, A("recruiters").length ? "No recruiters match." : "No recruiters yet. Click “Sync from roster” to add everyone from the broadcaster list.");
}
function recruiterModal(r = null) {
  const v = r || { name: "", agency: S.agency, contact: "", commissionRate: 0, notes: "" };
  const m = openModal({
    title: r ? `Edit ${r.name}` : "Add recruiter",
    body: `<div class="form-grid">
      ${field("Name", `<input name="name" value="${esc(v.name)}" required>`, "Must match the RECRUITER name used in the roster.")}
      ${field("Main agency (optional)", `<select name="agency">${agencyOptions(v.agency || "", { blank: "All agencies" })}</select>`, "For your reference only — the recruiter always sees their hosts in every agency.")}
      ${field("SID # (StarMaker ID)", `<input name="sid" inputmode="numeric" value="${esc(v.sid || "")}" ${r?.uid ? "readonly" : ""}>`,
        r?.uid ? `Registered — locked. <button type="button" class="linkish small" id="unlinkRec">Unlink account</button>` : "The recruiter signs up and signs in with this.")}
      ${field("Contact", `<input name="contact" value="${esc(v.contact || "")}" placeholder="Phone / GCash / FB">`)}
      ${field("Commission rate (%)", `<input name="commissionRate" type="number" min="0" max="100" step="0.1" value="${esc(v.commissionRate || 0)}">`, "For your reference when recording payouts.")}
      <div class="full">${field("Notes", `<textarea name="notes">${esc(v.notes || "")}</textarea>`)}</div></div>`,
    footer: `${r ? `<button class="btn btn-ghost left" id="delBtn" style="color:var(--bad)">Delete</button>` : ""}
      <button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">Save</button>`,
  });
  $("#saveBtn", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    d.name = d.name.toUpperCase();
    if (!d.name) return toast("Name is required.", "error");
    if (S.recruiters.some(x => x.id !== r?.id && norm(x.name) === d.name)) return toast("A recruiter with this name already exists.", "error");
    d.sid = cleanSid(d.sid);
    if (d.sid && S.recruiters.some(x => x.id !== r?.id && x.sid === d.sid)) return toast("Another recruiter already uses this SID #.", "error");
    if (r) {
      const batch = writeBatch(db);
      batch.update(doc(db, "recruiters", r.id), d);
      if (r.uid) batch.set(doc(db, "recruiterLogins", r.uid), { recruiterId: r.id, name: d.name, agency: d.agency || "" });
      await batch.commit();
    } else await addDoc(collection(db, "recruiters"), { ...d, uid: null, createdAt: serverTimestamp() });
    toast("Recruiter saved");
    closeModal();
  });
  $("#unlinkRec", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Unlink ${r.name}'s login? They lose access to the recruiter portal until they sign up again (if they're not also a host, delete their user in Firebase → Authentication first).`, { okText: "Unlink", danger: true }))) return;
    run(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, "recruiters", r.id), { uid: null });
      batch.delete(doc(db, "recruiterLogins", r.uid));
      await batch.commit();
      closeModal();
    }, "Recruiter login unlinked");
  });
  $("#delBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Delete recruiter ${r.name}? Payout history stays in Cash Flow.`, { okText: "Delete", danger: true }))) return;
    run(async () => {
      const batch = writeBatch(db);
      batch.delete(doc(db, "recruiters", r.id));
      if (r.uid) batch.delete(doc(db, "recruiterLogins", r.uid));
      await batch.commit();
    }, "Recruiter deleted");
  });
}
function hostsOfModal(r) {
  const hosts = hostsSorted().filter(b => norm(b.recruiter) === norm(r.name));
  openModal({
    title: `${r.name}'s hosts`,
    body: hosts.length ? `<table class="table table-plain"><thead><tr><th>User ID</th><th>Host</th><th>Status</th><th>Contract</th></tr></thead><tbody>
      ${hosts.map(b => `<tr><td>${esc(b.userId)}</td><td class="strong">${esc(b.name)}</td><td>${badge(b.status)}</td><td>${fmtDate(b.contractDate)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty-state">No hosts in the roster list this recruiter.</div>`,
    footer: `<button class="btn btn-dark" data-close>Close</button>`,
  });
}

/* ============================== Cash flow ============================== */
function mountCashflow(el) {
  el.innerHTML = `
    <div class="stats" id="cStats"></div>
    <div class="toolbar">
      <div class="search"><input id="cSearch" placeholder="Search payee, category or note"></div>
      <select id="cDir"><option value="">In &amp; out</option><option value="in">Money in</option><option value="out">Money out</option></select>
      <div class="spacer"></div>
      <button class="btn btn-outline" data-act="export">Export CSV</button>
      <button class="btn btn-outline" data-act="addIn">+ Money In</button>
      <button class="btn btn-gold" data-act="addOut">+ Money Out</button>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Payee / Source</th><th class="num">Amount</th><th>Status</th><th>Notes</th><th></th></tr></thead>
      <tbody id="cBody"></tbody></table></div></div>`;
  bindFilter("cSearch", "cSearch", updateCashflow);
  bindFilter("cDir", "cDir", updateCashflow);
  onAct(el, {
    addIn: () => txModal(null, { direction: "in" }),
    addOut: () => txModal(null, { direction: "out" }),
    edit: id => txModal(find("transactions", id)),
    complete: id => run(() => updateDoc(doc(db, "transactions", id), { status: "completed" }), "Marked as completed"),
    export: () => downloadCSV(`cashflow-${S.agency || "all"}-${S.month}.csv`, [
      ["AGENCY", "DATE", "TYPE", "CATEGORY", "PAYEE", "AMOUNT", "STATUS", "NOTES"],
      ...inMonth("transactions").map(t => [agencyName(agencyOf(t)), t.date, t.direction, t.category, t.payeeName, (t.direction === "out" ? -1 : 1) * t.amount, t.status, t.notes || ""]),
    ]),
  });
}
function updateCashflow() {
  const tx = inMonth("transactions");
  const done = tx.filter(t => t.status !== "pending");
  const i = sum(done.filter(t => t.direction === "in"), t => t.amount), o = sum(done.filter(t => t.direction === "out"), t => t.amount);
  const pend = tx.filter(t => t.status === "pending");
  $("#cStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Net</div><div class="stat-value">${peso(i - o)}</div><div class="stat-foot">${monthLabel(S.month)}</div></div>
    <div class="stat"><div class="stat-label">Money in</div><div class="stat-value pos">${peso(i)}</div><div class="stat-foot">${done.filter(t => t.direction === "in").length} entries</div></div>
    <div class="stat"><div class="stat-label">Money out</div><div class="stat-value">${peso(o)}</div><div class="stat-foot">${done.filter(t => t.direction === "out").length} entries</div></div>
    <div class="stat goldish"><div class="stat-label">Pending</div><div class="stat-value">${peso(sum(pend, t => t.amount))}</div><div class="stat-foot">${pend.length} not yet completed</div></div>`;
  const { cSearch: q, cDir: dir } = S.f;
  const rows = tx.filter(t => (!dir || t.direction === dir) && matches(q, t.payeeName, t.category, t.notes))
    .sort((a, b) => String(b.date).localeCompare(a.date));
  $("#cBody").innerHTML = rows.length ? rows.map(t => `
    <tr>
      <td>${fmtDate(t.date)}</td><td>${badge(t.direction)}</td><td>${esc(t.category || "—")}</td>
      <td><div class="strong">${esc(t.payeeName || "—")}</div><div class="muted small">${esc(t.payeeType || "")}${S.agency ? "" : ` · ${esc(agencyShort(agencyOf(t)))}`}</div></td>
      <td class="num strong ${t.direction === "in" ? "pos" : ""}">${t.direction === "out" ? "−" : "+"}${peso(t.amount)}</td>
      <td>${badge(t.status)}</td><td class="wrap muted">${esc(t.notes || "")}</td>
      <td><div class="actions">
        ${t.rewardId ? `<a class="btn btn-outline btn-sm" href="#rewards" title="Manage this from Rewards">Reward</a>` : t.referralPayoutId ? `<a class="btn btn-outline btn-sm" href="#referrals" title="Manage this from Referral Bonus">Referral</a>` : `
          ${t.status === "pending" ? `<button class="btn btn-gold btn-sm" data-act="complete" data-id="${t.id}">Complete</button>` : ""}
          <button class="btn btn-outline btn-sm" data-act="edit" data-id="${t.id}">Edit</button>`}</div></td>
    </tr>`).join("") : emptyRow(8, `No money in or out recorded for ${monthLabel(S.month)}.`);
}
function txModal(t = null, preset = {}) {
  const v = t || { agency: S.agency, direction: "out", date: S.month === currentMonth() ? today() : `${S.month}-01`, status: "completed", amount: "", ...preset };
  if (!v.payeeType) v.payeeType = v.direction === "in" ? "agency" : "other";
  const m = openModal({
    title: t ? "Edit entry" : v.direction === "in" ? "Record money in" : "Record money out",
    body: `
      <div class="form-grid">
        <div class="full">${field("Agency", `<select name="agency" required>${agencyOptions(v.agency, { blank: AG[v.agency] ? "" : "Select agency…" })}</select>`)}</div>
        ${field("Type", `<select name="direction"><option value="in" ${v.direction === "in" ? "selected" : ""}>Money in</option><option value="out" ${v.direction === "out" ? "selected" : ""}>Money out</option></select>`)}
        ${field("Date", `<input name="date" type="date" value="${esc(v.date)}" required>`)}
        ${field("Category", `<input name="category" list="catList" value="${esc(v.category || "")}" placeholder="Choose or type"><datalist id="catList"></datalist>`)}
        ${field("Amount (₱)", `<input name="amount" type="number" min="0" step="0.01" value="${esc(v.amount)}" required>`)}
        ${field("Payee / source type", `<select name="payeeType">${[["host", "Host"], ["recruiter", "Recruiter"], ["agency", "Agency / platform"], ["other", "Other"]].map(([k, l]) => `<option value="${k}" ${v.payeeType === k ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
        <div id="payeeSlot"></div>
        ${field("Status", `<select name="status"><option value="completed" ${v.status === "completed" ? "selected" : ""}>Completed</option><option value="pending" ${v.status === "pending" ? "selected" : ""}>Pending</option></select>`)}
        <div class="full">${field("Notes", `<textarea name="notes">${esc(v.notes || "")}</textarea>`)}</div>
      </div>`,
    footer: `${t ? `<button class="btn btn-ghost left" id="delBtn" style="color:var(--bad)">Delete</button>` : ""}
      <button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">Save</button>`,
  });
  const cats = () => { $("#catList", m).innerHTML = ($("[name=direction]", m).value === "in" ? IN_CATEGORIES : OUT_CATEGORIES).map(c => `<option value="${c}">`).join(""); };
  const payee = () => {
    const type = $("[name=payeeType]", m).value;
    const list = type === "host" ? hostsSorted().map(b => [b.id, `${b.name} · ${b.userId}`])
      : type === "recruiter" ? [...A("recruiters")].sort((a, b) => a.name.localeCompare(b.name)).map(r => [r.id, r.name]) : null;
    $("#payeeSlot", m).innerHTML = list
      ? field(type === "host" ? "Host" : "Recruiter", `<select name="payeeId"><option value="">Select…</option>${list.map(([id, l]) => `<option value="${id}" ${v.payeeId === id ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`)
      : field("Name", `<input name="payeeName" value="${esc(v.payeeName || "")}" placeholder="e.g. StarMaker, Office rent">`);
  };
  cats(); payee();
  $("[name=direction]", m).onchange = cats;
  $("[name=payeeType]", m).onchange = payee;
  $("#saveBtn", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    if (!(d.amount > 0)) return toast("Enter an amount greater than 0.", "error");
    if (!d.date) return toast("Pick a date.", "error");
    if (!AG[d.agency]) return toast("Choose which agency this belongs to.", "error");
    if (d.payeeType === "host" || d.payeeType === "recruiter") {
      const rec = find(d.payeeType === "host" ? "broadcasters" : "recruiters", d.payeeId);
      if (!rec) return toast(`Select a ${d.payeeType}.`, "error");
      d.payeeName = rec.name;
    } else d.payeeId = null;
    d.month = d.date.slice(0, 7);
    if (t) await updateDoc(doc(db, "transactions", t.id), d);
    else await addDoc(collection(db, "transactions"), { ...d, createdAt: serverTimestamp() });
    toast(d.month === S.month ? "Saved" : `Saved under ${monthLabel(d.month)}`);
    closeModal();
  });
  $("#delBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog("Delete this entry?", { okText: "Delete", danger: true }))) return;
    run(() => deleteDoc(doc(db, "transactions", t.id)), "Entry deleted");
  });
}

/* ============================== Referral bonus ============================== */
const rulesDoc = () => S.settings.find(x => x.id === "referralRules") || {};
const rulesFor = agency => rulesFrom(rulesDoc(), agency);

function computeReferrals() {
  const reps = inMonth("reports").filter(r => r.status !== "returned");
  const hosts = reps.map(r => {
    const b = hostOf(r) || {};
    const agency = agencyOf(r);
    return { r, b, agency, recruiter: norm(b.recruiter) || NO_RECRUITER, ...hostBonus(r, rulesFor(agency)) };
  });
  const groups = new Map();
  hosts.forEach(h => {
    const key = `${h.agency}|${h.recruiter}`;
    if (!groups.has(key)) groups.set(key, { agency: h.agency, recruiter: h.recruiter, hosts: [] });
    groups.get(key).hosts.push(h);
  });
  const recruiters = [...groups.values()].map(g => {
    const id = `${g.agency || "none"}_${S.month}_${slug(g.recruiter)}`;
    const pay = find("referralPayouts", id);
    const coins = sum(g.hosts, h => h.r.coins);
    const individual = sum(g.hosts, h => h.bonus);
    const autoOverall = tier(rulesFor(g.agency).overall, coins);
    const overall = typeof pay?.overallOverride === "number" ? pay.overallOverride : autoOverall;
    const released = pay?.status === "released";
    const total = individual + overall;
    return { ...g, id, pay, coins, individual, overall, autoOverall, total, released,
      paid: released ? Number(pay.total) || 0 : 0, changed: released && Number(pay.total) !== total,
      unverified: g.hosts.filter(h => h.r.status !== "verified").length };
  }).sort((a, b) => agOrder(a.agency) - agOrder(b.agency) || b.total - a.total || a.recruiter.localeCompare(b.recruiter));
  return { hosts, recruiters };
}

function mountReferrals(el) {
  el.innerHTML = `
    <div class="stats" id="fStats"></div>
    <div class="card p0">
      <div class="card-head" style="padding:18px 20px 0"><h3>Recruiter performance</h3>
        <div style="display:flex;gap:8px"><button class="btn btn-outline btn-sm" data-act="rules">Bonus rules</button><button class="btn btn-outline btn-sm" data-act="export">Export CSV</button></div></div>
      <p class="muted small" style="padding:0 20px" id="fRuleNote"></p>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Recruiter</th><th class="num">Hosts</th><th class="num">Total referred</th><th class="num">Individual bonuses</th><th class="num">Overall bonus</th><th class="num">Total recruiter bonus</th><th>Status</th><th></th></tr></thead>
        <tbody id="fRec"></tbody></table></div>
    </div>
    <div class="toolbar">
      <div class="search"><input id="fSearch" placeholder="Search host, User ID or recruiter"></div>
      <select id="fOnly"><option value="">All hosts</option><option value="bonus">With bonus only</option></select>
    </div>
    <div class="card p0"><div class="table-wrap"><table class="table">
      <thead><tr><th>User ID</th><th>SID #</th><th>Broadcaster</th><th>Referred by</th><th class="num">Days</th><th class="num">Hours</th><th class="num">Total coins</th><th>Report</th><th class="num">Individual referral bonus</th><th></th></tr></thead>
      <tbody id="fHosts"></tbody></table></div></div>
    <p class="muted small">Bonuses update automatically when hosts submit or update their coins, days and hours. Returned reports are not counted.</p>`;
  S.f.fSearch ??= ""; S.f.fOnly ??= "";
  bindFilter("fSearch", "fSearch", updateReferrals);
  bindFilter("fOnly", "fOnly", updateReferrals);
  onAct(el, {
    rules: () => rulesModal(),
    host: id => hostBonusModal(id),
    adjust: id => overallModal(id),
    release: id => releaseReferral(id),
    undo: id => undoReferral(id),
    export: () => {
      const { hosts, recruiters } = computeReferrals();
      downloadCSV(`referral-bonus-${S.agency || "all"}-${S.month}.csv`, [
        ["AGENCY", "USER ID", "SID #", "BROADCASTER", "REFERRED BY", "DAYS", "HOURS", "TOTAL COINS", "INDIVIDUAL REFERRAL BONUS"],
        ...hosts.map(h => [agencyName(h.agency), h.r.userId, h.r.sid, h.r.name, h.recruiter, h.r.days, h.r.hours, h.r.coins, h.bonus]),
        [],
        ["AGENCY", "RECRUITER", "HOSTS", "TOTAL REFERRED", "INDIVIDUAL BONUSES", "OVERALL BONUS", "TOTAL RECRUITER BONUS", "STATUS"],
        ...recruiters.map(g => [agencyName(g.agency), g.recruiter, g.hosts.length, g.coins, g.individual, g.overall, g.total, g.released ? "released" : "pending"]),
      ]);
    },
  });
}

function updateReferrals() {
  const { hosts, recruiters } = computeReferrals();
  const grand = sum(recruiters, g => g.total);
  const paid = sum(recruiters, g => g.paid);
  const pendingTotal = sum(recruiters.filter(g => !g.released), g => g.total);
  $("#fStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Total recruiter bonus</div><div class="stat-value">${peso(grand)}</div><div class="stat-foot">${recruiters.filter(g => g.total > 0).length} recruiters earning</div></div>
    <div class="stat"><div class="stat-label">Individual bonuses</div><div class="stat-value">${peso(sum(recruiters, g => g.individual))}</div><div class="stat-foot">${hosts.filter(h => h.bonus > 0).length} of ${hosts.length} hosts qualified</div></div>
    <div class="stat"><div class="stat-label">Overall bonuses</div><div class="stat-value">${peso(sum(recruiters, g => g.overall))}</div><div class="stat-foot">${num(sum(hosts, h => h.r.coins))} coins referred</div></div>
    <div class="stat goldish"><div class="stat-label">Pending</div><div class="stat-value">${peso(pendingTotal)}</div><div class="stat-foot">${peso(paid)} released</div></div>`;

  const ags = S.agency ? [S.agency] : [...new Set(recruiters.map(g => g.agency))];
  $("#fRuleNote").innerHTML = ags.map(a => {
    const r = rulesFor(a);
    return `${S.agency ? "" : `<b>${esc(agencyShort(a))}:</b> `}Host qualifies with ${r.minDays}+ days and ${r.minHours}+ hours · Individual: ${r.individual.map(t => `${num(t.min)}→${peso(t.bonus).replace(".00", "")}`).join(", ")} · Overall: ${r.overall.map(t => `${num(t.min)}→${peso(t.bonus).replace(".00", "")}`).join(", ")}`;
  }).join("<br>") || "";

  $("#fRec").innerHTML = recruiters.length ? recruiters.map(g => `
    <tr>
      <td><div class="strong">${esc(g.recruiter)}</div>${S.agency ? "" : `<div class="muted small">${esc(agencyShort(g.agency))}</div>`}</td>
      <td class="num">${g.hosts.length}${g.unverified ? ` <span class="muted small" title="Reports not yet verified">(${g.unverified} unverified)</span>` : ""}</td>
      <td class="num">${num(g.coins)}</td>
      <td class="num">${peso(g.individual)}</td>
      <td class="num">${peso(g.overall)}${typeof g.pay?.overallOverride === "number" ? ' <span class="badge badge-muted" title="Set by admin">adj</span>' : ""}</td>
      <td class="num strong">${peso(g.total)}${g.changed ? `<div class="small neg" title="Numbers changed after release">Released ${peso(g.pay.total)}</div>` : ""}</td>
      <td>${badge(g.released ? "released" : "pending")}</td>
      <td><div class="actions">
        ${g.released ? `<button class="btn btn-outline btn-sm" data-act="undo" data-id="${g.id}">Undo</button>`
          : `<button class="btn btn-gold btn-sm" data-act="release" data-id="${g.id}" ${g.total > 0 ? "" : "disabled"}>Release</button>`}
        <button class="btn btn-outline btn-sm" data-act="adjust" data-id="${g.id}">Adjust</button></div></td>
    </tr>`).join("") : emptyRow(8, `No host reports for ${monthLabel(S.month)} yet. They appear here as soon as hosts submit.`);

  const { fSearch: q, fOnly: only } = S.f;
  const rows = hosts.filter(h => matches(q, h.r.name, h.r.userId, h.r.sid, h.recruiter) && (!only || h.bonus > 0))
    .sort((a, b) => agOrder(a.agency) - agOrder(b.agency) || userNum(a.r.userId) - userNum(b.r.userId));
  $("#fHosts").innerHTML = rows.length ? rows.map(h => `
    <tr>
      <td class="strong">${esc(h.r.userId)}</td><td class="mono">${esc(h.r.sid)}</td>
      <td><div class="strong">${esc(h.r.name)}</div>${S.agency ? "" : `<div class="muted small">${esc(agencyShort(h.agency))}</div>`}</td>
      <td>${esc(h.recruiter)}</td>
      <td class="num">${num(h.r.days)}</td><td class="num">${num(h.r.hours)}</td><td class="num strong">${num(h.r.coins)}</td>
      <td>${badge(h.r.status)}</td>
      <td class="num strong">${h.bonus ? peso(h.bonus) : '<span class="muted">0</span>'}${h.overridden ? ' <span class="badge badge-muted" title="Set by admin">adj</span>' : !h.qualified && h.r.coins ? '<div class="muted small">below days/hours</div>' : ""}</td>
      <td class="actions"><button class="btn btn-outline btn-sm" data-act="host" data-id="${h.r.id}">Edit</button></td>
    </tr>`).join("") : emptyRow(10, hosts.length ? "No hosts match." : "No reports yet for this month.");
}

function tierRows(name, tiers) {
  return `<table class="table table-plain" data-tiers="${name}"><thead><tr><th>${name === "individual" ? "Host coins at least" : "Recruiter's total referred coins at least"}</th><th>Bonus (₱)</th><th></th></tr></thead><tbody>
    ${tiers.map(t => tierRow(t)).join("")}</tbody></table>
    <button type="button" class="linkish small" data-addtier="${name}">+ Add tier</button>`;
}
const tierRow = (t = { min: "", bonus: "" }) => `<tr><td><input type="number" min="0" class="t-min" value="${t.min}"></td><td><input type="number" min="0" class="t-bonus" value="${t.bonus}"></td><td><button type="button" class="icon-btn" data-deltier>×</button></td></tr>`;

function rulesModal() {
  let agency = S.agency || AGENCIES[0].id;
  const m = openModal({
    title: "Referral bonus rules", size: "lg",
    body: `
      ${field("Agency", `<select id="ruleAgency">${agencyOptions(agency)}</select>`)}
      <div id="ruleBody"></div>
      <label class="check"><input type="checkbox" id="ruleAll"> Use these rules for all agencies</label>`,
    footer: `<button class="btn btn-ghost left" id="ruleReset">Reset to defaults</button><button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="ruleSave">Save rules</button>`,
  });
  const draw = r => {
    $("#ruleBody", m).innerHTML = `
      <div class="form-grid">
        ${field("Host needs at least (live days)", `<input type="number" min="0" id="rDays" value="${r.minDays}">`)}
        ${field("Host needs at least (live hours)", `<input type="number" min="0" step="0.1" id="rHours" value="${r.minHours}">`)}
      </div>
      <h4 style="margin:6px 0 4px">Individual referral bonus <span class="muted small">(per host)</span></h4>${tierRows("individual", r.individual)}
      <h4 style="margin:18px 0 4px">Overall recruiter bonus <span class="muted small">(per recruiter, from all their hosts' coins)</span></h4>${tierRows("overall", r.overall)}
      <p class="muted small" style="margin-top:12px">The highest tier reached is used. Hosts who don't meet the days/hours get no individual bonus, but their coins still count toward the recruiter's total.</p>`;
  };
  draw(rulesFor(agency));
  $("#ruleAgency", m).onchange = e => { agency = e.target.value; draw(rulesFor(agency)); };
  $("#ruleReset", m).onclick = () => draw(DEFAULT_RULES);
  m.addEventListener("click", e => {
    const add = e.target.closest("[data-addtier]");
    if (add) $(`[data-tiers=${add.dataset.addtier}] tbody`, m).insertAdjacentHTML("beforeend", tierRow());
    if (e.target.closest("[data-deltier]")) e.target.closest("tr").remove();
  });
  const read = name => $$(`[data-tiers=${name}] tbody tr`, m)
    .filter(tr => $(".t-min", tr).value !== "" && $(".t-bonus", tr).value !== "")
    .map(tr => ({ min: Number($(".t-min", tr).value), bonus: Number($(".t-bonus", tr).value) }))
    .filter(t => t.min >= 0 && t.bonus >= 0)
    .sort((a, b) => a.min - b.min);
  $("#ruleSave", m).onclick = e => busy(e.target, async () => {
    const rules = { minDays: Number($("#rDays", m).value) || 0, minHours: Number($("#rHours", m).value) || 0, individual: read("individual"), overall: read("overall") };
    const targets = $("#ruleAll", m).checked ? AGENCIES.map(a => a.id) : [agency];
    await setDoc(doc(db, "settings", "referralRules"), Object.fromEntries(targets.map(a => [a, rules])), { merge: true });
    toast(targets.length > 1 ? "Rules saved for all agencies" : `Rules saved for ${agencyName(agency)}`);
    closeModal();
  });
}

function hostBonusModal(reportId) {
  const h = computeReferrals().hosts.find(x => x.r.id === reportId);
  if (!h) return;
  const m = openModal({
    title: `${h.r.name} · referral bonus`, size: "sm",
    body: `<p class="muted">${num(h.r.coins)} coins · ${num(h.r.days)} days · ${num(h.r.hours)} hours · referred by <b>${esc(h.recruiter)}</b></p>
      <p>Automatic bonus: <b>${peso(h.auto)}</b>${h.qualified ? "" : " (below the days/hours requirement)"}</p>
      ${field("Bonus to use (₱)", `<input type="number" min="0" id="ovr" value="${h.overridden ? h.bonus : ""}" placeholder="Leave blank = automatic">`, "Leave blank to use the automatic amount.")}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="ovrSave">Save</button>`,
  });
  $("#ovrSave", m).onclick = e => busy(e.target, async () => {
    const v = $("#ovr", m).value.trim();
    await updateDoc(doc(db, "reports", reportId), { referralOverride: v === "" ? null : Number(v) });
    toast(v === "" ? "Using automatic bonus" : "Bonus adjusted");
    closeModal();
  });
}

function overallModal(id) {
  const g = computeReferrals().recruiters.find(x => x.id === id);
  if (!g) return;
  const m = openModal({
    title: `${g.recruiter} · overall bonus`, size: "sm",
    body: `<p class="muted">${g.hosts.length} hosts · ${num(g.coins)} coins referred in ${monthLabel(S.month)}</p>
      <p>Automatic overall bonus: <b>${peso(g.autoOverall)}</b></p>
      ${field("Overall bonus to use (₱)", `<input type="number" min="0" id="ovr" value="${typeof g.pay?.overallOverride === "number" ? g.pay.overallOverride : ""}" placeholder="Leave blank = automatic">`)}
      ${field("Note", `<input id="ovrNote" value="${esc(g.pay?.note || "")}">`)}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="ovrSave">Save</button>`,
  });
  $("#ovrSave", m).onclick = e => busy(e.target, async () => {
    const v = $("#ovr", m).value.trim();
    await setDoc(doc(db, "referralPayouts", id), { agency: g.agency, month: S.month, recruiter: g.recruiter, overallOverride: v === "" ? null : Number(v), note: $("#ovrNote", m).value.trim() }, { merge: true });
    toast("Saved");
    closeModal();
  });
}

async function releaseReferral(id) {
  const g = computeReferrals().recruiters.find(x => x.id === id);
  if (!g) return;
  const warn = g.unverified ? ` ${g.unverified} of their hosts' reports aren't verified yet.` : "";
  if (!(await confirmDialog(`Release ${peso(g.total)} referral bonus to ${g.recruiter} for ${monthLabel(S.month)}?${warn} It will be recorded as money out today.`, { okText: "Release" }))) return;
  const rec = S.recruiters.find(r => norm(r.name) === g.recruiter && (!r.agency || r.agency === g.agency));
  run(async () => {
    const batch = writeBatch(db);
    batch.set(doc(db, "referralPayouts", id), {
      agency: g.agency, month: S.month, recruiter: g.recruiter, hostCount: g.hosts.length, coins: g.coins,
      individual: g.individual, overall: g.overall, total: g.total, status: "released", releasedAt: today(),
    }, { merge: true });
    batch.set(doc(collection(db, "transactions")), {
      direction: "out", agency: g.agency, category: "Referral bonus", payeeType: "recruiter",
      payeeId: rec?.id || null, payeeName: g.recruiter, amount: g.total, date: today(), month: today().slice(0, 7),
      status: "completed", referralPayoutId: id, notes: `Referral bonus · ${monthLabel(S.month)}`, createdAt: serverTimestamp(),
    });
    await batch.commit();
  }, `Released ${peso(g.total)} to ${g.recruiter}`);
}

async function undoReferral(id) {
  if (!(await confirmDialog("Set this referral bonus back to pending? Its money-out record will be removed.", { okText: "Mark pending" }))) return;
  run(async () => {
    const batch = writeBatch(db);
    batch.update(doc(db, "referralPayouts", id), { status: "pending", releasedAt: null });
    S.transactions.filter(t => t.referralPayoutId === id).forEach(t => batch.delete(doc(db, "transactions", t.id)));
    await batch.commit();
  }, "Set back to pending");
}

/* ============================== Calendar ============================== */
const EVENT_TYPES = [
  { id: "event", label: "Event / PK", tone: "gold" },
  { id: "payout", label: "Payout / Deadline", tone: "ok" },
  { id: "meeting", label: "Meeting / Orientation", tone: "dark" },
  { id: "audition", label: "Audition", tone: "warn" },
  { id: "other", label: "Other", tone: "muted" },
];
const ET = Object.fromEntries(EVENT_TYPES.map(t => [t.id, t]));
const evTone = e => ET[e.type]?.tone || "muted";
const fmtTime = t => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const dayLabel = d => new Date(d + "T00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
function agendaItem(e) {
  const range = e.endDate && e.endDate !== e.date ? `${dayLabel(e.date)} – ${dayLabel(e.endDate)}` : dayLabel(e.date);
  return `<button class="agenda-item" data-act="editEvent" data-id="${e.id}">
    <span class="ev-dot ev-${evTone(e)}"></span>
    <span class="agenda-main"><span class="strong">${esc(e.title)}</span>
      <span class="muted small">${range}${e.time ? " · " + fmtTime(e.time) : ""} · ${esc(ET[e.type]?.label || "Other")} · ${esc(e.agency ? agencyShort(e.agency) : "All agencies")}</span>
      ${e.notes ? `<span class="muted small agenda-notes">${esc(e.notes)}</span>` : ""}</span></button>`;
}
const eventsOn = (list, d) => list.filter(e => e.date <= d && (e.endDate || e.date) >= d);

function mountCalendar(el) {
  el.innerHTML = `
    <div class="toolbar">
      <select id="evType"><option value="">All event types</option>${EVENT_TYPES.map(t => `<option value="${t.id}">${t.label}</option>`).join("")}</select>
      <div class="legend">${EVENT_TYPES.map(t => `<span><i class="ev-${t.tone}"></i>${t.label}</span>`).join("")}</div>
      <div class="spacer"></div>
      <button class="btn btn-outline" data-act="today">Today</button>
      <button class="btn btn-gold" data-act="addEvent">+ Add event</button>
    </div>
    <div class="grid-cal">
      <div class="card p0"><div class="cal" id="cal"></div></div>
      <div class="card"><div class="card-head"><h3 id="agendaTitle">This month</h3></div><div class="agenda" id="agenda"></div></div>
    </div>`;
  S.f.evType ??= "";
  bindFilter("evType", "evType", updateCalendar);
  onAct(el, {
    addEvent: (_, b) => eventModal(null, b.dataset.date),
    editEvent: id => eventModal(find("events", id)),
    today: () => setMonth(currentMonth()),
  });
}
function updateCalendar() {
  const list = A("events").filter(e => !S.f.evType || e.type === S.f.evType);
  const [y, mo] = S.month.split("-").map(Number);
  const first = new Date(y, mo - 1, 1).getDay();
  const days = new Date(y, mo, 0).getDate();
  const t = today();
  const cells = [];
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach(d => cells.push(`<div class="cal-head">${d}</div>`));
  for (let i = 0; i < first; i++) cells.push(`<div class="cal-day out"></div>`);
  for (let d = 1; d <= days; d++) {
    const ds = `${S.month}-${String(d).padStart(2, "0")}`;
    const evs = eventsOn(list, ds).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
    cells.push(`<div class="cal-day ${ds === t ? "today" : ""}">
      <div class="cal-top"><span class="cal-num">${d}</span><button class="cal-add" data-act="addEvent" data-date="${ds}" title="Add event on ${dayLabel(ds)}">+</button></div>
      ${evs.slice(0, 3).map(e => `<button class="ev-chip ev-${evTone(e)}" data-act="editEvent" data-id="${e.id}" title="${esc(e.title)}">${e.time ? `<b>${fmtTime(e.time).replace(":00", "")}</b> ` : ""}${esc(e.title)}</button>`).join("")}
      ${evs.length > 3 ? `<div class="muted small">+${evs.length - 3} more</div>` : ""}
    </div>`);
  }
  while (cells.length % 7) cells.push(`<div class="cal-day out"></div>`);
  $("#cal").innerHTML = cells.join("");
  const monthEnd = `${S.month}-${String(days).padStart(2, "0")}`;
  const inThisMonth = list.filter(e => e.date <= monthEnd && (e.endDate || e.date) >= `${S.month}-01`).sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || ""));
  $("#agendaTitle").textContent = `${monthLabel(S.month)} · ${inThisMonth.length} event${inThisMonth.length === 1 ? "" : "s"}`;
  $("#agenda").innerHTML = inThisMonth.length ? inThisMonth.map(agendaItem).join("")
    : `<div class="empty-state">No events this month.<br>Click a day or “+ Add event”.</div>`;
}
function eventModal(e = null, date = null) {
  const v = e || { title: "", type: "event", agency: S.agency, date: date || (S.month === currentMonth() ? today() : `${S.month}-01`), endDate: "", time: "", notes: "" };
  const m = openModal({
    title: e ? "Edit event" : "Add event",
    body: `<div class="form-grid">
      <div class="full">${field("Title", `<input name="title" value="${esc(v.title)}" placeholder="e.g. Christmas PK Battle" required>`)}</div>
      ${field("Type", `<select name="type">${EVENT_TYPES.map(t => `<option value="${t.id}" ${v.type === t.id ? "selected" : ""}>${t.label}</option>`).join("")}</select>`)}
      ${field("Agency", `<select name="agency">${agencyOptions(v.agency || "", { blank: "All agencies" })}</select>`)}
      ${field("Date", `<input name="date" type="date" value="${esc(v.date)}" required>`)}
      ${field("End date (optional)", `<input name="endDate" type="date" value="${esc(v.endDate || "")}">`, "For events that run several days.")}
      ${field("Time (optional)", `<input name="time" type="time" value="${esc(v.time || "")}">`)}
      <div class="full">${field("Details", `<textarea name="notes" placeholder="Mechanics, prizes, who's joining, links…">${esc(v.notes || "")}</textarea>`)}</div>
    </div>`,
    footer: `${e ? `<button class="btn btn-ghost left" id="delBtn" style="color:var(--bad)">Delete</button>` : ""}
      <button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="saveBtn">${e ? "Save" : "Add event"}</button>`,
  });
  $("#saveBtn", m).onclick = ev => busy(ev.target, async () => {
    const d = formValues($(".modal-body", m));
    if (!d.title) return toast("Please enter a title.", "error");
    if (!d.date) return toast("Please pick a date.", "error");
    if (d.endDate && d.endDate < d.date) return toast("End date can't be before the start date.", "error");
    if (d.endDate === d.date) d.endDate = "";
    d.month = d.date.slice(0, 7);
    if (e) await updateDoc(doc(db, "events", e.id), { ...d, updatedAt: serverTimestamp() });
    else await addDoc(collection(db, "events"), { ...d, createdAt: serverTimestamp() });
    toast(e ? "Event updated" : `Added “${d.title}” on ${dayLabel(d.date)}`);
    closeModal();
  });
  $("#delBtn", m)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`Delete “${e.title}”?`, { okText: "Delete", danger: true }))) return;
    run(() => deleteDoc(doc(db, "events", e.id)), "Event deleted");
  });
}
