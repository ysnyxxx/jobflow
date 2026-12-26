# JobFlow — Personal Job Application Tracker

**Live demo:** https://jobflow-six-delta.vercel.app

JobFlow is a full-stack web app for tracking job applications from "to apply" to offer. It has a Kanban board, match scores, a dashboard with charts, and CSV import/export. It runs immediately in **demo mode** (browser `localStorage` with realistic sample data). Once Firebase keys are added it switches to **cloud mode**: Google sign-in and per-user data in Firestore.

<!-- Screenshots: replace with your own captures -->
| Dashboard | Board | Mobile |
| --- | --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Board](docs/screenshots/board.png) | ![Mobile](docs/screenshots/mobile.png) |

See [DESIGN.md](DESIGN.md) for the design system: tokens, rationale, accessibility checks, and the before/after UI audit.

## Features

- **Dashboard (`/`)**: KPI cards (Total Tracked, Applied / Active, Assessments & Interviews, Average Match Score), an interactive status bar chart (click a bar to open that column on the board), and a *Top Priority Roles* table sorted by score.
- **Follow-ups**: upcoming interviews are pinned at the top of the Daily Digest, followed by applications with no reply for 7 days (overdue at 14) and interviews with no feedback for 5. **Draft email** writes a follow-up or interview confirmation to edit and copy; JobFlow never sends email. **Followed up** restarts the count.
- **Interviews in Google Calendar**: date, time, round, interviewer and meeting link are read from the email. **Add to Calendar** opens a pre-filled event, or saves it directly once Calendar is connected. See [Google Calendar](#google-calendar).
- **Reply rates**: reply rate, interview rate and average days to the first reply, by role type or by channel. Counts are shown next to each rate because small groups change quickly. Automatic confirmations do not count as replies.
- **Kanban board (`/board`)**: seven status columns, a status dropdown on every card (works on touch and keyboard, no drag-only UX), search by company / role / Req ID, multi-select status filter chips (kept in the URL), and sorting by *Score High–Low* or *Recently Updated*.
- **Add / edit / delete**: accessible modal form (native `<dialog>`: focus trap, Esc to close) with inline validation. The detail page (`/jobs/[id]`) edits every field, including long notes, and asks for confirmation before deleting.
- **CSV import & export**: export to `jobflow-export.csv`. Import maps common headers (`Company`, `Role`/`Position`, `Location`, `Score`, `Current Status`/`Status`, `Req ID`, `Notes`, `URL`/`Link`) and **upserts**: rows match existing records by Req ID, or by Company + Role when there is no Req ID. Matches are updated and the rest are added. A summary toast reports added / updated / unchanged / skipped. Try [`public/sample-import.csv`](public/sample-import.csv).
- **Auto-Track (`/sync`)**: reads recruiting emails, parses them with Gemini (or keyword rules), matches them to tracked jobs and moves cards automatically. Includes a **Daily Digest & Action Required** section on the dashboard, an activity timeline on each job, a *Pending review* queue for unmatched emails, and a one-click **Simulate email sync** demo. See [Auto-Track](#auto-track).
- **UX & accessibility**: responsive from 375px to 1440px, loading skeletons, empty states, toast notifications (`aria-live`), labelled controls, a skip link, visible focus rings, and a screen-reader table behind the chart.

## Tech stack

| Area | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, Cache Components) · React 19 · TypeScript |
| Styling | Tailwind CSS v4 with semantic design tokens · light / dark / system theme · `lucide-react` · Inter, Bricolage Grotesque, JetBrains Mono |
| Charts | Recharts |
| CSV | PapaParse |
| Data | Firebase Firestore + Firebase Auth (Google), with a `localStorage` fallback |
| AI | Google Gemini API (structured JSON output) with a deterministic rule-based fallback |
| Testing | Playwright E2E (desktop Chrome + Pixel 7, light + dark) and Playwright-run unit tests |
| Deploy | Vercel |

## Architecture

```
src/
├── app/                    # routes: / (dashboard), /board, /jobs/[id], /sync
│   └── api/
│       ├── parse-email/    # POST: email → structured update (Gemini or rules)
│       ├── sync-emails/    # GET: daily Vercel Cron · POST: "Sync now" (Gmail → Firestore)
│       └── gmail/          # connect, callback, disconnect, status (Gmail OAuth)
├── components/             # Navbar, StatCards, StatusChart, JobCard, JobModal, CsvToolbar,
│   │                       # DailyDigest, SyncCenter, ActivityTimeline, ...
│   └── Providers.tsx       # auth + data context used by every page
├── lib/
│   ├── firebase.ts         # lazy, safe init (no-op when env vars are missing)
│   ├── jobService.ts       # JobRepository interface + localStorage and Firestore implementations
│   ├── csv.ts              # CSV parse/export + upsert merge logic
│   ├── emailParser.ts      # rule-based email parser (fallback, runs in browser and server)
│   ├── autoTrackService.ts # match emails to jobs, apply status changes, build the activity log
│   ├── mockData.ts         # 12 sample grad / SWE / QA / Unity roles
│   ├── mockEmails.ts       # demo inbox for "Simulate email sync"
│   └── server/             # Gemini, Firebase Admin, ID token check, Gmail OAuth + sync
└── types/job.ts            # JobStatus, JobApplication, ActivityLogEntry, ParsedEmail
tests/                      # Playwright E2E + unit tests
firestore.rules             # per-user security rules
vercel.json                 # daily cron for /api/sync-emails
```

The UI talks only to the `JobRepository` interface (`list`, `save`, `saveMany`, `remove`). Which backend sits behind it is decided once, in `Providers.tsx`:

| Situation | Storage |
| --- | --- |
| No Firebase env vars | `localStorage` demo mode, seeded with sample data on the first visit. Samples you have not edited are renewed each day, so their dates stay current |
| Firebase configured, signed in with Google | Firestore `users/{uid}/jobs/{jobId}`; empty at first, with a **Load sample data** button |
| Firebase configured, "Explore the demo" chosen | `localStorage` demo mode |

## Getting started

Requires Node.js 20+.

```bash
npm install
npm run dev          # http://localhost:3000 (runs in demo mode with no setup)
```

### Connect Firebase (optional)

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com) and add a **Web app**.
2. **Authentication → Sign-in method →** enable **Google**. Under **Settings → Authorized domains**, add your Vercel domain.
3. **Firestore Database →** create a database, then paste the contents of [`firestore.rules`](firestore.rules) into the **Rules** tab and publish. (Users can only read and write their own documents.)
4. Copy the env template and fill in the web app config:

   ```bash
   cp .env.example .env.local
   ```

### Environment variables

| Variable | Description |
| --- | --- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Web API key |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | e.g. `your-project.firebaseapp.com` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Firebase project ID |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Storage bucket |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Sender ID |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | App ID |
| `NEXT_PUBLIC_DATA_MODE` | Optional. `local` forces demo mode even when Firebase keys are set |
| `GEMINI_API_KEY` | Optional, **server-only**. Enables the Gemini parser for signed-in users |
| `GEMINI_MODEL` | Optional. Defaults to `gemini-3.5-flash-lite` |
| `GEMINI_ALLOWED_EMAILS` | Optional, recommended on a public site. Comma-separated accounts allowed to use Gemini |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Phase 2. Google OAuth client for Gmail read-only access |
| `GOOGLE_REDIRECT_URI` | Phase 2. `<site>/api/gmail/callback`, registered on the OAuth client |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | Phase 2. Firebase service account for the Admin SDK |
| `CRON_SECRET` | Phase 2. Protects the daily cron call to `/api/sync-emails`; Vercel sends it automatically |
| `GOOGLE_SHEET_ID` | Google Sheets sync. The ID in the Sheet's URL; share the Sheet with `FIREBASE_CLIENT_EMAIL` |
| `GOOGLE_SHEET_RANGE` | Optional. Defaults to `A1:Z` on the first tab, e.g. `Sheet1!A1:Z` |

Firebase web config values are public identifiers, not secrets; access is protected by the Firestore rules. The Gemini, cron and Google OAuth values **are** secrets: never prefix them with `NEXT_PUBLIC_`.

## Auto-Track

Auto-Track turns recruiting emails into status updates, so the board stays current without manual edits.

```
Gmail (read-only) ──► Vercel Cron 9:00 AM MYT / "Sync now" ──► /api/sync-emails ─┐  Phase 2
Pasted email / Simulate email sync (Sync Center) ──► /api/parse-email ┤      Phase 1 (live)
                                                                      ▼
                                       Gemini 3.5 Flash-Lite, JSON schema output
                                       (fallback: rule-based keyword parser)
                                                                      ▼
                                  autoTrackService: match by Req ID → company + role → company → sender domain
                                  apply forward-only status change, action + deadline, activity log
                                                                      ▼
                              Firestore users/{uid}/jobs  +  users/{uid}/pending (unmatched)
                                                                      ▼
                                   Dashboard: Daily Digest & Action Required
```

**How it decides**

- **Parser**: `/api/parse-email` uses Gemini only when `GEMINI_API_KEY` is set *and* the request carries a valid Firebase ID token (verified server-side with `jose` against Google's public keys), optionally limited to `GEMINI_ALLOWED_EMAILS`. Everyone else, including demo visitors and the E2E tests, gets the rule-based parser, so the feature always works and nobody can spend your Gemini quota.
- **Matching**: an exact Req ID first (also one quoted anywhere in the email), then company + the closest role title, then the company alone if you have exactly one active role there. If the company name matches nothing, the **sender's domain** plus the role is tried (`hr@fdmgroup.com` → *FDM Group Malaysia*). Job boards, recruiting systems and personal mailboxes never count as a company's domain, and anything unclear goes to *Pending review*.
- **Links**: tests, forms and interview booking pages get a button on the job (*Open Assessment*, *Open Form*, *Book Interview*), with *View in Gmail* as a fallback. The server extracts and numbers the links in each email, and Gemini answers with a number in the same request, so it cannot invent a URL and no extra AI call is made. The prompt contains link wording and host only, not the full URLs, which often contain login codes. Only `http(s)` links are saved, and the destination host is shown next to the button.
- **Undo**: the latest status change on a job has an **Undo** button (job page and Daily Digest). It restores the previous status and to-do, and the same email or Sheet cell does not apply the change again.
- **Status changes** only move forward through *Applied → Assessment → Interview → Offer*; *Rejected* and *Offer* always apply. A late "application received" email never undoes an interview.
- **Duplicates**: every email gets a stable id, so syncing the same email twice changes nothing.
- **Unmatched** job emails wait in **Pending review** (`/sync`), where you can add them as a new job, link them to an existing one, or dismiss them.

**Setup (Phase 1)**

1. Create a key at [Google AI Studio](https://aistudio.google.com/apikey) and set `GEMINI_API_KEY` in `.env.local` and in Vercel.
2. On a public deployment, set `GEMINI_ALLOWED_EMAILS` to your own Google account.
3. Republish [`firestore.rules`](firestore.rules): it now also allows `users/{uid}/pending`.

> Privacy: with Gemini enabled, pasted email text is sent to Google for parsing. On the free tier Google may use prompts to improve its products; see the Gemini API terms.

**Phase 2: daily Gmail sync**

Connect Gmail once in the Sync Center. Every morning `vercel.json` runs `GET /api/sync-emails` (01:00 UTC = 9:00 AM MYT; on the Vercel Hobby plan the run can happen any time within that hour). For each connected user it:

1. refreshes the Gmail access token from the stored refresh token,
2. lists likely recruiting emails from the last 3 days (`newer_than:3d`; promotions, social and your own replies excluded), adds any queued by earlier runs, and skips message ids already in `users/{uid}/processedEmails`. Up to 40 are read per run, oldest first,
3. drops obvious noise without an AI call (job alerts, newsletters, login codes, and Jobstreet's "new activity in jobs you applied for" digest unless it contains a result, and its reminders to finish an application). Subjects that mention an application or a hiring stage are always kept,
4. parses the rest in batches of 8 per Gemini request, runs `autoTrackService` against `users/{uid}/jobs`, updates matched jobs and their activity log, and puts unmatched job emails in `users/{uid}/pending` (the same *Pending review* queue as Phase 1),
5. records each message id as processed and stores the run's result for the Sync Center, where every scanned email is counted once: updated, to review, filtered out, not job-related, already handled, queued or failed.

A rate limit, overload or timeout is retried with exponential backoff (2 s, 4 s, 8 s, or longer when Google asks). Emails that still fail, or that do not fit in the 60 s limit, stay queued by id and are read first next time. Keyword rules are used only when Gemini is not configured, rejects the request or cannot read one email, and the Sync Center says so.

Jobs are read and written in one Firestore transaction after parsing, and edits in the browser save only the fields that changed. A sync and an open tab therefore do not overwrite each other.

*Sync now* in the Sync Center runs the same thing for the signed-in user (`POST`, Firebase ID token).

Security:

- Only accounts in `GEMINI_ALLOWED_EMAILS` can connect Gmail (an empty list disables Gmail sync), and the Gmail address itself must also be on the list.
- The refresh token lives in `users/{uid}/private/gmail`. `firestore.rules` blocks all browser access to `private`, `processedEmails` and `gmailConnections`; only the server reads them, through the Firebase Admin SDK.
- The OAuth `state` carries a one-time nonce stored server-side for 10 minutes. *Disconnect* revokes the grant at Google and deletes the token.
- The Gmail scope is `gmail.readonly`: JobFlow can never send, change or delete mail.

Setup:

1. **Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com), select the same project as Firebase):
   1. *APIs & Services → Library*: enable the **Gmail API**.
   2. *Google Auth Platform* (OAuth consent screen): user type **External**, add the scope `.../auth/gmail.readonly`, and add your Gmail address under **Test users**.
   3. *Credentials → Create credentials → OAuth client ID → Web application*. Under **Authorized redirect URIs** add `http://localhost:3000/api/gmail/callback` and `https://<your-app>.vercel.app/api/gmail/callback`. Copy the client ID and secret.
2. **Firebase service account**: Firebase console → *Project settings → Service accounts → Generate new private key*. From the downloaded JSON, copy `project_id`, `client_email` and `private_key`. Delete the file afterwards; never commit it.
3. **Environment variables** (`.env.local` and Vercel): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (the local or Vercel callback URL from step 1.3), `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `CRON_SECRET` and `GEMINI_ALLOWED_EMAILS`. Redeploy after adding them.
4. Republish [`firestore.rules`](firestore.rules).
5. Open `/sync`, signed in, and click **Connect Gmail**.

> While the OAuth consent screen is in **Testing** mode, Google expires refresh tokens after 7 days, so the Sync Center will ask you to reconnect about once a week. Moving the app to **In production** without verification avoids that for personal use, at the cost of an "unverified app" warning when you connect.

## Google Calendar

Interview details come from the same Gemini request that classifies the email, so they cost no extra call. Gemini picks the meeting link by number from the links found in the email; JobFlow looks up the exact URL and accepts only `http(s)`. The date stays editable in the form (and in the Sheet), and the calendar event follows it. Times are in `Asia/Kuala_Lumpur` unless the email names another zone, and last one hour unless it gives an end.

- **Without any setup**, *Add to Calendar* opens a pre-filled Google Calendar event that you save yourself.
- **With Calendar connected** (Sync Center → *Connect Calendar*), *Add to Calendar*, *Update Calendar* and *Remove* change the event directly through `POST /api/calendar/sync`. Nothing is written until you click: the daily sync never touches your calendar. A proposed time is saved as tentative.
- The event id is stored on the job (`interviewEvent.calendarEventId`) and derived from the interview, so a second click or a retry updates the same event. JobFlow cannot see an invitation the company sent itself, so check for one before adding.

Calendar uses its own consent (`calendar.events`) and its own token in `users/{uid}/private/calendar`; the Gmail token is never changed by it. Google revokes access per app and account, so *Disconnect Calendar* only deletes JobFlow's token while Gmail is connected with the same account, and disconnecting Gmail also removes Calendar access.

Setup, in the Google Cloud project used for Gmail: enable the **Google Calendar API**, and add the scope `.../auth/calendar.events` under *Google Auth Platform → Data access*. The redirect URI and environment variables are the same as for Gmail.

## Google Sheets sync

Keep your job list in a Google Sheet and JobFlow follows it, so there is no CSV export and import. The Sheet is the source of truth for **which jobs exist** and their **score, location, link, Req ID, category, application date and notes**; Gmail Auto-Track keeps the **status** current and never touches the score.

```
Google Sheet ──► "Sync Sheets now" (/sync) or daily cron, before Gmail ──► /api/sync-sheets
                 (read-only, Firebase service account, Sheets REST API)          ▼
                          upsert users/{uid}/jobs: match by Req ID, then company + role
```

How rows are applied:

- **Columns** are matched by header name, case-insensitive: *Company*, *Role* (or Position, Job Title), *Location*, *Score* (or Match Score), *Status* (or Current Status, Stage), *Req ID* (or Job ID), *URL* (or Link), *Notes*, *Application Date* and *Category*. Company and Role are required. If another column is missing or not recognised (for example after a rename), **Sync Sheets now** lists it and asks before syncing; you confirm each problem once. The daily sync cannot ask, so it runs and shows a warning in the Sync Center. If the Status column is missing, it adds no new rows until you confirm, because it could not tell which rows are marked *Skip*.
- **New rows** become jobs with exactly the Sheet's values. A blank Score stays **unscored** (shown as —), never a made-up 3.
- **Existing jobs** (same Req ID, or same company with nearly the same role) take the Sheet's score, location, link and Req ID. A blank cell keeps what JobFlow has.
- **Who owns what**: the Sheet owns score, location, link and Req ID, so change those in the Sheet. Status is shared by the Sheet, Gmail and you. JobFlow never writes to the Sheet.
- **Status only moves forward**, and only when the Sheet's status changed since the last sync, so a status you undid or changed in JobFlow is not set again by the same cell. If the Sheet still says *Applied* but Gmail already moved the job to *Interview*, it stays at Interview. *Rejected* and *On Hold* in the Sheet apply; an *Offer* or *Rejected* already in JobFlow is kept.
- **Notes**: the Sheet's notes come first, and anything you wrote in JobFlow is kept below them.
- **Nothing is deleted.** Removing a row from the Sheet leaves the job in JobFlow. A row that repeats a job earlier in the Sheet is skipped.
- Every change is written to the job's activity log ("Updated from Google Sheets: score, status Applied → Assessment").

Setup:

1. In [Google Cloud Console](https://console.cloud.google.com) (the Firebase project): *APIs & Services → Library* → enable the **Google Sheets API**.
2. Open your Sheet → **Share** → add the service account email (`FIREBASE_CLIENT_EMAIL`, ends in `iam.gserviceaccount.com`) as a **Viewer**. JobFlow only reads the Sheet.
3. Set `GOOGLE_SHEET_ID` (and optionally `GOOGLE_SHEET_RANGE`) in `.env.local` and on Vercel. It also needs the Firebase service account variables and `GEMINI_ALLOWED_EMAILS` from Phase 2.
4. Republish [`firestore.rules`](firestore.rules) (unscored jobs, server-only `sheetConnections`).
5. Open `/sync`, signed in, and click **Sync Sheets now**. From then on the daily cron syncs the Sheet every morning, before Gmail.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (type-checks and prerenders) |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | Build, start on port 3200 in demo mode, and run Playwright |
| `npm run test:e2e:ui` | Playwright UI mode |

## Testing

```bash
npx playwright install chromium   # first time only
npm run test:e2e
```

Each E2E test runs in a fresh browser context, starting from the seeded sample data, on a 1440px desktop and a Pixel 7 viewport, each in light and dark theme:

1. **Dashboard**: KPI cards, the status chart and the top-roles table render.
2. **Add job**: validation blocks an empty form; the new job appears in the right board column, survives a reload and is found by Req ID search.
3. **Change status**: the card moves columns, the change survives a reload, and the detail page shows the new status.
4. **Simulate email sync**: four cards move to the right columns, the Daily Digest lists the new action with its deadline, *Mark done* clears it, and a second run reports everything as already synced.
5. **Activity log & Pending review**: the updated job's timeline shows the email and the status change; the unmatched email survives a reload and becomes a new job in one click.
6. **Paste an email**: the preview shows the parsed fields, the matched job and the status change before anything is saved; applying it updates the job.
7. **Follow-ups and reply rates**: interviews are pinned, marking a follow-up clears the reminder, a draft can be copied, and rates switch between role type and channel.
8. **Action links**: the test link opens from the digest, board and job page, *Done* removes it, and *View in Gmail* is offered when there is no link.

Unit tests in `tests/unit` cover the rule-based parser (events, company, role, Req ID, deadline formats), forward-only status rules, matching order, duplicate detection, Gmail sync planning (processed message ids are skipped), HTML email text extraction, and link extraction (noise, duplicates, unsafe protocols). API tests in `tests/api` check that the cron, sync and Gmail routes refuse unauthenticated calls.

The test server is a production build with `NEXT_PUBLIC_DATA_MODE=local`, so no Firebase project is needed. Note that this overwrites `.next`, so run `npm run build` again before deploying from the same folder.

## Deploying to Vercel

1. Push the repo to GitHub and import it in Vercel (framework preset: Next.js, no extra config).
2. Add the `NEXT_PUBLIC_FIREBASE_*` variables under **Project → Settings → Environment Variables**. Without them, the deployment runs in demo mode.
3. Add the Vercel domain to Firebase **Authorized domains**.
