import { describe, expect, it } from 'vitest';
import { getReadableAccentText, getReadableForeground } from './ThemeContext';

const luminance = (hex: string) => {
  const channels = [1, 3, 5].map(index => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
};

describe('accent foreground contrast', () => {
  it('chooses a WCAG-readable foreground for every accent preset that previously failed', () => {
    ['#ef4444', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#f43f5e'].forEach(accent => {
      const foreground = getReadableForeground(accent);
      const lighter = Math.max(luminance(accent), luminance(foreground));
      const darker = Math.min(luminance(accent), luminance(foreground));
      expect((lighter + 0.05) / (darker + 0.05)).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('falls back safely for an invalid stored accent', () => {
    expect(getReadableForeground('not-a-color')).toBe(getReadableForeground('#DF6247'));
  });

  it('keeps accent text readable on application canvases and selected surfaces', () => {
    const lightText = getReadableAccentText('#DF6247', 'light');
    const darkText = getReadableAccentText('#DF6247', 'dark');
    const contrast = (first: string, second: string) => {
      const lighter = Math.max(luminance(first), luminance(second));
      const darker = Math.min(luminance(first), luminance(second));
      return (lighter + 0.05) / (darker + 0.05);
    };

    ['#ffffff', '#F7F6F3', '#F1EFEB'].forEach(background => {
      expect(contrast(lightText, background)).toBeGreaterThanOrEqual(4.5);
    });
    ['#151412', '#1C1B19', '#292723'].forEach(background => {
      expect(contrast(darkText, background)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
