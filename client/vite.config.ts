import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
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
export default defineConfig(({ mode }) => ({
  root: clientRoot,
  // Environment lives in a single file at the repository root, shared with the
  // API. Only VITE_-prefixed values reach the browser bundle.
  envDir: repositoryRoot,
  envPrefix: 'VITE_',
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(clientRoot, 'src') },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000', changeOrigin: false },
      '/uploads': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:4000', changeOrigin: false },
    },
  },
  preview: { port: 5173, strictPort: true },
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
        },
      },
    },
  },
}));
