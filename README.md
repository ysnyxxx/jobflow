# JobFlow — Personal Job Application Tracker

**Live demo:** _https://your-jobflow.vercel.app_ (placeholder)

JobFlow is a full-stack web app for tracking job applications from "to apply" to offer. It has a Kanban board, match scores, a dashboard with charts, and CSV import/export. It runs immediately in **demo mode** (browser `localStorage` with realistic sample data). Once Firebase keys are added it switches to **cloud mode**: Google sign-in and per-user data in Firestore.

<!-- Screenshots: replace with your own captures -->
| Dashboard | Board | Mobile |
| --- | --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Board](docs/screenshots/board.png) | ![Mobile](docs/screenshots/mobile.png) |

See [DESIGN.md](DESIGN.md) for the design system: tokens, rationale, accessibility checks, and the before/after UI audit.

## Features

- **Dashboard (`/`)**: KPI cards (Total Tracked, Applied / Active, Assessments & Interviews, Average Match Score), an interactive status bar chart (click a bar to open that column on the board), and a *Top Priority Roles* table sorted by score.
- **Kanban board (`/board`)**: seven status columns, a status dropdown on every card (works on touch and keyboard, no drag-only UX), search by company / role / Req ID, multi-select status filter chips (kept in the URL), and sorting by *Score High–Low* or *Recently Updated*.
- **Add / edit / delete**: accessible modal form (native `<dialog>`: focus trap, Esc to close) with inline validation. The detail page (`/jobs/[id]`) edits every field, including long notes, and asks for confirmation before deleting.
- **CSV import & export**: export to `jobflow-export.csv`. Import maps common headers (`Company`, `Role`/`Position`, `Location`, `Score`, `Current Status`/`Status`, `Req ID`, `Notes`, `URL`/`Link`) and **upserts**: rows match existing records by Req ID, or by Company + Role when there is no Req ID. Matches are updated and the rest are added. A summary toast reports added / updated / unchanged / skipped. Try [`public/sample-import.csv`](public/sample-import.csv).
- **UX & accessibility**: responsive from 375px to 1440px, loading skeletons, empty states, toast notifications (`aria-live`), labelled controls, a skip link, visible focus rings, and a screen-reader table behind the chart.

## Tech stack

| Area | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, Cache Components) · React 19 · TypeScript |
| Styling | Tailwind CSS v4 with semantic design tokens · light / dark / system theme · `lucide-react` · Inter, Bricolage Grotesque, JetBrains Mono |
| Charts | Recharts |
| CSV | PapaParse |
| Data | Firebase Firestore + Firebase Auth (Google), with a `localStorage` fallback |
| Testing | Playwright E2E (desktop Chrome + Pixel 7 emulation) |
| Deploy | Vercel |

## Architecture

```
src/
├── app/                    # routes: / (dashboard), /board, /jobs/[id]
├── components/             # Navbar, StatCards, StatusChart, JobCard, JobModal, CsvToolbar, ...
│   └── Providers.tsx       # auth + data context used by every page
├── lib/
│   ├── firebase.ts         # lazy, safe init (no-op when env vars are missing)
│   ├── jobService.ts       # JobRepository interface + localStorage and Firestore implementations
│   ├── csv.ts              # CSV parse/export + upsert merge logic
│   └── mockData.ts         # 12 sample grad / SWE / QA / Unity roles
└── types/job.ts            # JobStatus, JobApplication
tests/jobflow.spec.ts       # Playwright E2E
firestore.rules             # per-user security rules
```

The UI talks only to the `JobRepository` interface (`list`, `save`, `saveMany`, `remove`). Which backend sits behind it is decided once, in `Providers.tsx`:

| Situation | Storage |
| --- | --- |
| No Firebase env vars | `localStorage` demo mode, seeded with sample data on the first visit |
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

Firebase web config values are public identifiers, not secrets; access is protected by the Firestore rules.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (type-checks and prerenders) |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | Build, start on port 3100 in demo mode, and run Playwright |
| `npm run test:e2e:ui` | Playwright UI mode |

## Testing

```bash
npx playwright install chromium   # first time only
npm run test:e2e
```

Each test runs in a fresh browser context, starting from the seeded sample data, on both a 1440px desktop and a Pixel 7 viewport:

1. **Dashboard**: KPI cards, the status chart and the top-roles table render.
2. **Add job**: validation blocks an empty form; the new job appears in the right board column, survives a reload and is found by Req ID search.
3. **Change status**: the card moves columns, the change survives a reload, and the detail page shows the new status.

The test server is a production build with `NEXT_PUBLIC_DATA_MODE=local`, so no Firebase project is needed. Note that this overwrites `.next`, so run `npm run build` again before deploying from the same folder.

## Deploying to Vercel

1. Push the repo to GitHub and import it in Vercel (framework preset: Next.js, no extra config).
2. Add the `NEXT_PUBLIC_FIREBASE_*` variables under **Project → Settings → Environment Variables**. Without them, the deployment runs in demo mode.
3. Add the Vercel domain to Firebase **Authorized domains**.
