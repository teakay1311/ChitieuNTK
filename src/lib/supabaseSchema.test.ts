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
});
