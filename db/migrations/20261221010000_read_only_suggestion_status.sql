-- Scoped reliability fixes; preserve existing RPC signatures and grants.

create or replace function public.get_category_suggestion_status_v3()
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, extensions as $$
declare v_user_id uuid := auth.uid(); v_enabled boolean; v_state public.category_suggestion_model_state; v_stats_revision jsonb;
begin
  if v_user_id is null then raise exception 'AUTH_REQUIRED'; end if;
  select enabled into v_enabled from public.app_feature_flags where key = 'category_suggestions_v3';
  select * into v_state from public.category_suggestion_model_state where user_id = v_user_id;
  if v_enabled and v_state.status = 'ready' then
    select jsonb_build_array(max(updated_at), count(*)) into v_stats_revision
    from public.category_suggestion_signal_stats where user_id = v_user_id;
  end if;
  return jsonb_build_object('enabled', coalesce(v_enabled, false), 'status', coalesce(v_state.status, 'uninitialized'),
    'modelVersion', 3, 'statsRevision', jsonb_build_array(v_state.updated_at, v_stats_revision)::text);
end;
$$;
