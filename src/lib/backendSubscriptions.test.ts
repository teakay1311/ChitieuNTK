import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeToCategories, subscribeToProfile } from './backend';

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
