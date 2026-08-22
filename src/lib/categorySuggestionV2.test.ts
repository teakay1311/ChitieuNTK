import { describe, expect, it } from 'vitest';
import {
  getCategorySuggestions,
  normalizeCategorySuggestionText,
  type CategorySuggestionEvidence,
} from './categorySuggestionV2';

const categories = [
  { id: 'food', name: 'Ăn uống', icon: 'Utensils', color: '#f00', suggestionIntent: 'food_drink' as const },
  { id: 'work', name: 'Công việc', icon: 'Briefcase', color: '#00f' },
];

describe('category suggestion V2', () => {
  it('normalizes Vietnamese text deterministically', () => {
    expect(normalizeCategorySuggestionText('  ĐIỆN—lực #123  ')).toBe('dien luc');
  });

  it('uses an exact catalog match for a new transaction', async () => {
    const result = await getCategorySuggestions({ userId: 'user-1', note: 'Thanh toán Highlands Coffee', categories, aliases: [], evidence: [] });
    expect(result).toMatchObject({ confidence: 'high', candidates: [{ categoryId: 'food', source: 'catalog' }] });
  });

  it('does not invent a category for ambiguous merchants', async () => {
    const result = await getCategorySuggestions({ userId: 'user-1', note: 'Grab', categories, aliases: [], evidence: [] });
    expect(result).toEqual({ confidence: 'none', candidates: [], modelVersion: 2 });
  });

  it('lets a personal alias override the catalog', async () => {
    const result = await getCategorySuggestions({
      userId: 'user-1', note: 'Highlands Coffee tiếp khách', categories,
      aliases: [{ id: 'alias-1', categoryId: 'work', phrase: 'highlands coffee', normalizedPhrase: 'highlands coffee' }], evidence: [],
    });
    expect(result).toMatchObject({ confidence: 'high', candidates: [{ categoryId: 'work', source: 'personal_alias' }] });
  });

  it('does not add catalog score on top of learned score', async () => {
    const seed = await getCategorySuggestions({ userId: 'user-1', note: 'Highlands Coffee', categories, aliases: [], evidence: [] });
    const signalKey = (await import('./categorySuggestionV2')).deriveCategorySuggestionSignals('user-1', 'Highlands Coffee');
    const whole = (await signalKey).find(signal => signal.kind === 'whole')!;
    const evidence: CategorySuggestionEvidence[] = [{
      categoryId: 'work', signalKind: 'whole', signalKey: whole.key, observationCount: 3,
      weightedCount: 3.1, asOf: new Date().toISOString(), lastExpenseDate: '2026-08-20',
    }];
    const result = await getCategorySuggestions({ userId: 'user-1', note: 'Highlands Coffee', categories, aliases: [], evidence });
    expect(seed.candidates[0].score).toBe(65);
    expect(result.confidence).toBe('medium');
    expect(result.candidates[0]).toMatchObject({ categoryId: 'work', score: 75, source: 'learned_phrase' });
  });
});
