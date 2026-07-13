import { describe, expect, it } from 'vitest';
import { getMostFrequentCategory } from './categoryScoring';

const categories = [
  { id: 'food', name: 'Ăn uống', color: '#fff', icon: 'Utensils' },
  { id: 'travel', name: 'Di chuyển', color: '#fff', icon: 'Car' },
];

describe('most frequent category', () => {
  it('uses count, then latest use, then the existing category order', () => {
    expect(getMostFrequentCategory(categories, [])?.id).toBe('food');
    expect(getMostFrequentCategory(categories, [
      { categoryId: 'food', timestamp: 1 },
      { categoryId: 'travel', timestamp: 2 },
      { categoryId: 'travel', timestamp: 3 },
      { categoryId: 'archived', timestamp: 4 },
    ])?.id).toBe('travel');
    expect(getMostFrequentCategory(categories, [
      { categoryId: 'food', timestamp: 1 },
      { categoryId: 'travel', timestamp: 2 },
    ])?.id).toBe('travel');
    expect(getMostFrequentCategory(categories, [
      { categoryId: 'food', timestamp: 2 },
      { categoryId: 'travel', timestamp: 2 },
    ])?.id).toBe('food');
  });
});
