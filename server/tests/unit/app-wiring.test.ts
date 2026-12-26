import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';

/**
 * Application wiring.
 *
 * Exercises the real `createApp()` — the same middleware stack the production
 * process runs — over paths that reject before any database access. That makes
 * these checks meaningful on a machine with no PostgreSQL, while the
 * database-backed behaviour is covered by the integration suites.
 */
describe('application wiring', () => {
  let app: Express;

  beforeAll(() => {
    app = createApp();
  });

  describe('routing', () => {
    it('answers the liveness probe without touching the database', async () => {
      const response = await request(app).get('/api/health/live').expect(200);
      expect(response.body.data).toMatchObject({ status: 'ok' });
      expect(response.body.data).not.toHaveProperty('database');
    });

    it('mounts every Phase 1 router under the /api prefix', async () => {
      // Reaching the auth check rather than a 404 proves the router is mounted.
      for (const path of ['/api/users', '/api/business', '/api/gps/my-location']) {
        const response = await request(app).get(path);
        expect(response.status, `${path} should be mounted`).toBe(401);
      }
    });

    it('answers an unknown API route with a normalised JSON 404', async () => {
      const response = await request(app).get('/api/not-a-real-route').expect(404);
      expect(response.headers['content-type']).toMatch(/application\/json/);
      expect(response.body.error).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('does not serve the SPA or any HTML from the API process', async () => {
      const response = await request(app).get('/');
      expect(response.headers['content-type'] ?? '').not.toMatch(/text\/html/);
    });
  });

  // The Windows app runs the whole system as this one process, so there the API
  // serves the built screens too (WEB_APP_DIR).
  describe('with the built web app (the Windows app)', () => {
    let webAppDir: string;
    let withWebApp: Express;

    beforeAll(() => {
      webAppDir = mkdtempSync(join(tmpdir(), 'naimat-wiring-'));
      writeFileSync(join(webAppDir, 'index.html'), '<!doctype html><title>Naimat Traders</title><div id="root"></div>');
      withWebApp = createApp({ webAppDir });
    });

    afterAll(() => {
      rmSync(webAppDir, { recursive: true, force: true });
    });

    it('answers a client route with the page', async () => {
      const response = await request(withWebApp).get('/sales/new').expect(200);
      expect(response.headers['content-type']).toMatch(/text\/html/);
      expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    });

    it('keeps the API in front of the page', async () => {
      const live = await request(withWebApp).get('/api/health/live').expect(200);
      expect(live.body.data).toMatchObject({ status: 'ok' });

      const unknown = await request(withWebApp).get('/api/not-a-real-route').expect(404);
      expect(unknown.headers['content-type']).toMatch(/application\/json/);
      expect(unknown.body.error).toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('authentication boundary', () => {
    it('rejects protected routes without a session cookie', async () => {
      const routes: [string, string][] = [
        ['get', '/api/users'],
        ['post', '/api/users'],
        ['get', '/api/business'],
        ['put', '/api/business'],
        ['post', '/api/business/logo'],
        ['get', '/api/auth/me'],
        ['post', '/api/auth/change-password'],
      ];

      for (const [method, path] of routes) {
        const response = await (request(app) as never as Record<string, (p: string) => request.Test>)[method]!(path);
        expect(response.status, `${method.toUpperCase()} ${path} must require a session`).toBe(401);
        expect(response.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('rejects a malformed session cookie before touching the database', async () => {
      const response = await request(app).get('/api/auth/me').set('Cookie', ['naimat_session=abc.def.ghi']).expect(401);
      expect(response.body.error.code).toBe('INVALID_SESSION');
    });

    it('validates the request body before authorising, without leaking internals', async () => {
      // Sign-in takes one `identifier` for either a phone number or an email,
      // so an absent identifier is the missing field — not an absent email.
      const response = await request(app).post('/api/auth/login').send({ password: '' }).expect(422);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(response.body.error.details.fieldErrors).sort()).toEqual(['identifier', 'password']);
    });

    it('rejects a malformed JSON body with a 400 rather than a stack trace', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email":')
        .expect(400);

      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error).not.toHaveProperty('stack');
    });
  });

  describe('security headers', () => {
    it('sets helmet headers and hides the framework', async () => {
      const response = await request(app).get('/api/not-a-real-route');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    });

    it('allows credentialed requests only from the configured app origin', async () => {
      const allowed = await request(app).get('/api/auth/me').set('Origin', env.APP_ORIGIN);
      expect(allowed.headers['access-control-allow-origin']).toBe(env.APP_ORIGIN);
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');

      const foreign = await request(app).get('/api/auth/me').set('Origin', 'https://attacker.example');
      expect(foreign.headers['access-control-allow-origin']).not.toBe('https://attacker.example');
    });
  });

  describe('static uploads', () => {
    it('refuses to serve files outside the upload root', async () => {
      for (const path of ['/uploads/../.env', '/uploads/%2e%2e/.env', '/uploads/..%2f.env']) {
        const response = await request(app).get(path);
        expect(response.status, `${path} must not resolve`).toBeGreaterThanOrEqual(400);
      }
    });
  });
});
