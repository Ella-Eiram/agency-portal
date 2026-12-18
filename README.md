# Agency Portal

A payroll and roster system for a StarMaker live-streaming agency, built with **Firebase** (Auth + Firestore + Hosting).

- **Admin console** (`/admin`): broadcaster roster, host reports, monthly rewards and event awards, recruiters, cash flow (money in and money out).
- **Host portal** (`/host`): hosts submit their monthly coins, live days and live hours, and follow their rewards (pending or released).

The design uses white, gold and black, and works on phones as well as computers.

---

## Agencies

The system manages three agencies, defined in `public/js/firebase-config.js` (`AGENCIES`):

| ID | Name |
|---|---|
| `scq1` | SCQ Agency Branch 1 |
| `scq2` | SCQ Agency Branch 2 |
| `oxymoron` | Oxymoron Agency |
| `oxymoron1` | Oxymoron Agency - Branch 1 |

- Every broadcaster belongs to one agency. Their reports and rewards are tagged with it automatically.
- Every money in or money out entry is tagged with an agency.
- The **agency switcher** at the top of the admin console (All agencies / one agency) filters every page, total and CSV export. With **All agencies**, the dashboard shows a side-by-side *By agency* table.
- User IDs (S10001…) are numbered **per agency**, so each branch can keep its own numbering. A SID # can only be in one agency, because hosts log in with it.
- Recruiters can belong to one agency or to **All agencies**.
- Hosts see their agency's name in their portal.

## Recruiter portal

Recruiters sign in at the same link (**Host / Recruiter** tab) with their StarMaker SID # and see **only their own hosts**:
their hosts' monthly coins, live days and live hours, their referral bonus each month (individual + overall = total), whether it's **Pending** or **Released**, their bonus history, and the bonus chart.

Setup: **Admin → Recruiters → Edit** → enter the recruiter's **SID #**. The recruiter then chooses **Create your account** and signs up with that SID #.
Someone who is both a host and a recruiter uses one login and gets a **Host view / Recruiter view** button.
Host SID #s and host rewards are not shown to recruiters.

## Calendar

**Admin → Calendar** is a month view for tracking what's happening. Click a day (or **+ Add event**) to add an event with a title, type (Event / PK, Payout / Deadline, Meeting / Orientation, Audition, Other), agency (or all agencies), date, optional end date for events that run several days, optional time, and details. Click any event to edit or delete it. The calendar follows the agency switcher and month picker, and the Dashboard shows the next upcoming events.

## Referral bonus (recruiters)

**Admin → Referral Bonus** builds the monthly computation table, like the OXREFERRAL BONUS sheet, for whichever agency and month is selected:

- **Host table:** User ID, SID #, broadcaster, referred by (the roster's RECRUITER), days, hours, total coins and **individual referral bonus**. It fills in automatically as hosts submit their coins, days and hours. Returned reports aren't counted.
- **Recruiter performance:** each recruiter's hosts, total referred coins, individual bonuses, **overall bonus** and **total recruiter bonus**, with **Release** (records money out in Cash Flow) and **Undo**.
- **Bonus rules** (editable per agency, or for all agencies at once). The defaults follow Oxymoron's **Lifetime Referral Bonus** chart, for all agencies, with no live days or hours requirement:
  - Individual bonus by a referred host's coins: 31,500 → ₱300 · 60,000 → ₱500 · 90,000 → ₱750 · 120,000 → ₱1,000 · 180,000 → ₱1,500.
  - Overall bonus by the recruiter's total referred coins: 45,000 → ₱100 · 90,000 → ₱250 · 300,000 → ₱2,000 · 750,000 → ₱5,500 · 1.5M → ₱16,000 · 3M → ₱40,000 · 6M → ₱100,000.
- **Edit** (per host) or **Adjust** (per recruiter) overrides an amount by hand. Leave the field blank to go back to automatic.

## How it works

| Who | What they do |
|---|---|
| **Admin** | Adds broadcasters (or imports the Google Sheet roster as CSV), verifies or returns host reports, adds monthly rewards and event awards, releases payouts, records recruiter commissions and other money in or out. |
| **Host** | **Signs up first** with their StarMaker **SID #** and a password. The app checks the SID # against the roster: if it matches, the account is linked to that host's User ID (e.g. `S10001`). If it doesn't match, no account is created. After that the host signs in with SID # and password. |

Everything updates in real time: when a host submits a report, it appears on the admin's screen right away.

### Money flow
- **Rewards** are created as **Pending**. When the admin clicks **Release**, the reward becomes **Released** and a *money out* entry is added to Cash Flow automatically.
- **Undo** sets a reward back to Pending and removes its Cash Flow entry.
- **Recruiter payouts** and other income or expenses are recorded in **Cash Flow** (or with *Record payout* on the Recruiters page).

---

## Mobile app (Android and iPhone)

The portal is an installable app (PWA): it has its own icon, opens full screen, and keeps working briefly if the connection drops.
Updates appear automatically after every `firebase deploy`, so nobody needs to reinstall.

- **Android (Chrome):** open the link → tap **Install** in the "Get the app" box (or menu ⋮ → **Install app**).
- **iPhone (Safari):** open the link → **Share** → **Add to Home Screen**.

Play Store / App Store versions can be generated from the live site at <https://www.pwabuilder.com> (see the chat instructions). Both stores require a developer account.

## Setup (about 10 minutes)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> and click **Add project**.
2. **Build → Authentication → Get started →** enable **Email/Password**.
3. **Build → Firestore Database → Create database** (production mode, choose a region near you, e.g. `asia-southeast1`).
4. **Project settings (gear icon) → Your apps → Web (`</>`)**: register the app and copy the `firebaseConfig`.

### 2. Configure the app
- Paste the config into `public/js/firebase-config.js`.
- Optional: change `AGENCY_NAME` in the same file.
- Put your project ID in `.firebaserc`.

### 3. Create the first admin
1. **Authentication → Users → Add user**: enter your admin email and password.
2. Copy that user's **User UID**.
3. **Firestore → Start collection** named `admins`. Set the **Document ID** to that UID and add any field (e.g. `email` = your email).

To add more admins later, repeat these steps.

### 4. Deploy
```bash
npm install -g firebase-tools
firebase login
firebase deploy            # deploys the website + Firestore security rules
```
Your app will be live at `https://<project-id>.web.app`.

To try it on your own computer first: `firebase serve` (or `npx serve public`).

### 5. Put it on GitHub
```bash
git init
git add .
git commit -m "Agency Portal: admin console and host portal"
git branch -M main
git remote add origin https://github.com/<your-username>/agency-portal.git
git push -u origin main
```
(Create the empty `agency-portal` repository on github.com first.)

---

## Importing the roster from Google Sheets
1. In the MASTER ROSTER sheet: **File → Download → Comma-separated values (.csv)**.
2. Admin console → **Broadcasters → Import CSV**, choose which agency the sheet belongs to, then choose the file. Import each branch's sheet separately.

The columns it uses are USER ID, SID #, BROADCASTER NAME, RECRUITER, AUDITION DATE, STATUS, CONTRACT DATE, ORIENTATION and NEW HOST LEVEL. Rows whose SID # already exists are skipped. Dates like `12/1/2025` and `12/01/2025` are both accepted.

**Re-importing a newer sheet:** leave **"Update hosts already in the roster"** ticked. Hosts are matched by SID #: existing ones get the new details (and keep their login, reports and rewards), and new ones are added.

**Deleting hosts:** tick the boxes in the Broadcasters table (the top box selects everything shown, so filter by agency or search first), then click **Delete selected** and type DELETE to confirm.

Then click **Recruiters → Sync from roster** to create a record for every recruiter name in the roster.

---

## Common admin tasks

| Task | Where |
|---|---|
| Host forgot their password | Firebase console → Authentication → delete the user, then in the app **Broadcasters → Edit → Unlink account**. The host can then sign up again. |
| Host typed the wrong numbers | **Host Reports → Return** (with a note). The host fixes it and resubmits. |
| Lock a month's numbers | **Host Reports → Verify**. Verified reports can't be edited by the host. |
| Enter a report for a host | **Host Reports → Enter** |
| See a past month | Use the month picker at the top right |
| Export for Excel/Sheets | **Export CSV** on Broadcasters, Reports, Rewards and Cash Flow |

---

## Data structure (Firestore)

| Collection | What's inside |
|---|---|
| `admins/{uid}` | One document per admin (created manually in the console) |
| `broadcasters` | agency, userId, sid, name, recruiter, auditionDate, status, contractDate, orientation, hostLevel, uid (set when the host signs up) |
| `recruiterLogins/{uid}` | recruiterId, name, agency — which recruiter a login belongs to |
| `reports/{broadcasterId}_{YYYY-MM}` | agency, recruiter, month, coins, days, hours, notes, status (`submitted` / `verified` / `returned`), adminNote |
| `rewards` | agency, broadcasterId, month, type (`monthly` / `event`), title, amount, status (`pending` / `released`), releasedAt |
| `recruiters` | name, sid, uid, agency (blank = all), contact, commissionRate, notes |
| `referralPayouts/{agency}_{YYYY-MM}_{RECRUITER}` | recruiter, individual, overall, total, status, overallOverride |
| `events` | title, type, agency (blank = all), date, endDate, time, notes |
| `settings/referralRules` | bonus rules per agency |
| `transactions` | agency, direction (`in` / `out`), date, month, category, payeeType, payeeId, payeeName, amount, status, rewardId |

## Security
`firestore.rules` ensures that:
- only admins can read or change the roster, rewards, recruiters and cash flow;
- a host can only see their **own** roster record, reports and rewards;
- a host can only claim an **unclaimed** roster record whose SID # matches the one they signed up with;
- a host can't edit a report once the admin has verified it.

> If you change `HOST_EMAIL_DOMAIN` in `firebase-config.js`, update the same domain in `firestore.rules` (`isHost()`).

## Project structure
```
public/
  index.html        Sign in / Sign up (Host + Admin tabs)
  admin.html        Admin console
  host.html         Host portal
  css/style.css     White / gold / black theme
  js/firebase-config.js   ← your Firebase keys
  js/firebase.js    Firebase setup, host sign-up logic
  js/login.js       Sign-in / sign-up page
  js/admin.js       Admin console
  js/host.js        Host portal
  js/ui.js          Shared helpers (modals, toasts, formatting)
firestore.rules     Security rules
firebase.json       Hosting + rules config
```
