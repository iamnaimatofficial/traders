/**
 * Installs the service worker that lets the app open without a connection.
 *
 * Built apps only, never the dev server: the dev server serves modules that
 * change on every save, and a worker caching them would hand back yesterday's
 * code; it is also where `sw.js` does not exist, since the build writes it.
 *
 * Decided by `import.meta.hot` (present only under the dev server) rather than
 * `import.meta.env.PROD`: a build made where an env file says
 * NODE_ENV=development comes out with PROD false, and would silently ship
 * without offline support.
 *
 * Registered after the page has loaded so the first visit is not slowed by the
 * worker downloading the app a second time alongside it.
 */
export function registerServiceWorker(): void {
  if (import.meta.hot || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      // The app works without it; only opening offline is lost.
      console.error('Offline support could not be installed.', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
