-- Repair for installations that applied the V2/V3 packages before the
-- derived-table grant hardening was added. Safe to run exactly once or repeat.
begin;

revoke all on table public.category_suggestion_feedback from public, anon, authenticated;
revoke all on table public.category_suggestion_signal_stats from public, anon, authenticated;
revoke all on table public.category_suggestion_outcomes from public, anon, authenticated;
revoke all on table public.category_suggestion_model_state from public, anon, authenticated;
revoke all on table public.category_suggestion_proposals from public, anon, authenticated;

commit;
