import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildSpendingAnomalies,
  detectSpendingAnomaly,
  getSpendingAlertPreferences,
  setSpendingAlertPreferences,
} from './spendingAnomaly';

const history = [10, 10, 10, 10, 1_000].map((amount, index) => ({
  id: `history-${index}`,
  amount,
  categoryId: 'food',
  date: '2026-07-01',
}));

describe('spending anomaly detection', () => {
  beforeEach(() => localStorage.clear());

  it('uses the median, requires five references, and excludes the current expense', () => {
    const warning = detectSpendingAnomaly({ id: 'current', amount: 20, categoryId: 'food', date: '2026-07-13' }, history);
    expect(warning).toMatchObject({ baseline: 10, severity: 'warning', multiple: 2 });
    expect(detectSpendingAnomaly({ amount: 30, categoryId: 'food', date: '2026-07-13' }, history)).toMatchObject({ severity: 'danger' });
    expect(detectSpendingAnomaly({ amount: 100, categoryId: 'travel', date: '2026-07-13' }, history)).toBeNull();
    expect(detectSpendingAnomaly({ id: 'history-4', amount: 2_000, categoryId: 'food', date: '2026-07-13' }, history)).toBeNull();
  });

  it('preserves the per-record median after grouping and sorting history once', () => {
    const records = [5, 10, 10, 15, 50, 100, 150, 2_000].map((amount, index) => ({
      id: `history-${index}`, amount, categoryId: index === 7 ? 'travel' : 'food', date: '2026-07-01',
    }));
    const expected = records.map(record => detectSpendingAnomaly(record, records))
      .filter(Boolean).sort((a, b) => b!.amount - a!.amount);
    expect(buildSpendingAnomalies(records, records)).toEqual(expected);
  });

  it('keeps alert preferences isolated by account and safely handles invalid JSON', () => {
    setSpendingAlertPreferences('user-1', { seen: ['one'], dismissed: ['two'] });
    expect(getSpendingAlertPreferences('user-1')).toEqual({ seen: ['one'], dismissed: ['two'] });
    expect(getSpendingAlertPreferences('user-2')).toEqual({ seen: [], dismissed: [] });
    localStorage.setItem('chi-tieu-ntk-spending-alerts-v1:user-2', '{bad');
    expect(getSpendingAlertPreferences('user-2')).toEqual({ seen: [], dismissed: [] });
  });
});
