import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { serviceWorkerPlugin } from './sw/service-worker-plugin';
import { resolveBrand } from './src/lib/brand-config';

const clientRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(clientRoot, '..');

/**
 * Vite configuration for the Naimat Traders SPA.
 *
 * The app builds to static assets served by Nginx in production, with `/api`
 * and `/uploads` reverse-proxied to the Express process. The dev server mirrors
 * that with a proxy, so the browser always sees one origin and the session
 * cookie behaves identically in development and production.
 */
export default defineConfig(({ mode }) => {
  /*
   * The web app reads `client/.env`; the API reads its own. They were one file
   * at the repository root until the two workspaces started deploying to
   * different places — and a single file meant `JWT_SECRET` sat in the
   * directory Vercel uploads, one `VITE_` prefix away from being published.
   *
   * The root is still read, after the client's own, so a checkout from before
   * the split keeps working. `loadEnv` merges in order and the first value for
   * a key wins, so `client/.env` takes precedence.
   *
   * Read explicitly rather than only through `envDir` because the dev-server
   * ports are needed here, before any bundle exists, and they are plain
   * configuration rather than `VITE_` values.
   */
  const env = { ...loadEnv(mode, repositoryRoot, ''), ...loadEnv(mode, clientRoot, '') };

  /**
   * The shop's name for the page title. Read from `client/.env` and the real
   * environment only — the same places `import.meta.env` reads from — so the tab
   * and the screens cannot name different shops.
   */
  const brand = resolveBrand(loadEnv(mode, clientRoot, 'VITE_'));
  const escapeHtml = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

  /**
   * Ports come from `.env` so a collision with another project on the machine
   * is fixed in one place. `strictPort` is deliberate: silently sliding to the
   * next free port would leave the API's CORS origin pointing at the wrong one.
   */
  const webPort = Number(env.WEB_PORT ?? 5180);
  const apiTarget = env.API_PROXY_TARGET ?? 'http://localhost:4010';

  return {
    root: clientRoot,
    // Only VITE_-prefixed values reach the browser bundle.
    envDir: clientRoot,
    envPrefix: 'VITE_',
    plugins: [
      react(),
      // Puts the shop's name into index.html (title, description, no-script
      // notice), so the page says the same thing the screens do.
      {
        name: 'brand-text',
        transformIndexHtml: (html: string) =>
          html.replaceAll('%APP_NAME%', escapeHtml(brand.name)).replaceAll('%APP_TAGLINE%', escapeHtml(brand.tagline)),
      },
      // Writes sw.js, which lets the installed app open with no connection.
      serviceWorkerPlugin({
        template: path.resolve(clientRoot, 'sw/service-worker.js'),
        publicDir: path.resolve(clientRoot, 'public'),
      }),
    ],
    resolve: {
      alias: { '@': path.resolve(clientRoot, 'src') },
    },
    server: {
      port: webPort,
      strictPort: true,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        '/uploads': { target: apiTarget, changeOrigin: false },
      },
    },
    preview: { port: webPort, strictPort: true },
    build: {
      outDir: 'dist',
      sourcemap: mode !== 'production',
      // A deliberate budget: the MVP should not grow a multi-megabyte bundle unnoticed.
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          /**
           * Vite 8 bundles with Rolldown, which accepts only the function form
           * of `manualChunks` — the object form silently split nothing.
           *
           * Matching on the module id rather than the package name also catches
           * a library's transitive dependencies: Recharts pulls the whole d3
           * family, and leaving those in the entry chunk was most of what the
           * split was meant to avoid.
           */
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;

            // Ids arrive with the platform separator, so the package name is
            // read from a normalised path rather than from a regex that would
            // have to match both separators.
            const afterNodeModules = id.split('node_modules').pop() ?? '';
            const pkg = afterNodeModules.replaceAll('\\', '/').replace(/^\/+/, '');

            const inGroup = (names: string[]) =>
              names.some((name) => pkg === name || pkg.startsWith(`${name}/`) || pkg.startsWith(name));

            if (inGroup(['react/', 'react-dom/', 'react-router/', 'react-router-dom/', 'scheduler/'])) {
              return 'react';
            }
            if (inGroup(['@tanstack/'])) return 'query';
            if (inGroup(['react-hook-form/', '@hookform/', 'zod/'])) return 'forms';
            // Recharts and the d3 packages it pulls in are used only by the
            // dashboard's two charts; left in the entry chunk they more than
            // double what every other screen has to download.
            if (inGroup(['recharts', 'd3-', 'victory-', 'internmap', 'robust-predicates', 'delaunator'])) {
              return 'charts';
            }
            // The calendar and the date library behind it are reached from two
            // screens (reports and the invoice list). Left in the entry chunk
            // they added ~100 kB to what every screen downloads, including the
            // sale screen, which has no date picker at all.
            if (inGroup(['react-day-picker', 'date-fns', '@date-fns/'])) return 'datepicker';

            return undefined;
          },
        },
      },
    },
  };
});
