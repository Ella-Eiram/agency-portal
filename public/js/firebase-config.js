// 1. Firebase console → Project settings → Your apps → Web app → copy the config here.
// (These keys are safe to commit — access is protected by firestore.rules.)
export const firebaseConfig = {
  apiKey: "AIzaSyA2QnF6VWM83Jrfs-OmYzw9EW2oML0iQOo",
  authDomain: "agency-portal-d9113.firebaseapp.com",
  projectId: "agency-portal-d9113",
  storageBucket: "agency-portal-d9113.firebasestorage.app",
  messagingSenderId: "411944117164",
  appId: "1:411944117164:web:83a003b57e45ee901b1009",
};

// 2. Name shown in the logo and page titles.
export const AGENCY_NAME = "Agency Portal";

// The agencies managed in this system. `id` is stored in the database — don't change it later.
export const AGENCIES = [
  { id: "scq1", name: "SCQ Agency Branch 1", short: "SCQ Branch 1" },
  { id: "scq2", name: "SCQ Agency Branch 2", short: "SCQ Branch 2" },
  { id: "oxymoron", name: "Oxymoron Agency", short: "Oxymoron" },
  { id: "oxymoron1", name: "Oxymoron Agency - Branch 1", short: "Oxymoron B1" },
];

// Hosts sign in with their SID #. Behind the scenes it becomes
// <SID>@<this domain> in Firebase Authentication. You don't need to own this domain.
export const HOST_EMAIL_DOMAIN = "hosts.agency-portal.app";
