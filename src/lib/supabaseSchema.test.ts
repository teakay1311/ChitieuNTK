import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(resolve(process.cwd(), 'supabase-schema.sql'), 'utf8');

const functionBody = (name: string) => {
  const start = schema.indexOf(`create or replace function public.${name}`);
  const end = schema.indexOf('\n$$;', start);
  return schema.slice(start, end);
};

describe('Supabase import schema', () => {
  it('resolves duplicate active category names to one stable category', () => {
    for (const name of ['preview_expense_import', 'commit_expense_import']) {
      const body = functionBody(name);
      expect(body).toContain('join lateral (');
      expect(body).toContain('order by category.created_at, category.id');
      expect(body).toContain('limit 1');
    }
  });

  it('keeps global search user-scoped and excludes deleted expenses', () => {
    const body = functionBody('search_expenses');
    expect(body).toContain('"timestamp" bigint');
    expect(body).toContain('expense.user_id = auth.uid()');
    expect(body).toContain('expense.deleted_at is null');
    expect(body).toContain('least(greatest(coalesce(p_limit, 20), 1), 50)');
    expect(schema).toContain('grant execute on function public.search_expenses(text, numeric, integer, integer) to authenticated');
  });

  it('rejects category merge targets owned by another account', () => {
    const body = functionBody('enforce_category_merge_owner');
    expect(body).toContain('target.id = new.merged_into_category_id');
    expect(body).toContain('target.user_id = new.user_id');
    expect(schema).toContain('before insert or update of merged_into_category_id, user_id');
  });
});
