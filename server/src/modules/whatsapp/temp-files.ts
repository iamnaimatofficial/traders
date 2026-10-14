import { readdir, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { logger } from '../../config/logger.js';

/**
 * Clears any leftover from sending a document.
 *
 * While a PDF is uploaded, the WhatsApp library writes an *encrypted* copy of it
 * to the operating system's temp folder, and deletes it in a `finally` the moment
 * the upload ends — success or failure. It can only linger if the process is
 * killed in that second or two, and then it is ciphertext nobody holds the key
 * to. This is the belt to that pair of braces: on start-up, and now and then
 * after, anything of that exact shape older than a few minutes is removed.
 *
 * The name is the library's own: `document`, then a `3EB0` message ID of 18 hex
 * digits, then `-enc` or `-original`. Matched exactly, so nothing belonging to
 * another program can be mistaken for it.
 */
export const STALE_AFTER_MS = 5 * 60_000;

const LIBRARY_TEMP_NAME = /^document3EB0[0-9A-F]{18}(-enc|-original)?$/;

export async function sweepStaleMediaTempFiles(now = Date.now(), directory = tmpdir()): Promise<number> {
  let removed = 0;
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return 0;
  }

  for (const name of names) {
    if (!LIBRARY_TEMP_NAME.test(name)) continue;
    const file = path.join(directory, name);
    try {
      const { mtimeMs, isFile } = await stat(file).then((info) => ({ mtimeMs: info.mtimeMs, isFile: info.isFile() }));
      // The age check is what keeps this from deleting an upload in progress.
      if (isFile && now - mtimeMs > STALE_AFTER_MS) {
        await unlink(file);
        removed += 1;
      }
    } catch (error) {
      logger.debug({ err: error }, 'Could not remove a stale WhatsApp temp file');
    }
  }
  return removed;
}
