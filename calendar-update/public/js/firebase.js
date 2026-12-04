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

/**
 * Host sign-up: creates the login, then checks the SID against the roster.
 * If the SID isn't in the roster (or is already claimed) the new login is removed again.
 */
export async function registerHost(sid, password) {
  const cred = await createUserWithEmailAndPassword(auth, hostEmail(sid), password);
  try {
    const b = await findMyBroadcaster(cred.user);
    if (!b) throw Object.assign(new Error("This SID # is not in the agency roster yet. Please contact your admin."), { code: "app/not-in-roster" });
    if (b.uid && b.uid !== cred.user.uid) throw Object.assign(new Error("This SID # is already registered. Please sign in or contact your admin."), { code: "app/claimed" });
    await updateDoc(doc(db, "broadcasters", b.id), { uid: cred.user.uid, registeredAt: serverTimestamp() });
    return b;
  } catch (e) {
    await deleteUser(cred.user).catch(() => signOut(auth));
    throw e;
  }
}
