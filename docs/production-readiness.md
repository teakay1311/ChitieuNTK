# Historical production readiness — Reliability, Reports and Suggestion V3

This record documents the retired deployment. Use [the Cloudflare and Neon runbook](cloudflare-neon-runbook.md) for current operations. SQL Editor paths below identify historical artifacts from the recorded release.

Production is blocked until every unchecked field below has an attached, redacted evidence link. This document must not contain tokens, cookies, user IDs, notes, transactions, or raw production exports.

## 1. Inventory and authority

| Check | Evidence to attach | Owner | Status |
| --- | --- | --- | --- |
| Supabase project ref, REST/WSS URL, Auth Site URL and Redirect URLs | Redacted dashboard capture | Release operator | ☐ |
| Vercel production/preview domains, deployment protection, Analytics and image/font domains | Redacted project settings capture | Release operator | ☐ |
| Migration, backup, Cron, feature-flag and rollback authority | Named on-call roles; no credentials | Engineering lead | ☐ |
| Release operator, smoke-test approver and 14-day on-call | Names and coverage window | Engineering lead | ☐ |

## 2. Anonymous baseline and SLO gate

Run the approved aggregate-only query in the production console. Record only p50/p95/p99/max for active expenses per user, report range days, categories per user, response payload bytes and latency. Never export notes, emails, user IDs, expense IDs or transaction rows.

Create synthetic fixtures from those four tiers. CI exercises p99; the release rehearsal exercises max. Attach `EXPLAIN (ANALYZE, BUFFERS)` for p95/p99 filters. The release stops if an active-expense full scan appears, summary/comparison p95 exceeds 750 ms or p99 exceeds 1,500 ms, or report-page p95 exceeds 500 ms / 150 KB.

## 3. Rehearsal, deploy and smoke test

1. Run `supabase/sql-editor/00_preflight_existing_schema.sql` in the target project and attach only the resulting action/status. If it returns a `STOP_*` value, stop the release.
2. Take a recoverable backup and apply only the matching SQL Editor package; leave `category_suggestions_v3=false`. Attach redacted postflight output.
3. Confirm `purge_expired_category_suggestion_state_v3()` is scheduled at 02:15 UTC and record the Cron job ID here.
4. Deploy preview; verify Auth callback/reset, Report RPCs, Realtime, lazy chunks, images and browser console have no CSP violations.
5. Deploy production, smoke Auth/RPC/Realtime/CSP/report, then flip only `app_feature_flags.category_suggestions_v3` once. Roll back only by setting that flag to `false`; do not delete expenses, model state, stats, aliases or outcomes.

## 3.1 SQL Editor evidence

| Check | Value to record | Status |
| --- | --- | --- |
| Preflight action | `APPLY_V2_THEN_V3`, `APPLY_V3_ONLY`, or `V3_ALREADY_INSTALLED` | ☐ |
| Backup/restore point timestamp | UTC timestamp and operator name; no credential | ☐ |
| V3 postflight | Feature flag is false; all listed tables/RPCs/RLS checks pass | ☐ |
| Cron retention | `category-suggestions-v3-retention`, 02:15 UTC, job ID | ☐ |
| Flag activation | UTC timestamp, commit SHA and named release operator | ☐ |

## 3.2 Executed database evidence — 2026-08-22

| Check | Recorded value | Status |
| --- | --- | --- |
| Target | Supabase project `slhujdmvbvmnzezxjbyk` (Chi Tiêu NTK) | ✓ |
| Preflight | `APPLY_V2_THEN_V3`; baseline tables and required extensions present | ✓ |
| V2 then V3 package | Applied atomically through the Supabase Management API; V3 global flag remains `false` | ✓ |
| Derived-table hardening | Direct grants revoked from `public`, `anon` and `authenticated`; postflight passed | ✓ |
| Cron retention | `category-suggestions-v3-retention`, job ID `1`, `15 2 * * *` UTC, active; purge smoke result `0/0` | ✓ |
| Backup/restore proof | Not recorded before this execution; do not activate V3 until a recoverable backup/restore point is verified | ☐ |

The remaining release gates are a recorded backup/restore proof and a Preview/production smoke test. The V3 feature flag must remain disabled until both are complete.

## 4. Fourteen-day acceptance

Track aggregate outcomes only: high acceptance at least 90% after 50 outcomes; medium selection at least 60% after 50; auto category changes, RLS incidents, rebuild/stat mismatch and expired retained outcomes all equal zero. Disable the global flag immediately for any RLS incident, auto-change, stat mismatch, retention failure, or high rejection above 15% for seven consecutive days.
