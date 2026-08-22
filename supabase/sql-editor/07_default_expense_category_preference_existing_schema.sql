-- SQL Editor package: run only after the existing-schema V2/V3 packages have passed postflight.
-- This package is additive and leaves every existing profile preference NULL.
begin;

do $$
begin
  if to_regclass('public.profiles') is null
    or to_regclass('public.categories') is null then
    raise exception 'DEFAULT_CATEGORY_BASELINE_MISSING';
  end if;
end;
$$;

alter table public.profiles
  add column if not exists default_expense_category_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_default_expense_category_id_fkey'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_default_expense_category_id_fkey
      foreign key (default_expense_category_id)
      references public.categories(id)
      on delete set null;
  end if;
end;
$$;

create or replace function public.clear_default_expense_category_when_category_unselectable()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if new.hidden_at is not null
    or new.archived_at is not null
    or new.merged_into_category_id is not null then
    update public.profiles
    set default_expense_category_id = null,
        updated_at = now()
    where id = new.user_id
      and default_expense_category_id = new.id;
  end if;

  return new;
end;
$$;

drop trigger if exists clear_default_expense_category_when_category_unselectable on public.categories;
create trigger clear_default_expense_category_when_category_unselectable
  after update of hidden_at, archived_at, merged_into_category_id
  on public.categories
  for each row
  execute function public.clear_default_expense_category_when_category_unselectable();

create or replace function public.update_default_expense_category(p_category_id uuid)
returns public.profiles
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  if p_category_id is not null then
    perform 1
    from public.categories
    where id = p_category_id
      and user_id = v_user_id
      and hidden_at is null
      and archived_at is null
      and merged_into_category_id is null
    for share;

    if not found then
      raise exception 'DEFAULT_CATEGORY_NOT_SELECTABLE';
    end if;
  end if;

  update public.profiles
  set default_expense_category_id = p_category_id,
      updated_at = now()
  where id = v_user_id
  returning * into v_profile;

  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  return v_profile;
end;
$$;

revoke all on function public.clear_default_expense_category_when_category_unselectable()
  from public, anon, authenticated;
revoke all on function public.update_default_expense_category(uuid)
  from public, anon, authenticated;
grant execute on function public.update_default_expense_category(uuid)
  to authenticated;

commit;
