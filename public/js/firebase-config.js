// 1. Firebase console → Project settings → Your apps → Web app → copy the config here.
// (These keys are safe to commit — access is protected by firestore.rules.)
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.appspot.com",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID",
};

// 2. Name shown in the logo and page titles.
export const AGENCY_NAME = "Agency Portal";

// Hosts sign in with their SID #. Behind the scenes it becomes
// <SID>@<this domain> in Firebase Authentication. You don't need to own this domain.
export const HOST_EMAIL_DOMAIN = "hosts.agency-portal.app";
