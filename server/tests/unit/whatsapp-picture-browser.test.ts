import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { PictureBrowser, PictureUnavailable } from '../../src/modules/whatsapp/pictures/picture-browser.js';
import type { DrawingBrowser } from '../../src/modules/whatsapp/pictures/picture-browser.js';

/**
 * The browser that draws the WhatsApp pictures, with stand-ins for the browser itself.
 *
 * What matters is that a picture can delay a message but never stop anything: a browser
 * that hangs, never starts or is missing is given up on within the time limit, ended
 * without being waited on, and the next picture gets a fresh one.
 */

const LIMITS = { drawMs: 60, idleMs: 60_000 };
const PICTURE = Buffer.from('a picture');

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

function fakeBrowser(
  photograph: (html: string) => Promise<Buffer> = async () => PICTURE,
): DrawingBrowser & { kill: Mock<() => void>; close: Mock<() => Promise<void>> } {
  return { photograph, kill: vi.fn<() => void>(), close: vi.fn(async () => undefined), onGone: () => undefined };
}

describe('the picture browser', () => {
  it('draws with one browser, started once', async () => {
    const browser = fakeBrowser();
    const start = vi.fn(async () => browser);
    const pictures = new PictureBrowser(start, LIMITS);

    await expect(pictures.draw('<p>1</p>')).resolves.toBe(PICTURE);
    await expect(pictures.draw('<p>2</p>')).resolves.toBe(PICTURE);

    expect(start).toHaveBeenCalledTimes(1);
    await pictures.close();
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it('closes the browser once it has had nothing to draw for a while, and starts another for the next picture', async () => {
    const first = fakeBrowser();
    const second = fakeBrowser();
    const start = vi.fn<() => Promise<DrawingBrowser>>().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const pictures = new PictureBrowser(start, { drawMs: 1_000, idleMs: 30 });

    await pictures.draw('<p>1</p>');
    expect(first.close).not.toHaveBeenCalled();
    // An open browser holds about 290 MB, so it is not kept a moment longer than the pictures need.
    await vi.waitFor(() => expect(first.close).toHaveBeenCalledTimes(1), { timeout: 1_000, interval: 10 });

    await expect(pictures.draw('<p>2</p>')).resolves.toBe(PICTURE);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('keeps one browser across pictures that come close together, as sends do', async () => {
    const browser = fakeBrowser();
    const start = vi.fn(async () => browser);
    const pictures = new PictureBrowser(start, { drawMs: 1_000, idleMs: 80 });

    for (let i = 0; i < 4; i++) {
      await pictures.draw(`<p>${i}</p>`);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }

    expect(start).toHaveBeenCalledTimes(1);
    expect(browser.close).not.toHaveBeenCalled();
  });

  it('gives up on a picture that never finishes, ends that browser, and draws the next with a fresh one', async () => {
    const stuck = fakeBrowser(() => never<Buffer>());
    const fresh = fakeBrowser();
    const pictures = new PictureBrowser(vi.fn().mockResolvedValueOnce(stuck).mockResolvedValueOnce(fresh), LIMITS);

    const first = pictures.draw('<p>stuck</p>');
    const second = pictures.draw('<p>next</p>');

    await expect(first).rejects.toThrow(new PictureUnavailable('The picture took longer than 0.06 seconds to draw.'));
    await expect(second).resolves.toBe(PICTURE);
    // Ended at once, not asked to close: a hung browser may never answer a polite close.
    expect(stuck.kill).toHaveBeenCalledTimes(1);
    expect(stuck.close).not.toHaveBeenCalled();
  });

  it('does not let a browser that never starts hold up the pictures behind it', async () => {
    const pictures = new PictureBrowser(
      vi.fn().mockReturnValueOnce(never<DrawingBrowser>()).mockResolvedValueOnce(fakeBrowser()),
      LIMITS,
    );

    await expect(pictures.draw('<p>1</p>')).rejects.toBeInstanceOf(PictureUnavailable);
    await expect(pictures.draw('<p>2</p>')).resolves.toBe(PICTURE);
  });

  it('says plainly when the browser library is not installed', async () => {
    const missing = Object.assign(new Error("Cannot find package 'puppeteer-core'"), { code: 'ERR_MODULE_NOT_FOUND' });
    const pictures = new PictureBrowser(vi.fn().mockRejectedValue(missing), LIMITS);

    await expect(pictures.draw('<p>1</p>')).rejects.toThrow(
      new PictureUnavailable('The picture tools are not installed on this computer. Run "npm run setup", then restart the app.'),
    );
  });

  it('turns any other failure into a reason the settings page can show', async () => {
    const pictures = new PictureBrowser(async () => fakeBrowser(async () => Promise.reject(new Error('Target closed'))), LIMITS);

    const failure = await pictures.draw('<p>1</p>').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PictureUnavailable);
    expect((failure as Error).message).toBe('The picture could not be drawn.');
    expect((failure as Error).cause).toEqual(new Error('Target closed'));
  });

  it('passes a reason it already has through as it is', async () => {
    const reason = new PictureUnavailable('Pictures need Microsoft Edge or Google Chrome on the computer that runs WhatsApp.');
    const pictures = new PictureBrowser(vi.fn().mockRejectedValue(reason), LIMITS);

    await expect(pictures.draw('<p>1</p>')).rejects.toBe(reason);
  });
});
