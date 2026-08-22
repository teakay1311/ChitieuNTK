-- Read-only postflight for 07_default_expense_category_preference_existing_schema.sql.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'default_expense_category_id'
      and is_nullable = 'YES'
  ) then
    raise exception 'DEFAULT_CATEGORY_COLUMN_MISSING';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_default_expense_category_id_fkey'
      and conrelid = 'public.profiles'::regclass
      and confdeltype = 'n'
  ) then
    raise exception 'DEFAULT_CATEGORY_FK_MISSING_OR_NOT_SET_NULL';
  end if;

  if to_regprocedure('public.update_default_expense_category(uuid)') is null
    or to_regprocedure('public.clear_default_expense_category_when_category_unselectable()') is null then
    raise exception 'DEFAULT_CATEGORY_FUNCTION_MISSING';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.categories'::regclass
      and tgname = 'clear_default_expense_category_when_category_unselectable'
      and not tgisinternal
  ) then
    raise exception 'DEFAULT_CATEGORY_TRIGGER_MISSING';
  end if;

  if not has_function_privilege('authenticated', 'public.update_default_expense_category(uuid)', 'EXECUTE')
    or has_table_privilege('authenticated', 'public.profiles', 'UPDATE') then
    raise exception 'DEFAULT_CATEGORY_PRIVILEGE_MISMATCH';
  end if;

  if exists (
    select 1
    from public.profiles profile
    left join public.categories category on category.id = profile.default_expense_category_id
    where profile.default_expense_category_id is not null
      and (
        category.id is null
        or category.user_id <> profile.id
        or category.hidden_at is not null
        or category.archived_at is not null
        or category.merged_into_category_id is not null
      )
  ) then
    raise exception 'DEFAULT_CATEGORY_INVALID_PROFILE_VALUE';
  end if;
end;
$$;

select count(*) as configured_profile_count
from public.profiles
where default_expense_category_id is not null;
