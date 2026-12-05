import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged,
  deleteUser, EmailAuthProvider, reauthenticateWithCredential, updatePassword,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, limit, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, HOST_EMAIL_DOMAIN } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export {
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged,
  deleteUser, EmailAuthProvider, reauthenticateWithCredential, updatePassword,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, limit, writeBatch, serverTimestamp,
};

/** Hosts use their StarMaker SID # to log in; Firebase Auth needs an email, so we map it. */
export function hostEmail(sid) {
  return `${cleanSid(sid)}@${HOST_EMAIL_DOMAIN}`;
}
export function cleanSid(sid) {
  return String(sid ?? "").replace(/\s+/g, "").toLowerCase();
}
export function sidFromUser(user) {
  const [sid, domain] = String(user?.email || "").split("@");
  return domain === HOST_EMAIL_DOMAIN ? sid : null;
}

/** True when the signed-in user has a document in the `admins` collection. */
export async function isAdmin(uid) {
  const snap = await getDoc(doc(db, "admins", uid));
  return snap.exists();
}

/** Finds the roster record whose SID # matches the signed-in host. */
export async function findMyBroadcaster(user) {
  const sid = sidFromUser(user);
  if (!sid) return null;
  const snap = await getDocs(query(collection(db, "broadcasters"), where("sid", "==", sid), limit(1)));
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/** Finds the recruiter record whose SID # matches the signed-in user. */
export async function findMyRecruiter(user) {
  const sid = sidFromUser(user);
  if (!sid) return null;
  const snap = await getDocs(query(collection(db, "recruiters"), where("sid", "==", sid), limit(1)));
  return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/** Links a recruiter record to this login (and records which recruiter the login belongs to). */
export async function claimRecruiter(user, r) {
  const batch = writeBatch(db);
  batch.update(doc(db, "recruiters", r.id), { uid: user.uid, registeredAt: serverTimestamp() });
  batch.set(doc(db, "recruiterLogins", user.uid), { recruiterId: r.id, name: r.name, agency: r.agency || "" });
  await batch.commit();
}

/**
 * Sign-up for hosts AND recruiters: creates the login, then looks for the SID # in the
 * broadcaster roster and the recruiter list. If it's in neither (or already claimed) the login is removed again.
 */
export async function registerAccount(sid, password) {
  const cred = await createUserWithEmailAndPassword(auth, hostEmail(sid), password);
  const user = cred.user;
  try {
    const b = await findMyBroadcaster(user);
    const r = await findMyRecruiter(user);
    const bOk = b && (!b.uid || b.uid === user.uid);
    const rOk = r && (!r.uid || r.uid === user.uid);
    if (!b && !r) throw Object.assign(new Error("This SID # is not in the agency roster or recruiter list yet. Please contact your admin."), { code: "app/not-in-roster" });
    if (!bOk && !rOk) throw Object.assign(new Error("This SID # is already registered. Please sign in or contact your admin."), { code: "app/claimed" });
    if (bOk && !b.uid) await updateDoc(doc(db, "broadcasters", b.id), { uid: user.uid, registeredAt: serverTimestamp() });
    if (rOk && !r.uid) await claimRecruiter(user, r);
    return { b: bOk ? b : null, r: rOk ? r : null };
  } catch (e) {
    await deleteUser(user).catch(() => signOut(auth));
    throw e;
  }
}
