import { auth, signInWithEmailAndPassword, signOut, onAuthStateChanged, hostEmail, isAdmin, registerAccount, findMyBroadcaster, findMyRecruiter, cleanSid } from "./firebase.js";
import { AGENCY_NAME } from "./firebase-config.js";
import { $, $$, esc, busy, friendlyError } from "./ui.js";

$$("[data-agency]").forEach(e => (e.textContent = AGENCY_NAME));
$("#yr").textContent = new Date().getFullYear();

const forms = ["hostLogin", "hostSignup", "adminLogin"];
const copy = {
  hostLogin: ["Welcome back", "Hosts and recruiters: sign in with your StarMaker SID #."],
  hostSignup: ["Create your account", "First time here? Hosts and recruiters register with their SID #."],
  adminLogin: ["Admin sign in", "Manage hosts, rewards and cash flow."],
};
let working = false;

function show(id) {
  forms.forEach(f => ($("#" + f).hidden = f !== id));
  $$(".tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === (id === "adminLogin" ? "admin" : "host")));
  [$("#formTitle").textContent, $("#formSub").textContent] = copy[id];
  msg("");
}
function msg(text, type = "bad") {
  $("#msg").innerHTML = text ? `<div class="alert alert-${type}">${esc(text)}</div>` : "";
}

$$(".tabs button").forEach(b => (b.onclick = () => show(b.dataset.tab === "admin" ? "adminLogin" : "hostLogin")));
$$("[data-go]").forEach(b => (b.onclick = () => show(b.dataset.go)));

if (new URLSearchParams(location.search).get("e") === "notadmin") msg("That account is not an admin.");

// Already signed in? Send to the right page.
onAuthStateChanged(auth, async user => {
  if (!user || working) return;
  try {
    if (await isAdmin(user.uid)) location.replace("admin.html");
    else if (await findMyBroadcaster(user)) location.replace("host.html");
    else if (await findMyRecruiter(user)) location.replace("recruiter.html");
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
      location.replace((await findMyBroadcaster(cred.user)) ? "host.html" : (await findMyRecruiter(cred.user)) ? "recruiter.html" : "host.html");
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
      setTimeout(() => location.replace(b ? "host.html" : "recruiter.html"), 900);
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
