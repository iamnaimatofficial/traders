/**
 * Serverless entry point for the API.
 *
 * `server.ts` is the entry point for a machine that owns a process: it binds a
 * port, installs signal handlers and drains in-flight requests on SIGTERM. None
 * of that exists here. A serverless platform hands the function one request and
 * decides for itself when the instance lives and dies, so this file exports the
 * Express app and nothing more — an Express app is already a `(req, res)`
 * handler, which is exactly what the runtime calls.
 *
 * Two consequences worth knowing, both handled elsewhere:
 *
 *  - There is no start-up hook, so nothing can be prepared once for the life of
 *    the service. `assertProductionSafety()` runs here instead, at module load,
 *    which happens once per cold start — the earliest point that exists.
 *  - The database connection is not opened eagerly. Prisma connects on the
 *    first query, which on this platform is the right moment: an instance that
 *    is created and never used should not take a connection with it.
 */
import { createApp } from '../dist/app.js';
import { assertProductionSafety } from '../dist/config/env.js';

assertProductionSafety();

export default createApp();
