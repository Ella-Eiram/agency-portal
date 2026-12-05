import {
  auth, db, onAuthStateChanged, signOut, collection, doc, onSnapshot, query, where,
  isAdmin, findMyBroadcaster, findMyRecruiter, claimRecruiter, EmailAuthProvider, reauthenticateWithCredential, updatePassword,
} from "./firebase.js";
import { AGENCY_NAME, AGENCIES } from "./firebase-config.js";
import { NO_RECRUITER, rulesFrom, hostBonus, recruiterTotals, payoutId } from "./referral.js";
import { $, $$, esc, peso, num, toast, openModal, closeModal, busy, friendlyError, currentMonth, shiftMonth, monthLabel, fmtDate, badge, formValues, field } from "./ui.js";

$$("[data-agency]").forEach(e => (e.textContent = AGENCY_NAME));
document.title = `Recruiter Portal · ${AGENCY_NAME}`;

const S = { me: null, month: currentMonth(), agency: "", hosts: [], reports: [], payouts: [], rules: {} };
const agencyName = id => AGENCIES.find(a => a.id === id)?.name || "Unassigned";
const agencyShort = id => AGENCIES.find(a => a.id === id)?.short || "Unassigned";
const agOrder = id => { const i = AGENCIES.findIndex(a => a.id === id); return i < 0 ? 99 : i; };
const agencyBadge = id => badge(agencyShort(id), String(id).startsWith("oxymoron") ? "dark" : id ? "gold" : "muted");
/** Agencies this recruiter has hosts (or reports) in. */
const myAgencies = () => [...new Set([...S.hosts.map(h => h.agency || ""), ...S.reports.map(r => r.agency || "")])].sort((a, b) => agOrder(a) - agOrder(b));
const userNum = id => parseInt(String(id || "").replace(/\D/g, ""), 10) || 0;
const sum = (arr, f) => arr.reduce((t, x) => t + (Number(f(x)) || 0), 0);

$("#logoutBtn").onclick = () => signOut(auth);
$("#pwBtn").onclick = passwordModal;

onAuthStateChanged(auth, async user => {
  if (!user) return location.replace("index.html");
  try {
    if (await isAdmin(user.uid)) return location.replace("admin.html");
    const r = await findMyRecruiter(user);
    if (!r) {
      if (await findMyBroadcaster(user)) return location.replace("host.html");
      return notLinked("Your SID # isn't in the recruiter list. Please contact your admin.");
    }
    if (r.uid && r.uid !== user.uid) return notLinked("This SID # is linked to a different login. Please contact your admin.");
    if (!r.uid) await claimRecruiter(user, r);
    S.me = r;
    mount();
    findMyBroadcaster(user).then(b => { if (b) $("#roleBtn").hidden = false; }).catch(() => {});

    // Only this recruiter's hosts, in every agency (the security rules enforce the same filter).
    const mine = col => query(collection(db, col), where("recruiter", "==", r.name));
    const fail = e => { console.error(e); toast(friendlyError(e), "error"); };
    onSnapshot(doc(db, "recruiters", r.id), s => { if (s.exists()) { S.me = { id: s.id, ...s.data() }; render(); } }, fail);
    onSnapshot(mine("broadcasters"), s => { S.hosts = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); }, fail);
    onSnapshot(mine("reports"), s => { S.reports = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); }, fail);
    onSnapshot(mine("referralPayouts"), s => { S.payouts = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); }, fail);
    onSnapshot(doc(db, "settings", "referralRules"), s => { S.rules = s.exists() ? s.data() : {}; render(); }, () => {});
  } catch (e) {
    console.error(e);
    notLinked(friendlyError(e));
  }
});

function notLinked(text) {
  $("#page").innerHTML = `<div class="card" style="max-width:520px;margin:40px auto;text-align:center">
    <h3 class="serif" style="font-size:22px;margin-bottom:8px">We couldn't open your portal</h3>
    <p class="muted">${esc(text)}</p></div>`;
}

function mount() {
  $("#page").innerHTML = "";
  $("#page").appendChild($("#tpl").content.cloneNode(true));
  $("#monthInput").value = S.month;
  $("#monthInput").max = currentMonth();
  $("#monthInput").onchange = e => { if (e.target.value) { S.month = e.target.value; render(); } };
  $("#prevMonth").onclick = () => setMonth(shiftMonth(S.month, -1));
  $("#nextMonth").onclick = () => setMonth(shiftMonth(S.month, 1));
  $("#hostFilter").onchange = render;
  $("#agencyFilter").onchange = e => { S.agency = e.target.value; render(); };
}
function setMonth(m) { S.month = m; $("#monthInput").value = m; render(); }

/** Bonus for one month, worked out per agency exactly like the admin's Referral Bonus page. */
function monthSummary(month, agency = S.agency) {
  const reps = S.reports.filter(r => r.month === month && r.status !== "returned" && (!agency || (r.agency || "") === agency));
  const byAgency = new Map();
  reps.forEach(r => {
    const ag = r.agency || "";
    if (!byAgency.has(ag)) byAgency.set(ag, []);
    byAgency.get(ag).push({ r, ...hostBonus(r, rulesFrom(S.rules, ag)) });
  });
  const parts = [...byAgency.entries()].map(([agency, hosts]) => {
    const coins = sum(hosts, h => h.r.coins);
    const individual = sum(hosts, h => h.bonus);
    const payout = S.payouts.find(p => p.id === payoutId(agency, month, S.me.name));
    const t = recruiterTotals({ coins, individual, rules: rulesFrom(S.rules, agency), payout });
    return { agency, hosts, coins, individual, ...t, paid: t.released ? Number(payout.total) || 0 : 0, releasedAt: payout?.releasedAt };
  });
  const hosts = parts.flatMap(p => p.hosts);
  return {
    parts, hosts,
    coins: sum(parts, p => p.coins), individual: sum(parts, p => p.individual), overall: sum(parts, p => p.overall),
    total: sum(parts, p => p.total), paid: sum(parts, p => p.paid),
    released: parts.length > 0 && parts.every(p => p.released || p.total === 0) && parts.some(p => p.released),
    releasedAt: parts.map(p => p.releasedAt).filter(Boolean).sort().pop(),
  };
}

function render() {
  if (!S.me || !$("#rName")) return;
  const r = S.me;
  $("#rName").textContent = r.name;
  const ags = myAgencies();
  $("#rAgency").textContent = ags.length ? `Recruiter · ${ags.map(agencyName).join(" · ")}` : "Recruiter";
  // agency filter (only shown when they recruit in more than one agency)
  const sel = $("#agencyFilter");
  if (S.agency && !ags.includes(S.agency)) S.agency = "";
  sel.hidden = ags.length < 2;
  sel.innerHTML = `<option value="">All agencies</option>` + ags.map(a => `<option value="${a}" ${S.agency === a ? "selected" : ""}>${esc(agencyName(a))}</option>`).join("");
  const inAg = x => !S.agency || (x.agency || "") === S.agency;
  $("#rHosts").textContent = num(S.hosts.filter(inAg).length);
  $("#rAllCoins").textContent = num(sum(S.reports.filter(x => x.status !== "returned" && inAg(x)), x => x.coins));
  $("#rAllPaid").textContent = peso(sum(S.payouts.filter(p => p.status === "released" && inAg(p)), p => p.total));

  const m = monthSummary(S.month);
  const status = m.total === 0 ? '<span class="muted">Nothing earned yet</span>' : m.released ? `${badge("released")} <span class="muted small">${fmtDate(m.releasedAt)}</span>` : badge("pending");
  $("#rStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Total bonus · ${monthLabel(S.month, true)}</div><div class="stat-value">${peso(m.total)}</div><div class="stat-foot">${status}</div></div>
    <div class="stat"><div class="stat-label">Individual bonuses</div><div class="stat-value">${peso(m.individual)}</div><div class="stat-foot">${m.hosts.filter(h => h.bonus > 0).length} hosts earning you a bonus</div></div>
    <div class="stat"><div class="stat-label">Overall bonus</div><div class="stat-value">${peso(m.overall)}</div><div class="stat-foot">${num(m.coins)} coins referred this month</div></div>
    <div class="stat goldish"><div class="stat-label">Reports in</div><div class="stat-value">${m.hosts.length} / ${S.hosts.filter(inAg).filter(h => h.status === "PASSED").length || S.hosts.filter(inAg).length}</div><div class="stat-foot">of your hosts this month</div></div>`;

  // By-agency breakdown (bonus is worked out per agency)
  const showBreak = !S.agency && ags.length > 1;
  $("#agencyCard").hidden = !showBreak;
  if (showBreak) {
    $("#agencyBody").innerHTML = ags.map(a => {
      const s = monthSummary(S.month, a);
      return `<tr><td>${agencyBadge(a)}</td><td class="num">${S.hosts.filter(h => (h.agency || "") === a).length}</td><td class="num">${s.hosts.length}</td>
        <td class="num">${num(s.coins)}</td><td class="num">${peso(s.individual)}</td><td class="num">${peso(s.overall)}</td><td class="num strong">${peso(s.total)}</td>
        <td>${s.total === 0 ? '<span class="muted">—</span>' : badge(s.released ? "released" : "pending")}</td></tr>`;
    }).join("");
  }

  // Hosts table: every recruited host, with this month's report if any
  const filter = $("#hostFilter").value;
  const repByHost = new Map(m.hosts.map(h => [h.r.broadcasterId, h]));
  const extra = m.hosts.filter(h => !S.hosts.some(b => b.id === h.r.broadcasterId)); // reported, but since moved
  const rows = [...S.hosts.filter(inAg).map(b => ({ b, h: repByHost.get(b.id) })), ...extra.map(h => ({ b: { userId: h.r.userId, name: h.r.name, agency: h.r.agency }, h }))]
    .filter(({ h }) => !filter || (filter === "reported" ? h : h && h.bonus > 0))
    .sort((a, b) => agOrder(a.b.agency || "") - agOrder(b.b.agency || "") || (b.h?.r.coins || 0) - (a.h?.r.coins || 0) || userNum(a.b.userId) - userNum(b.b.userId));
  $("#hostsTitle").textContent = `My hosts · ${S.agency ? agencyName(S.agency) + " · " : ""}${monthLabel(S.month)}`;
  $("#agencyCol").hidden = !!S.agency;
  $("#hostBody").innerHTML = rows.length ? rows.map(({ b, h }) => `
    <tr>
      ${S.agency ? "" : `<td>${agencyBadge(b.agency || "")}</td>`}
      <td class="strong">${esc(b.userId || "—")}</td><td class="strong">${esc(b.name)}</td>
      <td class="num strong">${h ? num(h.r.coins) : "—"}</td><td class="num">${h ? num(h.r.days) : "—"}</td><td class="num">${h ? num(h.r.hours) : "—"}</td>
      <td>${badge(h ? h.r.status : "missing")}</td>
      <td class="num strong">${h && h.bonus ? peso(h.bonus) : '<span class="muted">—</span>'}</td>
    </tr>`).join("")
    : `<tr class="empty"><td colspan="8">${S.hosts.length ? "No hosts match this filter." : "No hosts are listed under your name yet."}</td></tr>`;

  // History: every month that has reports
  const months = [...new Set(S.reports.map(x => x.month))].sort().reverse();
  $("#histBody").innerHTML = months.length ? months.map(mo => {
    const s = monthSummary(mo);
    return `<tr><td class="strong">${monthLabel(mo)}</td><td class="num">${num(s.coins)}</td><td class="num strong">${peso(s.total)}</td>
      <td>${s.total === 0 ? '<span class="muted">—</span>' : badge(s.released ? "released" : "pending")}</td></tr>`;
  }).join("") : `<tr class="empty"><td colspan="4">No months yet.</td></tr>`;

  // Rules
  const show = S.agency ? [S.agency] : ags.length ? ags : [""];
  // agencies sharing the same chart are shown once
  const groups = new Map();
  show.forEach(a => { const k = JSON.stringify(rulesFrom(S.rules, a)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); });
  $("#rulesBox").innerHTML = [...groups.values()].map(same => {
    const a = same[0];
    const ru = rulesFrom(S.rules, a);
    const list = t => t.map(x => `<tr><td>${num(x.min)} coins</td><td class="num strong">${peso(x.bonus).replace(".00", "")}</td></tr>`).join("");
    return `${groups.size > 1 ? `<h4 style="margin:10px 0 4px">${esc(same.map(agencyName).join(" · "))}</h4>` : ""}
      ${ru.minDays || ru.minHours ? `<p class="small muted">A host counts when they have at least ${ru.minDays} live days and ${ru.minHours} live hours.</p>` : ""}
      <p class="small"><b>Individual</b> — from each host's coins</p>
      <table class="table table-plain"><tbody>${list(ru.individual)}</tbody></table>
      <p class="small" style="margin-top:12px"><b>Overall</b> — from all your hosts' coins together</p>
      <table class="table table-plain"><tbody>${list(ru.overall)}</tbody></table>`;
  }).join("") + `<p class="muted small" style="margin-top:12px">Total bonus = individual bonuses + overall bonus. It shows as Pending until the admin releases it.</p>`;
}

function passwordModal() {
  const m = openModal({
    title: "Change password", size: "sm",
    body: `${field("Current password", `<input name="current" type="password" autocomplete="current-password">`)}
      ${field("New password", `<input name="next" type="password" minlength="6" autocomplete="new-password">`)}
      ${field("Confirm new password", `<input name="confirm" type="password" minlength="6" autocomplete="new-password">`)}`,
    footer: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-gold" id="pwSave">Update password</button>`,
  });
  $("#pwSave", m).onclick = e => busy(e.target, async () => {
    const d = formValues($(".modal-body", m));
    if (d.next.length < 6) return toast("New password must be at least 6 characters.", "error");
    if (d.next !== d.confirm) return toast("New passwords don't match.", "error");
    const user = auth.currentUser;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, d.current));
    await updatePassword(user, d.next);
    toast("Password updated");
    closeModal();
  });
}
