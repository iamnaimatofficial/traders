import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { onStdinClose } from '../../src/utils/stdin-close.js';

/** Lets the stream's queued events ('end', then 'close') run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('stopping when standard input closes', () => {
  it('calls back once when the other end closes the pipe', async () => {
    const stdin = new PassThrough();
    const stop = vi.fn();
    onStdinClose(stdin, stop);

    stdin.end();
    await settle();
    await settle();

    // 'end' and the 'close' after it are one event to the caller.
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('calls back once when the pipe breaks instead of closing', async () => {
    const stdin = new PassThrough();
    const stop = vi.fn();
    onStdinClose(stdin, stop);

    stdin.destroy(new Error('EPIPE'));
    await settle();
    await settle();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('ignores anything written to it', async () => {
    const stdin = new PassThrough();
    const stop = vi.fn();
    onStdinClose(stdin, stop);

    stdin.write('restart please\n');
    await settle();

    expect(stop).not.toHaveBeenCalled();
  });
});
