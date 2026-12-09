# AI Health Tracker

A Next.js dashboard for wearable health data from the **Google Health API** (Fitbit, Pixel Watch, Apple Health via Health Connect), with a readiness score, sleep analysis, habit streaks, and an AI health coach that answers questions from your real metrics.

Runs fully offline in **Demo mode** with sample data. Connect a Google account for live data.

## Quick start

Requires Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # fill in values (see below)
npm run dev                  # http://localhost:3000
```

Other scripts: `npm run build`, `npm start`, `npm run lint`, `npm run typecheck`, `npm test` (Vitest: readiness, sleep scoring, goal parsing, safety replies, session encryption).

## Configuration (`.env.local`)

| Variable | Required | Purpose |
|---|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For live data | OAuth 2.0 client from Google Cloud Console |
| `GOOGLE_REDIRECT_URI` | For live data | `http://localhost:3000/api/auth/callback` locally; on Vercel it is derived automatically |
| `SESSION_SECRET` | Production | Encrypts the session cookie (`openssl rand -hex 32`) |
| `GOOGLE_HEALTH_API_VERSION` | No | Defaults to `v4` |
| `DATABASE_URL` | No | Postgres connection string. Enables history, baselines, and nightly sync. Without it only the live 7-day window is used |
| `CRON_SECRET` | With `DATABASE_URL` on Vercel | Protects `/api/cron/sync` and `/api/cron/reminders`; Vercel Cron sends it as a Bearer token |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | For reminders | Web Push keys from `npx web-push generate-vapid-keys`; `VAPID_SUBJECT` (mailto: or https:) is optional |
| `ADMIN_EMAILS` | No | Comma-separated Google account emails allowed to open `/admin` |
| `NVIDIA_API_KEY` **or** `GEMINI_API_KEY` **or** `OPENAI_API_KEY` | No | Enables the AI coach. Without a key an offline advisor answers from the same data |

Custom OpenAI-compatible endpoints: set `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`.

### Google Cloud setup (live data)

1. Create a project and enable the **Google Health API**.
2. OAuth consent screen: type **External**, add your account as a test user.
3. Create an **OAuth Client ID** (Web application) with redirect URI `http://localhost:3000/api/auth/callback` (and your production URL).
4. Copy the client ID and secret into `.env.local`.

## Database (optional)

Set `DATABASE_URL` (Neon, Supabase, or local Postgres), and the build applies migrations automatically (or run `npm run db:migrate` by hand). Without it the app behaves as before.

- **Stored:** daily summaries, workouts, goals and training plans, and the refresh token (AES-256-GCM encrypted) used for nightly sync.
- **Backfill:** the last 30 days are imported after you connect.
- **Nightly sync:** Vercel Cron calls `/api/cron/sync` (requires `CRON_SECRET`).
- **Reminders:** Vercel Cron calls `/api/cron/reminders` every hour (24 daily entries in `vercel.json`, so it also deploys on the Hobby plan, where a run can land anywhere in its hour). It sends each user's morning briefing and bedtime nudge once per local day.
- **Baselines:** personal 30-day averages computed from stored history.

Other scripts: `npm run db:generate` (new migration after schema edits), `npm run db:studio`.

## Features

- **Coach's plan for today** at the top of the dashboard: a push, steady, recovery or rest day from readiness and wellness signals; today's training-plan session adjusted to recovery (hard sessions become easy runs on low days, and the card says why); a target bedtime from your usual wake time and recent sleep debt; and a checklist that ticks itself off as the watch syncs. The AI coach reads the same plan (`get_today_plan`), so it can explain any change.
- **Effort and training load**: a 0–100 effort score per day from active zone minutes and steps, a target range for today set by the coach's day type, and this week's load against your usual (easing off, maintaining, building, overreaching; needs 14 days of stored history). On a high-readiness day the coach still holds back when you're overreaching.
- **Vitals on personal ranges**: resting heart rate, HRV, breathing rate, blood oxygen and skin temperature each shown against your own normal range, with anything outside it flagged.
- **Sleep rhythm**: bed and wake time regularity (0–100) and a 7-night sleep-debt chart.
- **Tabbed layout**: Today, Training and Health, with a thumb-reach tab bar and a full-screen coach on phones.
- **Readiness score (0–100)** from HRV, sleep, resting heart rate, and daily strain, with a written recommendation.
- **Daily briefing and AI coach** with tool calling over live metrics (Gemini, NVIDIA NIM, OpenAI, or offline).
- **Charts**: hourly steps and heart rate, 7-day trends, sleep stages with a clinical sleep quality index.
- **Goals and training programs** set in chat: "train me for a half marathon on April 12" builds a week-by-week plan (base, build, peak, taper) with paces from your goal time; "300k steps in November" or "run 50 miles this month" tracks a total. Progress, a daily nudge and badges update from the wearable; plans can be changed, re-levelled or stopped by asking.
- **Habit streaks**, device list with battery and sync status, shareable snapshot card, installable PWA, light/dark theme.
- **Settings and privacy**: step and sleep goals, wake time, units and chat-history saving (kept on your account when signed in, in the browser otherwise), a view of exactly what the app owner can see about you, and self-serve export (JSON/CSV) and delete.
- **Reminders**: an optional morning briefing at your wake time and a bedtime nudge before the lights-out time that meets your sleep goal, as notifications on the devices you choose (on iPhone, after adding the app to the Home Screen).
- **Log it yourself**: weight, a workout the watch missed, water and mood, from the Today tab or by telling the coach. Entries are labelled as logged by you and never added to device totals, streaks or plan progress.
- **Offline**: installed as an app, the last loaded dashboard opens without a connection.
- **API Explorer** (admins in `ADMIN_EMAILS` only) for sending requests to Google Health endpoints and inspecting raw JSON.

## How it works

```text
drizzle/           SQL migrations (drizzle-kit)
src/
├── app/           page.tsx (server-rendered) + api/ routes: auth, health/{metrics,devices,raw}, chat, goals
├── components/    UI; ui/ holds shared primitives (Panel, StatTile, ViewToggle, …)
├── hooks/         useDashboardData (client data loading), useChartTheme
└── lib/
    ├── auth.ts, session.ts     OAuth, token refresh, AES-256-GCM encrypted HTTP-only cookie
    ├── health/                 Google Health client, metrics assembly, sleep scoring, device discovery
    ├── db/                     optional Postgres persistence (Drizzle schema + lazy client)
    ├── goals/                  training-plan generator, progress, badges, nudges, chat tools, storage
    ├── llm/                    provider-agnostic tool-calling loop + offline advisor
    ├── readiness.ts            readiness algorithm (pure)
    └── cache.ts, mockData.ts, utils.ts, constants.ts, types.ts
```

- The server owns auth and data shaping; API responses are `private, no-store`. The client never sends provider keys or endpoints.
- Metrics are joined by calendar day, so a missing day in one Google rollup cannot shift another.
- **No invented numbers.** Missing readings show as "—" and reach the AI coach as `null`.
- **Call budget.** A dashboard load is one browser request; the server fans out to Google in parallel (six daily rollups, two hourly rollups, sleep, HRV, SpO2) and caches the result for 60 s per user and day. Body measurements are kept for an hour, device discovery for two minutes, raw HRV samples are fetched only when no daily summary exists, and identical concurrent requests share one upstream call. The AI coach sends the same date and timezone as the dashboard, so its tools reuse that cache.
- **Data freshness.** Before the day's first sync, activity totals read zero and the dashboard shows a "No sync yet today" notice. Readings such as resting heart rate and sleep may show the most recent recorded day, labeled with that date.

## Deploy to Vercel

Import the repo at [vercel.com/new](https://vercel.com/new), add the environment variables above (leave `GOOGLE_REDIRECT_URI` blank), deploy, then add `https://<your-app>.vercel.app/api/auth/callback` to the OAuth client's authorized redirect URIs.

## Security

- Tokens live only in an encrypted, HTTP-only session cookie; nothing is written to disk or shared memory.
- The OAuth callback verifies a random `state` cookie (CSRF). The API Explorer proxy only forwards relative paths to the Google Health host.

## Disclaimer

For general wellness tracking only; not a medical device. Google, Google Health, and Fitbit are trademarks of Google LLC; Apple Health is a trademark of Apple Inc. This project is independent and not endorsed by either.
