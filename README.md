<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy Chi Tiêu NTK

This contains everything you need to run your app locally.

## macOS installer

Download the Apple Silicon DMG from [GitHub Releases](https://github.com/teakay1311/ChitieuNTK/releases), open it, and drag **Chi Tiêu NTK** to Applications. The desktop app bundles the frontend and uses Supabase over the internet. Email confirmation and password-reset links open on the web app.

To build the DMG on an Apple Silicon Mac, use Node.js 22, install dependencies with `npm ci`, and set the same three variables as below in `.env.local`. Use a Supabase anon or publishable key and the HTTPS web app URL for email redirects. Run `npm run build:mac` to create the installer in `release/`. The default build uses ad-hoc code signing.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_APP_URL` in `.env.local`.
4. For a new local database, use `supabase db reset --local` so migrations in `supabase/migrations` are the source of truth. For the existing hosted bootstrap flow, run `supabase-schema.sql` once in the Supabase SQL editor.
5. Run the app:
   `npm run dev`

## Database upgrade safety

`supabase-schema.sql` is idempotent. For an existing project, export a backup first, then run the complete file once in the Supabase SQL Editor before deploying the frontend. The migration pair in `supabase/migrations` contains the legacy baseline and the additive category-suggestions V2 upgrade for Supabase local/CI. The upgrade does not modify or delete existing expenses or categories.

## Category suggestions V2 operations

V2 is disabled by default per profile. Enable the flag only for the intended cohort; the app then initializes that user's derived feedback and statistics atomically. Disabling the flag hides suggestions without changing expenses, aliases, feedback, statistics, or outcomes.

Before enabling V2 in production, register this daily Supabase Cron command at 02:15 UTC and verify one successful run:

```sql
select cron.schedule(
  'purge-category-suggestion-outcomes-v2',
  '15 2 * * *',
  'select public.purge_expired_category_suggestion_outcomes_v2()'
);
```

The job is a release gate: outcomes are not allowed to outlive 90 days. The repair RPC `rebuild_category_suggestions_v2_for_user(uuid)` is intentionally not granted to browser roles.

The app uses these RPCs for atomic operations: account bootstrap, category merge, CSV preview/commit, category usage aggregation, and offline-draft sync/discard. A frontend deployed before the SQL upgrade cannot use those new flows safely.

## Checks

Run these before deployment:

```bash
npm run lint
npm run test:db
npm run test
npm run build
```

`npm run test:db` needs Supabase CLI plus Docker. The CI workflow starts local Supabase, resets migrations, runs the pgTAP database suite, then runs the frontend checks.

## Supabase Auth Redirects

In Supabase Authentication > URL Configuration:

- Set Site URL to your production app URL.
- Add local development redirect URL: `http://localhost:3000/**`.
- Add production redirect URLs for `/auth/callback` and `/reset-password`, or use a production wildcard that covers those paths.

Email confirmation redirects to `/auth/callback?type=signup`. Password reset redirects to `/reset-password`.

## License

Chi Tiêu NTK is licensed under the [Apache License 2.0](LICENSE). Bundled dependencies retain their own licenses.
