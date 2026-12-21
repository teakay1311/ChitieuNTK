import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeToCategories, subscribeToProfile, subscribeToCategorySuggestionAliases } from './backend';

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare backend subscriptions', () => {
  it('loads both subscribers, refreshes on reconnect, and stops each listener independently', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(url, 'http://localhost').pathname;
      return Response.json(path === '/api/v1/categories' ? [] : null);
    });
    vi.stubGlobal('fetch', fetchMock);
    const categories = vi.fn();
    const profile = vi.fn();
    const error = vi.fn();
    const stopCategories = subscribeToCategories('user-1', categories, error);
    const stopProfile = subscribeToProfile('user-1', profile, error);
    try {
      await vi.waitFor(() => {
        expect(categories).toHaveBeenCalledTimes(1);
        expect(profile).toHaveBeenCalledTimes(1);
      });
      window.dispatchEvent(new Event('online'));
      await vi.waitFor(() => {
        expect(categories).toHaveBeenCalledTimes(2);
        expect(profile).toHaveBeenCalledTimes(2);
      });
      stopCategories();
      window.dispatchEvent(new Event('chitieu-cloud-refresh'));
      await vi.waitFor(() => expect(profile).toHaveBeenCalledTimes(3));
      expect(categories).toHaveBeenCalledTimes(2);
      expect(error).not.toHaveBeenCalled();
      expect(fetchMock.mock.calls.map(([url]) => new URL(url, 'http://localhost').pathname))
        .toEqual(['/api/v1/categories', '/api/v1/profiles', '/api/v1/categories', '/api/v1/profiles', '/api/v1/profiles']);
    } finally {
      stopCategories();
      stopProfile();
    }
  });
});

 it.each([false, true])('ignores stale alias responses including errors (%s)', async staleError => {
  const pending: Array<(value: Response) => void> = [];
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => pending.push(resolve))));
  const onData=vi.fn(), onError=vi.fn();
  const stop=subscribeToCategorySuggestionAliases('user-1',onData,onError);
  try {
    window.dispatchEvent(new Event('chitieu-cloud-refresh'));
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending[1](Response.json([]));
    await vi.waitFor(() => expect(onData).toHaveBeenCalledTimes(1));
    pending[0](Response.json(staleError ? {message:'old'} : [], {status:staleError ? 500 : 200}));
    await new Promise(resolve => setTimeout(resolve,10));
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('chitieu-cloud-refresh'));
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    stop(); pending[2](Response.json([]));
    await new Promise(resolve => setTimeout(resolve,10));
    expect(onData).toHaveBeenCalledTimes(1);
  } finally { stop(); }
 });
