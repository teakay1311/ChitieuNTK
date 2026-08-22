-- Read-only preflight. Run this first in the intended hosted Supabase project.
-- Do not run an upgrade unless required_action is APPLY_V2_THEN_V3 or APPLY_V3_ONLY.

with markers as (
  select
    to_regclass('public.profiles') is not null as has_profiles,
    to_regclass('public.categories') is not null as has_categories,
    to_regclass('public.expenses') is not null as has_expenses,
    to_regclass('public.category_suggestion_aliases') is not null as has_aliases,
    to_regclass('public.category_suggestion_feedback') is not null as has_feedback,
    to_regclass('public.category_suggestion_signal_stats') is not null as has_stats,
    to_regclass('public.category_suggestion_outcomes') is not null as has_outcomes,
    to_regclass('public.app_feature_flags') is not null as has_v3_flag,
    to_regclass('public.category_suggestion_model_state') is not null as has_v3_state,
    to_regclass('public.category_suggestion_proposals') is not null as has_v3_proposals,
    exists (select 1 from pg_extension where extname = 'pgcrypto') as has_pgcrypto,
    exists (select 1 from pg_extension where extname = 'unaccent') as has_unaccent,
    to_regprocedure('extensions.digest(text,text)') is not null as has_extensions_digest,
    to_regprocedure('extensions.unaccent(text)') is not null as has_extensions_unaccent
)
select
  *,
  case
    when not (has_profiles and has_categories and has_expenses and has_pgcrypto and has_unaccent and has_extensions_digest and has_extensions_unaccent)
      then 'STOP_BASELINE_OR_EXTENSION_MISSING'
    when has_v3_flag and has_v3_state and has_v3_proposals
      then 'V3_ALREADY_INSTALLED'
    when has_v3_flag or has_v3_state or has_v3_proposals
      then 'STOP_PARTIAL_V3_STATE'
    when has_aliases and has_feedback and has_stats and has_outcomes
      then 'APPLY_V3_ONLY'
    when not (has_aliases or has_feedback or has_stats or has_outcomes)
      then 'APPLY_V2_THEN_V3'
    else 'STOP_PARTIAL_V2_STATE'
  end as required_action
from markers;
