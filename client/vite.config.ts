import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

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
  // The whole repository shares one `.env` at the root. Read here (not just via
  // `envDir`) because the dev-server ports are needed before the browser bundle
  // is built, and they are plain configuration rather than `VITE_` values.
  const env = loadEnv(mode, repositoryRoot, '');

  /**
   * Ports come from `.env` so a collision with another project on the machine
   * is fixed in one place. `strictPort` is deliberate: silently sliding to the
   * next free port would leave the API's CORS origin pointing at the wrong one.
   */
  const webPort = Number(env.WEB_PORT ?? 5180);
  const apiPort = Number(env.PORT ?? 4010);
  const apiTarget = env.API_PROXY_TARGET ?? `http://localhost:${apiPort}`;

  return {
    root: clientRoot,
    // Only VITE_-prefixed values reach the browser bundle.
    envDir: repositoryRoot,
    envPrefix: 'VITE_',
    plugins: [react()],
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
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            query: ['@tanstack/react-query'],
            forms: ['react-hook-form', '@hookform/resolvers', 'zod'],
            // Recharts is large and used only by the dashboard's two charts.
            // Left in the main chunk it more than doubles the entry bundle that
            // every screen has to download.
            charts: ['recharts'],
          },
        },
      },
    },
  };
});
