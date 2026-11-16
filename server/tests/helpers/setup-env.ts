import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

/**
 * Test environment bootstrap. Runs before any module under test is imported,
 * so `src/config/env.ts` sees a complete, test-shaped configuration.
 */
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(repositoryRoot, '.env'), override: false });

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-only-jwt-secret-value-at-least-32-chars';
process.env.APP_ORIGIN ??= 'http://localhost:5180';
process.env.LOG_LEVEL = 'silent';
// No test starts a browser: the pictures' own tests hand the renderer a stand-in.
process.env.WHATSAPP_PICTURES = 'off';
process.env.COOKIE_SECURE = 'false';

// Integration tests run against TEST_DATABASE_URL and truncate between cases.
// Pointing them at DATABASE_URL would wipe development data, so the value is
// copied across only when it is explicitly provided.
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else {
  // Unit tests never open a connection, but env validation still requires a
  // syntactically valid URL. Integration suites detect this placeholder and skip.
  process.env.DATABASE_URL ??= 'postgresql://unset:unset@localhost:5432/unset?schema=public';
}

// The upload root must be a scratch directory: storage tests write real files.
process.env.UPLOAD_DIR = path.join('tests', '.tmp-uploads');
