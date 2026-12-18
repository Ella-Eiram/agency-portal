import { auth, signInWithEmailAndPassword, signOut, onAuthStateChanged, hostEmail, isAdmin, registerAccount, findMyBroadcaster, findMyRecruiter, cleanSid } from "./firebase.js";
import { AGENCY_NAME } from "./firebase-config.js";
import { $, $$, esc, busy, friendlyError, enhancePasswords } from "./ui.js";
enhancePasswords();

$$("[data-agency]").forEach(e => (e.textContent = AGENCY_NAME));
$("#yr").textContent = new Date().getFullYear();

const forms = ["hostLogin", "hostSignup", "adminLogin"];
// "host" or "recruiter" — someone who is both picks which portal to open
let role = localStorage.getItem("loginRole") === "recruiter" ? "recruiter" : "host";
const PAGE = { host: "host.html", recruiter: "recruiter.html" };
const copyFor = id => ({
  hostLogin: [role === "recruiter" ? "Recruiter sign in" : "Welcome back",
    role === "recruiter" ? "See your recruited hosts and referral bonus. Sign in with your StarMaker SID #." : "Sign in with your StarMaker SID #."],
  hostSignup: [role === "recruiter" ? "Create your recruiter account" : "Create your account",
    role === "recruiter" ? "First time here? Register with your StarMaker SID #." : "First time here? Register with your SID #."],
  adminLogin: ["Admin sign in", "Manage hosts, rewards and cash flow."],
}[id]);
let working = false;

function show(id) {
  forms.forEach(f => ($("#" + f).hidden = f !== id));
  $$(".tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === (id === "adminLogin" ? "admin" : role)));
  [$("#formTitle").textContent, $("#formSub").textContent] = copyFor(id);
  $("[data-role-word]").textContent = role === "recruiter" ? "New recruiter?" : "New host?";
  $("#signupNote").textContent = role === "recruiter"
    ? "Use the same SID # as your StarMaker account. The admin must add it to your recruiter profile first."
    : "Use the same SID # as your StarMaker account. It must already be in the agency roster.";
  $("#hostLogin button[type=submit]").textContent = role === "recruiter" ? "Sign in as recruiter" : "Sign in";
  msg("");
}
/** Opens the portal for the chosen role; if this SID # doesn't have that role, explains and offers the other. */
async function goTo(user) {
  const b = await findMyBroadcaster(user), r = await findMyRecruiter(user);
  const has = { host: !!b, recruiter: !!r };
  if (has[role]) return location.replace(PAGE[role]);
  const other = role === "host" ? "recruiter" : "host";
  await signOut(auth);
  working = false;
  if (has[other]) msg(`This SID # is registered as a ${other}, not a ${role}. Choose the “${other === "host" ? "Host" : "Recruiter"}” tab to sign in.`);
  else msg("This SID # isn't in the roster or recruiter list. Please contact your admin.");
}
function msg(text, type = "bad") {
  $("#msg").innerHTML = text ? `<div class="alert alert-${type}">${esc(text)}</div>` : "";
}

$$(".tabs button").forEach(b => (b.onclick = () => {
  if (b.dataset.tab !== "admin") { role = b.dataset.tab; localStorage.setItem("loginRole", role); }
  const onSignup = !$("#hostSignup").hidden && b.dataset.tab !== "admin";
  show(b.dataset.tab === "admin" ? "adminLogin" : onSignup ? "hostSignup" : "hostLogin");
}));
show("hostLogin");
$$("[data-go]").forEach(b => (b.onclick = () => show(b.dataset.go)));

if (new URLSearchParams(location.search).get("e") === "notadmin") msg("That account is not an admin.");

// Already signed in? Send to the right page.
onAuthStateChanged(auth, async user => {
  if (!user || working) return;
  try {
    if (await isAdmin(user.uid)) location.replace("admin.html");
    else {
      const b = await findMyBroadcaster(user), r = await findMyRecruiter(user);
      if (role === "recruiter" ? r : b) location.replace(PAGE[role]);
      else if (b || r) location.replace(b ? PAGE.host : PAGE.recruiter);
    }
  } catch { /* stay on login */ }
});

$("#hostLogin").onsubmit = e => {
  e.preventDefault();
  const f = e.target;
  working = true;
  busy(f.querySelector("button[type=submit]"), async () => {
    msg("");
    try {
      const cred = await signInWithEmailAndPassword(auth, hostEmail(f.sid.value), f.password.value);
      await goTo(cred.user);
    } catch (err) {
      working = false;
      msg(err.code === "auth/invalid-credential" || err.code === "auth/invalid-login-credentials"
        ? "Incorrect SID # or password. New here? Create your account first."
        : friendlyError(err));
    }
  }, "Signing in…");
};

$("#hostSignup").onsubmit = e => {
  e.preventDefault();
  const f = e.target;
  if (!/^[0-9a-z._-]{4,}$/i.test(cleanSid(f.sid.value))) return msg("Please enter a valid SID #.");
  if (f.password.value !== f.confirm.value) return msg("Passwords don't match.");
  working = true;
  busy(f.querySelector("button[type=submit]"), async () => {
    msg("");
    try {
      const { b, r } = await registerAccount(f.sid.value, f.password.value);
      msg(b ? `Welcome, ${b.name}! Your account is linked to User ID ${b.userId}.${r ? " You also have the recruiter view." : ""}`
            : `Welcome, ${r.name}! Your recruiter account is ready.`, "ok");
      const want = role === "recruiter" ? (r ? "recruiter" : "host") : (b ? "host" : "recruiter");
      if (want !== role) msg(`Your account is ready, but this SID # is only registered as a ${want}. Opening the ${want} portal…`, "ok");
      setTimeout(() => location.replace(PAGE[want]), 1200);
    } catch (err) {
      working = false;
      msg(err.code === "auth/email-already-in-use"
        ? "This SID # already has an account. Please sign in instead."
        : friendlyError(err));
    }
  }, "Checking roster…");
};

$("#adminLogin").onsubmit = e => {
  e.preventDefault();
  const f = e.target;
  working = true;
  busy(f.querySelector("button[type=submit]"), async () => {
    msg("");
    try {
      const cred = await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value);
      if (!(await isAdmin(cred.user.uid))) { await signOut(auth); working = false; return msg("That account is not an admin."); }
      location.replace("admin.html");
    } catch (err) { working = false; msg(friendlyError(err)); }
  }, "Signing in…");
};

/* ---- "Get the app" box ---- */
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let deferredPrompt = null;
if (!standalone) {
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferredPrompt = e;
    $("#installBox").hidden = false;
  });
  if (isIOS) {
    $("#installBox").hidden = false;
    $("#installHint").innerHTML = "On iPhone: tap <b>Share</b> <span aria-hidden=\"true\">⬆︎</span> then <b>Add to Home Screen</b>.";
    $("#installBtn").textContent = "How?";
  }
  $("#installBtn").onclick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (outcome === "accepted") $("#installBox").hidden = true;
    } else {
      msg("To install: on iPhone tap Share then “Add to Home Screen”. On Android open the browser menu (⋮) then “Install app” or “Add to Home screen”.", "ok");
    }
  };
  window.addEventListener("appinstalled", () => ($("#installBox").hidden = true));
}
