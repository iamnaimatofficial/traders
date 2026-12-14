import type { Server } from 'node:http';
import { createApp } from './app.js';
import { assertProductionSafety, env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './config/prisma.js';
import { recoveryCacheRefresher, startRecoveryCacheRefresher } from './modules/recovery/status-cache.js';
import { bookingSweeper, startBookingSweeper } from './modules/bookings/booking.sweeper.js';
import { ensureStorageReady } from './modules/storage/storage.service.js';
import { whatsapp } from './modules/whatsapp/connection.js';
import { invoiceSweeper, startInvoiceSweeper } from './modules/whatsapp/auto-invoices.js';
import { startThankYouSweeper, thankYouSweeper } from './modules/whatsapp/auto-thanks.js';
import { ladderSweeper, startLadderSweeper } from './modules/whatsapp/ladder.js';
import { outboxWorker, startOutboxWorker } from './modules/whatsapp/worker.js';
import { exitProcess } from './utils/exit-process.js';
import { onStdinClose } from './utils/stdin-close.js';

/**
 * Process entry point.
 *
 * Fails fast: unsafe production configuration, an unreachable database or an
 * unwritable upload directory stop the process before it accepts traffic, so
 * PM2 reports a failed start instead of the app serving broken requests.
 */

let server: Server | undefined;
let shuttingDown = false;

async function start(): Promise<void> {
  assertProductionSafety();
  await connectDatabase();
  await ensureStorageReady();

  const app = createApp();
  const onListening = () => {
    logger.info(
      { port: env.PORT, host: env.HOST ?? 'all', env: env.NODE_ENV, origin: env.APP_ORIGIN, webApp: env.WEB_APP_ROOT ?? null },
      'Naimat Traders API started',
    );
  };
  server = env.HOST ? app.listen(env.PORT, env.HOST, onListening) : app.listen(env.PORT, onListening);

  // After the API is listening, and not awaited: the till must be up whether or not *
  // WhatsApp is. A no-op unless WHATSAPP_ENABLED=true, and it never throws — a
  // problem with the connection shows up in its status, not as a failed start.
  void whatsapp.start();
  // The sender. Idle until the connection is up; a no-op when WhatsApp is off.
  startOutboxWorker();
  // Queues each new invoice for sending, if automatic sending has been switched on.
  startInvoiceSweeper();
  // Queues a thank-you for each payment a customer makes, if thank-yous have been switched on.
  startThankYouSweeper();
  // Queues the recovery reminder ladder for overdue customers, if reminders are switched on.
  startLadderSweeper();
  // Keeps the cached recovery statuses fresh for the Credits list. Always on, WhatsApp
  // or not: the status is shown in the app. Never throws; a failed rebuild is logged.
  startRecoveryCacheRefresher();
  // Removes booked orders that have been dealt with for long enough.
  startBookingSweeper();

  // Socket hygiene behind Nginx. The keep-alive timeout is longer than the
  // proxy's own (60s) so Nginx never reuses a connection Node has just closed,
  // which would surface as sporadic 502s. Headers and whole requests are
  // bounded so a client that opens a connection and stalls cannot hold a
  // worker slot indefinitely.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
}

/** Drains in-flight requests, then releases the database pool. */
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    exitProcess(1);
  }, 10_000);
  forceExit.unref();

  try {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    // Closes the socket but does not log out, so the phone stays linked and the next
    // start reconnects by itself. Before the database goes: it releases the lease there.
    // The worker first, so a send under way finishes writing its result before the
    // connection and the database go.
    await bookingSweeper.stop();
    await recoveryCacheRefresher.stop();
    await ladderSweeper.stop();
    await thankYouSweeper.stop();
    await invoiceSweeper.stop();
    await outboxWorker.stop();
    await whatsapp.stop();
    await disconnectDatabase();
  } catch (error) {
    logger.error({ err: error }, 'Error during shutdown');
    exitProcess(1);
    return;
  }

  clearTimeout(forceExit);
  // Not process.exit directly: see exit-process.ts for the exit that would not end.
  exitProcess(exitCode);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
// The Windows app's stop signal: it closes our stdin. See STOP_WHEN_STDIN_CLOSES.
if (env.STOP_WHEN_STDIN_CLOSES) onStdinClose(process.stdin, () => void shutdown('stdin closed'));

// An unhandled rejection means an await was missed somewhere; the process state
// is no longer trustworthy, so it is logged and the process is replaced by PM2.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});

start().catch((error: unknown) => {
  logger.fatal({ err: error }, 'Failed to start the API');
  process.exit(1);
});
