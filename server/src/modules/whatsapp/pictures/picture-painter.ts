import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { PictureSpec } from './picture.js';
import type { PaintJob, PaintReply } from './picture-worker.js';

/**
 * Draws the WhatsApp pictures on a worker thread, away from the server's own.
 *
 * Drawing a picture keeps a processor busy for about a tenth of a second, and the first
 * one a little longer while the fonts load. On the server's thread every request arriving
 * meanwhile would wait; on a thread of its own nothing does. The worker is started for the
 * first picture, draws one picture at a time, and is ended a minute after the last one,
 * which gives back the memory its fonts and canvas hold. A run of reminders, 4 to 10
 * seconds apart, keeps the one worker throughout.
 *
 * A picture can delay a message, never stop anything. Every draw has a time limit; a
 * worker that hangs is ended without being waited on, one that crashes is forgotten, and
 * the next picture gets a fresh one. Every failure comes out as a PictureUnavailable whose
 * message the settings page can show as it is.
 */

/** Why a picture cannot be drawn, in words the shop can act on. */
export class PictureUnavailable extends Error {
  override readonly name = 'PictureUnavailable';
}

/** What the pictures are sent as. */
export const PICTURE_MIMETYPE = 'image/jpeg';

/** How long one picture may take, and how long the worker stays with nothing to draw. */
const LIMITS = { drawMs: 20_000, idleMs: 60_000 };

const NOT_INSTALLED = 'The picture tools are not installed on this computer. Run "npm run setup", then restart the app.';

/** A started worker, as drawing uses it. */
export interface PaintingWorker {
  /** The picture as JPEG bytes. */
  paint(picture: PictureSpec): Promise<Buffer>;
  /** Ends it at once. */
  end(): void;
  /** Called once if the worker goes away by itself: it crashed, or could not start. */
  onGone(listener: () => void): void;
}

/** Starts a worker to draw with. */
export type WorkerStarter = () => PaintingWorker;

/** True for a package that is not installed: the app was updated without installing its dependencies. */
const isMissingPackage = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'].includes(String((error as { code?: unknown }).code));

/** Any failure as one the settings page can show: missing tools said plainly, anything else said simply. */
function asUnavailable(error: unknown): PictureUnavailable {
  if (error instanceof PictureUnavailable) return error;
  if (isMissingPackage(error)) return new PictureUnavailable(NOT_INSTALLED, { cause: error });
  return new PictureUnavailable('The picture could not be drawn.', { cause: error });
}

/** A picture that ran out of time. */
class TooSlow extends PictureUnavailable {}

/** Rejects when `work` takes longer than `ms`. `work` is left to finish or fail on its own. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TooSlow(`The picture took longer than ${ms / 1000} seconds to draw.`)), ms);
  });
  // Once the race is lost, how `work` ends is nobody's business, and must not surface as unhandled.
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * The real worker: picture-worker, from the same folder as this file. Running from the
 * TypeScript sources, as tests do, it needs tsx to load them, unless this process already
 * runs under tsx, which a worker inherits.
 */
export function startPaintingWorker(): PaintingWorker {
  const here = fileURLToPath(import.meta.url);
  const typescript = path.extname(here) === '.ts';
  const file = path.join(path.dirname(here), `picture-worker${typescript ? '.ts' : '.js'}`);
  const needsTsx = typescript && !process.execArgv.some((argument) => argument.includes('tsx'));
  const worker = new Worker(file, needsTsx ? { execArgv: ['--import', 'tsx'] } : {});
  // An idle worker never keeps the server from shutting down.
  worker.unref();

  const waiting = new Map<number, { resolve: (jpeg: Buffer) => void; reject: (error: unknown) => void }>();
  const gone: (() => void)[] = [];
  let ended = false;
  let next = 0;

  const fail = (error: unknown): void => {
    for (const job of waiting.values()) job.reject(error);
    waiting.clear();
  };
  const leave = (error: unknown): void => {
    fail(error);
    if (ended) return;
    ended = true;
    for (const listener of gone) listener();
  };

  worker.on('message', (reply: PaintReply) => {
    const job = waiting.get(reply.id);
    if (!job) return;
    waiting.delete(reply.id);
    if ('jpeg' in reply) job.resolve(Buffer.from(reply.jpeg.buffer, reply.jpeg.byteOffset, reply.jpeg.byteLength));
    else job.reject(Object.assign(new Error(reply.error), reply.code ? { code: reply.code } : {}));
  });
  worker.on('error', leave);
  worker.on('exit', (code) => leave(new Error(`The picture worker stopped (exit code ${code}).`)));

  return {
    paint: (picture) =>
      new Promise<Buffer>((resolve, reject) => {
        next += 1;
        waiting.set(next, { resolve, reject });
        worker.postMessage({ id: next, picture } satisfies PaintJob);
      }),
    end: () => {
      ended = true;
      fail(new Error('The picture worker was ended.'));
      void worker.terminate();
    },
    onGone: (listener) => {
      gone.push(listener);
    },
  };
}

export class PicturePainter {
  private worker: PaintingWorker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly start: WorkerStarter,
    private readonly limits: { drawMs: number; idleMs: number } = LIMITS,
  ) {}

  /** The picture as JPEG bytes. One picture at a time: a second waits for the first. */
  draw(picture: PictureSpec): Promise<Buffer> {
    const turn = this.queue.then(() => this.drawNow(picture));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** Ends the worker if there is one. The next picture starts another. */
  close(): void {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = null;
    worker?.end();
  }

  private async drawNow(picture: PictureSpec): Promise<Buffer> {
    clearTimeout(this.idle);
    try {
      return await withTimeout(this.open().paint(picture), this.limits.drawMs);
    } catch (error) {
      // A worker that hung is not trusted with the next picture. One that crashed has gone
      // already; one that only reports a failed picture is kept for the next.
      if (error instanceof TooSlow) this.close();
      throw asUnavailable(error);
    } finally {
      if (this.worker) {
        this.idle = setTimeout(() => this.close(), this.limits.idleMs);
        this.idle.unref();
      }
    }
  }

  private open(): PaintingWorker {
    if (!this.worker) {
      const worker = this.start();
      worker.onGone(() => {
        if (this.worker === worker) this.worker = null;
      });
      this.worker = worker;
    }
    return this.worker;
  }
}

/** The process's one picture painter. */
export const picturePainter = new PicturePainter(startPaintingWorker);
