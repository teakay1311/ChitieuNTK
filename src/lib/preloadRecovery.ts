const PRELOAD_RELOAD_KEY = 'chi-tieu-ntk-preload-reload-v1';

export function installPreloadRecovery(
  bundleId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = window.sessionStorage,
  reload: () => void = () => window.location.reload()
) {
  const handlePreloadError = (event: Event) => {
    try {
      if (storage.getItem(PRELOAD_RELOAD_KEY) === bundleId) return;
      storage.setItem(PRELOAD_RELOAD_KEY, bundleId);
    } catch {
      return;
    }

    event.preventDefault();
    reload();
  };

  window.addEventListener('vite:preloadError', handlePreloadError);
  return () => window.removeEventListener('vite:preloadError', handlePreloadError);
}
