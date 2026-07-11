import { describe, expect, it } from 'vitest';
import { parseSmartAmount } from './amountParser';
import { parseAmount } from './utils';

describe('amount parsing compatibility', () => {
  it.each([
    ['50k', 50_000],
    ['1.5tr', 1_500_000],
    ['1tr500', 1_500_000],
    ['1.500.000', 1_500_000],
    ['1,500,000', 1_500_000],
    ['50k + 25k', 75_000],
  ])('parses %s as %i', (input, expected) => {
    expect(parseSmartAmount(input)).toBe(expected);
    expect(parseAmount(input)).toBe(expected);
  });

  it('rejects invalid and non-positive values', () => {
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('không hợp lệ')).toBe(0);
    expect(parseAmount('10k - 10k')).toBe(0);
  });

  it('preserves a decimal-unit amount while it is typed character by character', () => {
    let value = '';
    for (const character of '1.5tr') value += character;
    expect(parseSmartAmount(value)).toBe(1_500_000);
  });
});
