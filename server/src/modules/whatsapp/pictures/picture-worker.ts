import { parentPort } from 'node:worker_threads';
import { paintPicture } from './picture-canvas.js';
import type { PictureSpec } from './picture.js';

/**
 * The picture worker: a thread of its own that draws the pictures it is sent, so drawing
 * never holds up the server's requests. picture-painter.ts starts it, sends it one picture
 * at a time, and ends it when it is not needed.
 */

export interface PaintJob {
  id: number;
  picture: PictureSpec;
}

/** The JPEG bytes, or why the picture could not be drawn. */
export type PaintReply = { id: number; jpeg: Uint8Array } | { id: number; error: string; code?: string };

parentPort?.on('message', (job: PaintJob) => {
  paintPicture(job.picture).then(
    ({ jpeg }) => parentPort?.postMessage({ id: job.id, jpeg } satisfies PaintReply),
    (error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      parentPort?.postMessage({
        id: job.id,
        error: error instanceof Error ? error.message : String(error),
        ...(typeof code === 'string' ? { code } : {}),
      } satisfies PaintReply);
    },
  );
});
