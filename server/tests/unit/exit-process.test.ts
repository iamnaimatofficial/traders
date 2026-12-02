import { describe, expect, it, vi } from 'vitest';
import { exitProcess } from '../../src/utils/exit-process.js';

describe('ending the process', () => {
  it('exits with the code it is given', () => {
    const exit = vi.fn();
    const kill = vi.fn();

    exitProcess(3, exit, kill);

    expect(exit).toHaveBeenCalledWith(3);
  });

  it('still ends the process when an exit listener throws', () => {
    // What the logger's last flush does when the Windows app was killed and
    // nobody reads the log pipe any more: it throws inside process.exit, which
    // abandons the exit and leaves the process up with nothing to do.
    const exit = vi.fn(() => {
      throw new Error('_flushSync took too long (10s)');
    });
    const kill = vi.fn();

    exitProcess(0, exit, kill);

    expect(kill).toHaveBeenCalledTimes(1);
  });
});
