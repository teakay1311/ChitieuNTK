import { describe, expect, it } from 'vitest';
import { getSearchMatchReason, normalizeSearchText } from './globalSearch';

describe('global search matching', () => {
  it('matches Vietnamese text without accents and normalized amounts', () => {
    expect(normalizeSearchText('Ăn uống Đêm')).toBe('an uong dem');
    expect(getSearchMatchReason('an uong', 0, { amount: 50_000, note: 'Bữa trưa' }, 'Ăn uống')).toBe('category');
    expect(getSearchMatchReason('50k', 50_000, { amount: 50_000, note: '' }, 'Khác')).toBe('amount');
  });
});
