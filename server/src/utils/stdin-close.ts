import type { Readable } from 'node:stream';

/**
 * Calls `onClosed` once, when a stream ends, closes or breaks.
 *
 * The Windows app runs the API as a child process with no window, which has no
 * Ctrl+C and no SIGTERM to receive. The app stops the API by closing the API's
 * standard input instead, and if the app itself is killed, Windows closes that
 * pipe on its behalf, so the API never outlives the program that started it.
 */
export function onStdinClose(stream: Readable, onClosed: () => void): void {
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    onClosed();
  };
  stream.once('end', fire);
  stream.once('close', fire);
  stream.once('error', fire);
  // Nothing is ever sent on the pipe. Reading it is only what lets 'end' arrive.
  stream.resume();
}
