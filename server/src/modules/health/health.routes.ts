import { Router } from 'express';
import { checkDatabase } from '../../config/prisma.js';
import { asyncHandler } from '../../utils/http.js';

export const healthRouter: Router = Router();

/**
 * Liveness probe: the process is up and serving. No database round trip, so a
 * process manager restarting on failure cannot be tricked into a restart loop
 * by a database outage — that shows up on the readiness probe below instead.
 */
healthRouter.get('/live', (_req, res) => {
  res.status(200).json({ data: { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) } });
});

/**
 * Readiness probe.
 *
 * Public and unauthenticated so Nginx, PM2 and deployment scripts can call it.
 * It reports only whether the process and its database are reachable — never
 * version numbers, configuration or counts.
 */
healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const databaseReachable = await checkDatabase();
    res.status(databaseReachable ? 200 : 503).json({
      data: {
        status: databaseReachable ? 'ok' : 'degraded',
        database: databaseReachable ? 'connected' : 'unavailable',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  }),
);
