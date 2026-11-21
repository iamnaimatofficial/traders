import { loadImage } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { PicturePainter, PictureUnavailable, startPaintingWorker } from '../../src/modules/whatsapp/pictures/picture-painter.js';
import type { PaintingWorker } from '../../src/modules/whatsapp/pictures/picture-painter.js';
import type { PictureSpec } from '../../src/modules/whatsapp/pictures/picture.js';

/**
 * The worker thread that draws the WhatsApp pictures, with stand-ins for the worker itself,
 * and once for real.
 *
 * What matters is that a picture can delay a message but never stop anything, and never
 * slows the server: a worker that hangs, crashes or cannot start is given up on within the
 * time limit, and the next picture gets a fresh one.
 */

const LIMITS = { drawMs: 60, idleMs: 60_000 };
const PICTURE = Buffer.from('a picture');

const SPEC: PictureSpec = {
  kind: 'thanks',
  language: 'en',
  business: { name: 'Naimat Traders', currency: 'PKR', timezone: 'Asia/Karachi', logo: null },
  customer: 'Ali Traders',
  paidOn: '2026-11-16',
  paidAt: '15:45',
  method: 'Cash',
  cash: true,
  amount: '25000',
  balance: '55576',
  before: '80576',
  receivedBy: 'Imran Yousaf',
};

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

type FakeWorker = PaintingWorker & { end: Mock<() => void>; crash: () => void };

function fakeWorker(paint: (picture: PictureSpec) => Promise<Buffer> = async () => PICTURE): FakeWorker {
  const gone: (() => void)[] = [];
  return {
    paint,
    end: vi.fn<() => void>(),
    onGone: (listener) => {
      gone.push(listener);
    },
    crash: () => gone.forEach((listener) => listener()),
  };
}

describe('the picture painter', () => {
  it('draws with one worker, started once, and ends it when closed', async () => {
    const worker = fakeWorker();
    const start = vi.fn(() => worker);
    const painter = new PicturePainter(start, LIMITS);

    await expect(painter.draw(SPEC)).resolves.toBe(PICTURE);
    await expect(painter.draw(SPEC)).resolves.toBe(PICTURE);

    expect(start).toHaveBeenCalledTimes(1);
    painter.close();
    expect(worker.end).toHaveBeenCalledTimes(1);
  });

  it('draws one picture at a time', async () => {
    let drawing = 0;
    let most = 0;
    const painter = new PicturePainter(
      () =>
        fakeWorker(async () => {
          drawing += 1;
          most = Math.max(most, drawing);
          await new Promise((resolve) => setTimeout(resolve, 5));
          drawing -= 1;
          return PICTURE;
        }),
      { drawMs: 1_000, idleMs: 60_000 },
    );

    await Promise.all([painter.draw(SPEC), painter.draw(SPEC), painter.draw(SPEC)]);

    expect(most).toBe(1);
    painter.close();
  });

  it('ends the worker once it has had nothing to draw for a while, and starts another for the next picture', async () => {
    const first = fakeWorker();
    const second = fakeWorker();
    const start = vi.fn<() => PaintingWorker>().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const painter = new PicturePainter(start, { drawMs: 1_000, idleMs: 30 });

    await painter.draw(SPEC);
    expect(first.end).not.toHaveBeenCalled();
    // Its fonts and canvas hold memory, so the worker is not kept a moment longer than the pictures need.
    await vi.waitFor(() => expect(first.end).toHaveBeenCalledTimes(1), { timeout: 1_000, interval: 10 });

    await expect(painter.draw(SPEC)).resolves.toBe(PICTURE);
    expect(start).toHaveBeenCalledTimes(2);
    painter.close();
  });

  it('keeps one worker across pictures that come close together, as sends do', async () => {
    const worker = fakeWorker();
    const start = vi.fn(() => worker);
    const painter = new PicturePainter(start, { drawMs: 1_000, idleMs: 80 });

    for (let i = 0; i < 4; i++) {
      await painter.draw(SPEC);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }

    expect(start).toHaveBeenCalledTimes(1);
    expect(worker.end).not.toHaveBeenCalled();
    painter.close();
  });

  it('gives up on a picture that never finishes, ends that worker, and draws the next with a fresh one', async () => {
    const stuck = fakeWorker(() => never<Buffer>());
    const fresh = fakeWorker();
    const painter = new PicturePainter(vi.fn<() => PaintingWorker>().mockReturnValueOnce(stuck).mockReturnValueOnce(fresh), LIMITS);

    const first = painter.draw(SPEC);
    const second = painter.draw(SPEC);

    await expect(first).rejects.toThrow(new PictureUnavailable('The picture took longer than 0.06 seconds to draw.'));
    await expect(second).resolves.toBe(PICTURE);
    expect(stuck.end).toHaveBeenCalledTimes(1);
    painter.close();
  });

  it('starts a fresh worker after one crashes', async () => {
    let crashing: FakeWorker | null = null;
    crashing = fakeWorker(async () => {
      crashing?.crash();
      throw new Error('The picture worker stopped.');
    });
    const fresh = fakeWorker();
    const start = vi.fn<() => PaintingWorker>().mockReturnValueOnce(crashing).mockReturnValueOnce(fresh);
    const painter = new PicturePainter(start, LIMITS);

    await expect(painter.draw(SPEC)).rejects.toBeInstanceOf(PictureUnavailable);
    await expect(painter.draw(SPEC)).resolves.toBe(PICTURE);
    expect(start).toHaveBeenCalledTimes(2);
    painter.close();
  });

  it('keeps a worker that only reports that one picture could not be drawn', async () => {
    const paint = vi.fn<(picture: PictureSpec) => Promise<Buffer>>().mockRejectedValueOnce(new Error('bad logo')).mockResolvedValueOnce(PICTURE);
    const worker = fakeWorker(paint);
    const start = vi.fn(() => worker);
    const painter = new PicturePainter(start, LIMITS);

    await expect(painter.draw(SPEC)).rejects.toBeInstanceOf(PictureUnavailable);
    await expect(painter.draw(SPEC)).resolves.toBe(PICTURE);
    expect(start).toHaveBeenCalledTimes(1);
    expect(worker.end).not.toHaveBeenCalled();
    painter.close();
  });

  it('says plainly when the drawing library is not installed', async () => {
    const missing = Object.assign(new Error("Cannot find package '@napi-rs/canvas'"), { code: 'ERR_MODULE_NOT_FOUND' });
    const painter = new PicturePainter(() => fakeWorker(async () => Promise.reject(missing)), LIMITS);

    await expect(painter.draw(SPEC)).rejects.toThrow(
      new PictureUnavailable('The picture tools are not installed on this computer. Run "npm run setup", then restart the app.'),
    );
    painter.close();
  });

  it('turns a worker that cannot even be started into a reason the settings page can show', async () => {
    const painter = new PicturePainter(() => {
      throw new Error('Too many threads');
    }, LIMITS);

    const failure = await painter.draw(SPEC).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PictureUnavailable);
    expect((failure as Error).message).toBe('The picture could not be drawn.');
    expect((failure as Error).cause).toEqual(new Error('Too many threads'));
  });

  it('draws a real picture on a worker thread', async () => {
    const painter = new PicturePainter(startPaintingWorker, { drawMs: 30_000, idleMs: 60_000 });
    try {
      const jpeg = await painter.draw(SPEC);

      expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      const image = await loadImage(jpeg);
      expect([image.width, image.height]).toEqual([1080, 1350]);
    } finally {
      painter.close();
    }
  }, 30_000);
});
