import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheCategorySuggestionEvidence, readFreshCategorySuggestionEvidence } from './categorySuggestionCache';
import { getCategoryMemoryScores, recordCategoryMemory } from './categoryMemory';
const evidence = (categoryId: string) => ({ categoryId, signalKey: 'signal', signalKind: 'token' as const,
  observationCount: 1, weightedCount: 1, asOf: '2026-12-21T00:00:00Z', lastExpenseDate: '2026-12-21' });
beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });
describe('personal suggestion storage', () => {
  it('keeps competing categories once per key and isolates accounts', () => {
    cacheCategorySuggestionEvidence('a', [evidence('food'), evidence('travel'), evidence('food')]);
    expect(readFreshCategorySuggestionEvidence('a', ['signal', 'signal']).map(x => x.categoryId)).toEqual(['food', 'travel']);
    expect(readFreshCategorySuggestionEvidence('b', ['signal'])).toEqual([]);
    cacheCategorySuggestionEvidence('a', [evidence('travel')]);
    expect(readFreshCategorySuggestionEvidence('a', ['signal']).map(x => x.categoryId)).toEqual(['travel']);
  });
  it('reads old singleton storage, ignores corrupt entries and expires evidence', () => {
    cacheCategorySuggestionEvidence('a', [evidence('food')]);
    const key = localStorage.key(0)!;
    const cache = JSON.parse(localStorage.getItem(key)!);
    cache.evidence.signal = cache.evidence.signal[0];
    cache.evidence.bad = [null, { categoryId: 42 }];
    localStorage.setItem(key, JSON.stringify(cache));
    expect(readFreshCategorySuggestionEvidence('a', ['signal', 'bad'])).toHaveLength(1);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 300001);
    expect(readFreshCategorySuggestionEvidence('a', ['signal'])).toEqual([]);
    vi.useRealTimers();
  });
  it('starts a new category count at one rather than inheriting the previous choice', () => {
    for (let i=0; i<5; i++) recordCategoryMemory('a', 'coffee', 'food');
    recordCategoryMemory('a', 'coffee', 'travel');
    expect(getCategoryMemoryScores('a', 'coffee').get('travel')?.score).toBe(55);
    recordCategoryMemory('a', 'coffee', 'travel');
    expect(getCategoryMemoryScores('a', 'coffee').get('travel')?.score).toBe(60);
    expect(getCategoryMemoryScores('b', 'coffee').size).toBe(0);
  });
});
