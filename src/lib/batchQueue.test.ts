import { describe, expect, it } from 'vitest';
import { parseQueuedExpenseAmount, resolveQueuedExpenseCategoryId } from './batchQueue';

const active = { id: 'active', hiddenAt: null, archivedAt: null, mergedIntoCategoryId: null };
const merged = { id: 'merged', hiddenAt: null, archivedAt: '2026-07-11T00:00:00Z', mergedIntoCategoryId: 'active' };
const hidden = { id: 'hidden', hiddenAt: '2026-07-11T00:00:00Z', archivedAt: null, mergedIntoCategoryId: null };

describe('batch queue data rules', () => {
  it('moves a merged category to its selectable destination and blocks hidden categories', () => {
    expect(resolveQueuedExpenseCategoryId([active, merged, hidden] as any, 'merged')).toBe('active');
    expect(resolveQueuedExpenseCategoryId([active, merged, hidden] as any, 'hidden')).toBeNull();
  });

  it('keeps a raw decimal-unit amount until save validation', () => {
    expect(parseQueuedExpenseAmount(0, '1.5tr')).toBe(1_500_000);
  });
});
