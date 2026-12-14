import { logger } from '../../config/logger.js';
import { purgeOldBookings } from './booking.service.js';

/** Deletes old bookings once an hour, on a server that stays running. */

const EVERY_MS = 60 * 60_000;

let timer: NodeJS.Timeout | undefined;
let running: Promise<void> = Promise.resolve();

function sweep(): void {
  running = purgeOldBookings()
    .then((removed) => {
      if (removed > 0) logger.info({ removed }, 'Old order bookings deleted');
    })
    .catch((error: unknown) => logger.error({ err: error }, 'Could not delete old order bookings'));
}

export function startBookingSweeper(): void {
  if (timer) return;
  sweep();
  timer = setInterval(sweep, EVERY_MS);
  timer.unref();
}

export const bookingSweeper = {
  async stop(): Promise<void> {
    clearInterval(timer);
    timer = undefined;
    await running;
  },
};
