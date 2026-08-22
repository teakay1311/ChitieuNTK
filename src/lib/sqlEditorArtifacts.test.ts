import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const migrationPath = resolve(root, 'supabase/migrations/20260820000000_initial_schema_suggestion_v3.sql');
const defaultCategoryMigrationPath = resolve(root, 'supabase/migrations/20260822000000_default_expense_category_preference.sql');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

function sourceBlock(startMarker: string, endMarker?: string) {
  const migration = readFileSync(migrationPath, 'utf8');
  const start = migration.indexOf(startMarker);
  const end = endMarker ? migration.indexOf(endMarker, start) : migration.length;

  if (start < 0 || end < 0) {
    throw new Error(`Could not find SQL source block: ${startMarker}`);
  }

  return migration.slice(start, end).trim();
}

describe('hosted Supabase SQL Editor artifacts', () => {
  it('keeps the V2 and V3 upgrade packages synchronized with the clean-install migration', () => {
    const v2 = read('supabase/sql-editor/01_category_suggestions_v2_existing_schema.sql');
    const v3 = read('supabase/sql-editor/02_reliability_reports_suggestion_v3_existing_schema.sql');

    expect(v2).toContain(sourceBlock('-- ===== Category Suggestions V2 =====', '-- ===== Reliability, report scale, and Category Suggestions V3 ====='));
    expect(v3).toContain(sourceBlock('-- ===== Reliability, report scale, and Category Suggestions V3 ====='));
    expect(v2).toMatch(/^-- SQL Editor package:[\s\S]*?begin;/);
    expect(v2.trimEnd()).toMatch(/commit;$/);
    expect(v3).toMatch(/^-- SQL Editor package:[\s\S]*?begin;/);
    expect(v3.trimEnd()).toMatch(/commit;$/);
  });

  it('makes an existing-schema install fail closed and schedules one named retention job', () => {
    const preflight = read('supabase/sql-editor/00_preflight_existing_schema.sql');
    const cron = read('supabase/sql-editor/03_schedule_retention_cron.sql');
    const postflight = read('supabase/sql-editor/04_postflight_existing_schema.sql');

    expect(preflight).toContain('STOP_PARTIAL_V2_STATE');
    expect(preflight).toContain('STOP_PARTIAL_V3_STATE');
    expect(preflight).toContain('APPLY_V2_THEN_V3');
    expect(preflight).toContain('APPLY_V3_ONLY');
    expect(preflight).toContain("to_regprocedure('extensions.digest(text,text)')");
    expect(cron).toContain("'category-suggestions-v3-retention'");
    expect(cron).toContain("'15 2 * * *'");
    expect(cron).toContain('public.purge_expired_category_suggestion_state_v3()');
    expect(postflight).toContain('POSTFLIGHT_FEATURE_FLAG_NOT_DISABLED');
    expect(postflight).toContain('POSTFLIGHT_DERIVED_TABLE_DIRECT_PRIVILEGE');
    expect(postflight).toContain('CRON_NOT_AVAILABLE');
  });

  it('keeps the default-category SQL Editor package additive and verifiable', () => {
    const migration = readFileSync(defaultCategoryMigrationPath, 'utf8');
    const install = read('supabase/sql-editor/07_default_expense_category_preference_existing_schema.sql');
    const postflight = read('supabase/sql-editor/08_default_expense_category_preference_postflight.sql');

    expect(install).toMatch(/^-- SQL Editor package:[\s\S]*?begin;/);
    expect(install.trimEnd()).toMatch(/commit;$/);
    expect(install).toContain('DEFAULT_CATEGORY_BASELINE_MISSING');
    expect(install).toContain('default_expense_category_id uuid');
    expect(install).toContain('on delete set null');
    expect(install).toContain('DEFAULT_CATEGORY_NOT_SELECTABLE');
    expect(migration).toContain('clear_default_expense_category_when_category_unselectable');
    expect(postflight).toContain('DEFAULT_CATEGORY_INVALID_PROFILE_VALUE');
  });
});
