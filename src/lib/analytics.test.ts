import { describe, expect, it } from 'vitest';
import { getComparisonRange, isValidDateRange, rangeToDateQuery } from './analytics';

describe('calendar date ranges', () => {
  it('accepts inclusive calendar ranges without a timezone conversion', () => {
    const range = { startDate: '2026-07-01', endDate: '2026-07-31' };
    expect(isValidDateRange(range)).toBe(true);
    expect(rangeToDateQuery(range)).toEqual(range);
  });

  it('rejects reversed ranges', () => {
    const range = { startDate: '2026-07-12', endDate: '2026-07-11' };
    expect(isValidDateRange(range)).toBe(false);
    expect(rangeToDateQuery(range)).toBeNull();
    expect(getComparisonRange(range, 'previous_period')).toBeNull();
  });

  it('calculates a prior period across month boundaries', () => {
    expect(getComparisonRange({ startDate: '2026-03-01', endDate: '2026-03-07' }, 'previous_period')).toEqual({
      startDate: '2026-02-22',
      endDate: '2026-02-28',
    });
  });
});
