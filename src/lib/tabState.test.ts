import { beforeEach, describe, expect, it } from 'vitest';
import { clearUserTabStates, readTabState, writeTabState } from './tabState';

describe('per-tab session state', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps state isolated by user and tab', () => {
    writeTabState('user-a', 'dashboard', { amount: '50k' });
    writeTabState('user-a', 'reports', { search: 'cafe' });

    expect(readTabState('user-a', 'dashboard', { amount: '' })).toEqual({ amount: '50k' });
    expect(readTabState('user-a', 'reports', { search: '' })).toEqual({ search: 'cafe' });
    expect(readTabState('user-b', 'dashboard', { amount: '' })).toEqual({ amount: '' });
  });

  it('falls back when stored JSON is malformed or not an object', () => {
    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-a:dashboard', '{broken');
    expect(readTabState('user-a', 'dashboard', { amount: '' })).toEqual({ amount: '' });

    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-a:dashboard', '[]');
    expect(readTabState('user-a', 'dashboard', { amount: '' })).toEqual({ amount: '' });
  });

  it('clears only the signed-out user tab state', () => {
    writeTabState('user-a', 'dashboard', { amount: '50k' });
    writeTabState('user-a', 'reports', { search: 'cafe' });
    writeTabState('user-b', 'dashboard', { amount: '100k' });

    clearUserTabStates('user-a');

    expect(readTabState('user-a', 'dashboard', { amount: '' })).toEqual({ amount: '' });
    expect(readTabState('user-a', 'reports', { search: '' })).toEqual({ search: '' });
    expect(readTabState('user-b', 'dashboard', { amount: '' })).toEqual({ amount: '100k' });
  });
});
