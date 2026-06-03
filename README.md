<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy Chi Tiêu NTK

This contains everything you need to run your app locally.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local`.
3. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_APP_URL` in `.env.local`.
4. Run `supabase-schema.sql` once in the Supabase SQL editor to create the app tables and RLS policies.
5. Run the app:
   `npm run dev`

## Supabase Auth Redirects

In Supabase Authentication > URL Configuration:

- Set Site URL to your production app URL.
- Add local development redirect URL: `http://localhost:3000/**`.
- Add production redirect URLs for `/auth/callback` and `/reset-password`, or use a production wildcard that covers those paths.

Email confirmation redirects to `/auth/callback?type=signup`. Password reset redirects to `/reset-password`.
