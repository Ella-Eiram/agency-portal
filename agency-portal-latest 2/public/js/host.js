import {
  auth, db, onAuthStateChanged, signOut, collection, doc, onSnapshot, query, where, setDoc, updateDoc,
  serverTimestamp, isAdmin, findMyBroadcaster, findMyRecruiter, sidFromUser, EmailAuthProvider, reauthenticateWithCredential, updatePassword,
} from "./firebase.js";
import { AGENCY_NAME, AGENCIES } from "./firebase-config.js";
import { $, $$, esc, peso, num, toast, openModal, closeModal, busy, friendlyError, currentMonth, monthLabel, fmtDate, badge, formValues, field } from "./ui.js";

$$("[data-agency]").forEach(e => (e.textContent = AGENCY_NAME));
document.title = `My Portal · ${AGENCY_NAME}`;

const S = { me: null, sid: null, reports: [], rewards: [] };

$("#logoutBtn").onclick = () => signOut(auth);
$("#pwBtn").onclick = passwordModal;

onAuthStateChanged(auth, async user => {
  if (!user) return location.replace("index.html");
  try {
    if (await isAdmin(user.uid)) return location.replace("admin.html");
    const me = await findMyBroadcaster(user);
    if (!me) {
      if (await findMyRecruiter(user)) return location.replace("recruiter.html");
      return notLinked("Your SID # is no longer in the agency roster. Please contact your admin.");
    }
    if (me.uid && me.uid !== user.uid) return notLinked("This SID # is linked to a different login. Please contact your admin.");
    if (!me.uid) await updateDoc(doc(db, "broadcasters", me.id), { uid: user.uid, registeredAt: serverTimestamp() });
    S.sid = sidFromUser(user);
    mount();
    findMyRecruiter(user).then(r => { if (r && (!r.uid || r.uid === user.uid)) $("#roleBtn").hidden = false; }).catch(() => {});
    onSnapshot(doc(db, "broadcasters", me.id), s => { if (s.exists()) { S.me = { id: s.id, ...s.data() }; renderProfile(); } });
    onSnapshot(query(collection(db, "reports"), where("sid", "==", S.sid)), s => { S.reports = s.docs.map(d => ({ id: d.id, ...d.data() })); renderReports(); });
    onSnapshot(query(collection(db, "rewards"), where("sid", "==", S.sid)), s => { S.rewards = s.docs.map(d => ({ id: d.id, ...d.data() })); renderRewards(); });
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
  const f = $("#reportForm");
  f.month.value = currentMonth();
  f.month.max = currentMonth();
  f.month.onchange = fillForm;
  f.onsubmit = submitReport;
  $("#rwFilter").onchange = renderRewards;
}

function renderProfile() {
  const b = S.me;
  const ag = AGENCIES.find(a => a.id === b.agency);
  $("#hAgency").textContent = ag ? ag.name : "Welcome back";
  if (ag) { document.title = `My Portal · ${ag.name}`; $$("[data-agency]").forEach(e => (e.textContent = ag.name)); }
  $("#hName").textContent = b.name;
  $("#hUserId").textContent = b.userId || "—";
  $("#hSid").textContent = b.sid;
  $("#hRecruiter").textContent = b.recruiter || "—";
  $("#hContract").textContent = fmtDate(b.contractDate);
  $("#hLevel").textContent = b.hostLevel || "HOST";
}

function renderStats() {
  const m = currentMonth();
  const r = S.reports.find(x => x.month === m);
  const pend = S.rewards.filter(x => x.status === "pending");
  const rel = S.rewards.filter(x => x.status === "released");
  $("#hStats").innerHTML = `
    <div class="stat feature"><div class="stat-label">Coins · ${monthLabel(m, true)}</div><div class="stat-value">${r ? num(r.coins) : "0"}</div><div class="stat-foot">${r ? badge(r.status) : "Not submitted yet"}</div></div>
    <div class="stat"><div class="stat-label">Live hours</div><div class="stat-value">${r ? num(r.hours) : "0"}</div><div class="stat-foot">${r ? num(r.days) : 0} live days this month</div></div>
    <div class="stat goldish"><div class="stat-label">Pending rewards</div><div class="stat-value">${peso(pend.reduce((t, x) => t + (+x.amount || 0), 0))}</div><div class="stat-foot">${pend.length} waiting for release</div></div>
    <div class="stat"><div class="stat-label">Total received</div><div class="stat-value pos">${peso(rel.reduce((t, x) => t + (+x.amount || 0), 0))}</div><div class="stat-foot">${rel.length} rewards released</div></div>`;
}

function renderReports() {
  renderStats();
  fillForm();
  const rows = [...S.reports].sort((a, b) => b.month.localeCompare(a.month));
  $("#histBody").innerHTML = rows.length ? rows.map(r => `<tr>
    <td class="strong">${monthLabel(r.month)}</td><td class="num strong">${num(r.coins)}</td><td class="num">${num(r.days)}</td><td class="num">${num(r.hours)}</td>
    <td>${badge(r.status)}</td><td class="wrap muted">${esc(r.adminNote || "")}</td></tr>`).join("")
    : `<tr class="empty"><td colspan="6">No reports yet. Submit your first monthly report above.</td></tr>`;
}

function fillForm() {
  const f = $("#reportForm");
  if (!f) return;
  const r = S.reports.find(x => x.month === f.month.value);
  const locked = r?.status === "verified";
  f.coins.value = r ? r.coins : "";
  f.days.value = r ? r.days : "";
  f.hours.value = r ? r.hours : "";
  f.notes.value = r?.notes || "";
  [f.coins, f.days, f.hours, f.notes].forEach(i => (i.disabled = locked));
  $("#submitBtn").disabled = locked;
  $("#submitBtn").textContent = locked ? "Verified — locked" : r ? "Update report" : "Submit report";
  $("#formStatus").innerHTML = r ? badge(r.status) : badge("missing");
  $("#formNote").innerHTML =
    r?.status === "returned" ? `<div class="alert alert-bad"><b>Returned by admin:</b> ${esc(r.adminNote || "Please check and resubmit.")}</div>`
    : locked ? `<div class="alert alert-ok">This month was verified by the admin. Contact them if something needs changing.</div>`
    : r ? `<div class="alert alert-warn">Submitted — waiting for admin review. You can still update it.</div>` : "";
}

function submitReport(e) {
  e.preventDefault();
  const f = e.target;
  const d = formValues(f);
  if (d.month > currentMonth()) return toast("You can't report a future month.", "error");
  busy($("#submitBtn"), async () => {
    const b = S.me;
    await setDoc(doc(db, "reports", `${b.id}_${d.month}`), {
      broadcasterId: b.id, agency: b.agency || "", recruiter: b.recruiter || "", sid: b.sid, userId: b.userId, name: b.name, month: d.month,
      coins: d.coins, days: d.days, hours: d.hours, notes: d.notes,
      status: "submitted", updatedAt: serverTimestamp(),
    }, { merge: true });
    toast(`Report for ${monthLabel(d.month)} sent to admin`);
  }, "Sending…");
}

function renderRewards() {
  renderStats();
  const st = $("#rwFilter").value;
  const list = S.rewards.filter(r => !st || r.status === st)
    .sort((a, b) => b.month.localeCompare(a.month) || (a.status === "pending" ? -1 : 1));
  $("#rwList").innerHTML = list.length ? list.map(r => `
    <div class="reward">
      <div>
        <div class="t">${esc(r.title || (r.type === "event" ? "Event award" : "Monthly reward"))}</div>
        <div class="muted small">${badge(r.type)} · ${monthLabel(r.month)}${r.notes ? ` · ${esc(r.notes)}` : ""}</div>
      </div>
      <div><div class="amt">${peso(r.amount)}</div>
        <div style="text-align:right;margin-top:4px">${badge(r.status)}${r.releasedAt ? `<div class="muted small">${fmtDate(r.releasedAt)}</div>` : ""}</div></div>
    </div>`).join("")
    : `<div class="empty-state">No rewards ${st ? `marked ${st}` : "yet"}. Rewards appear here once the admin adds them.</div>`;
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
