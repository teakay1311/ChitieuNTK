import { afterEach, describe, expect, it, vi } from 'vitest';
import { installPreloadRecovery } from './preloadRecovery';

const createStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
});

describe('Vite preload recovery', () => {
  it('reloads once for the same bundle and allows a new bundle to recover', () => {
    const storage = createStorage();
    const reload = vi.fn();
    cleanups.push(installPreloadRecovery('bundle-a', storage, reload));

    const firstError = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(firstError);
    expect(firstError.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    const repeatedError = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(repeatedError);
    expect(repeatedError.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    cleanups.pop()?.();
    cleanups.push(installPreloadRecovery('bundle-b', storage, reload));
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not hide the original error when session storage is unavailable', () => {
    const reload = vi.fn();
    const storage = {
      getItem: () => { throw new Error('storage blocked'); },
      setItem: vi.fn(),
    };
    cleanups.push(installPreloadRecovery('bundle-a', storage, reload));

    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
