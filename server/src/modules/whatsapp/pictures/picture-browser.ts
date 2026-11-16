import { access } from 'node:fs/promises';
import path from 'node:path';
import type { Browser } from 'puppeteer-core';
import { env } from '../../../config/env.js';

/**
 * Photographs a picture's page with the Chrome or Edge already installed on this machine.
 *
 * Nothing is downloaded: Edge comes with Windows, and the browser is only borrowed, in
 * the background, with its own throwaway profile. It is started for the first picture,
 * draws one picture at a time, and is closed after a few idle minutes, so a shop that
 * sends a handful of thank-yous a day is not paying for a browser all day.
 *
 * The library that drives it is loaded on first use, so a server that never draws a
 * picture never loads it.
 */

/** Why a picture cannot be drawn, in words the shop can act on. */
export class PictureUnavailable extends Error {
  override readonly name = 'PictureUnavailable';
}

/** The page's size in CSS pixels, and the factor it is photographed at: 1080 x 1350. */
export const PICTURE_VIEWPORT = { width: 360, height: 450, deviceScaleFactor: 3 } as const;

/** What the pictures are sent as. */
export const PICTURE_MIMETYPE = 'image/jpeg';
const JPEG_QUALITY = 90;

const DRAW_TIMEOUT_MS = 20_000;
const IDLE_CLOSE_MS = 5 * 60_000;

/** Where Chrome and Edge install themselves on each system, Chrome first. */
export function browserCandidates(platform: NodeJS.Platform = process.platform, environment = process.env): string[] {
  if (platform === 'win32') {
    const roots = [environment['PROGRAMFILES'], environment['PROGRAMFILES(X86)'], environment['LOCALAPPDATA']].filter(
      (root): root is string => Boolean(root),
    );
    return [
      ...roots.map((root) => path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...roots.map((root) => path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/microsoft-edge',
  ];
}

async function findBrowser(): Promise<string> {
  const configured = env.WHATSAPP_PICTURE_BROWSER;
  for (const candidate of configured ? [configured] : browserCandidates()) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Not installed here; try the next place.
    }
  }
  throw new PictureUnavailable(
    configured
      ? `The browser set in WHATSAPP_PICTURE_BROWSER was not found at ${configured}.`
      : 'Pictures need Microsoft Edge or Google Chrome on the computer that runs WhatsApp.',
  );
}

/** Rejects when `work` takes longer than `ms`. `work` is left to finish or fail on its own. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The picture took longer than ${ms / 1000} seconds to draw.`)), ms);
  });
  // Once the race is lost, how `work` ends is nobody's business, and must not surface as unhandled.
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

class PictureBrowser {
  private browser: Promise<Browser> | null = null;
  /** Counts browsers started and closed, so a closing one's last words are not taken for the current one's. */
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | undefined;

  /** The page as JPEG bytes. One picture at a time: a second waits for the first. */
  draw(html: string): Promise<Buffer> {
    const turn = this.queue.then(() => this.drawNow(html));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** Closes the browser if it is open. The next picture starts it again. */
  async close(): Promise<void> {
    clearTimeout(this.idle);
    const open = this.browser;
    this.browser = null;
    this.generation += 1;
    if (open) await open.then((browser) => browser.close()).catch(() => undefined);
  }

  private async drawNow(html: string): Promise<Buffer> {
    clearTimeout(this.idle);
    try {
      return await withTimeout(this.photograph(html), DRAW_TIMEOUT_MS);
    } catch (error) {
      // A browser that failed or hung mid-picture is not trusted with the next one.
      await this.close();
      throw error;
    } finally {
      if (this.browser) {
        this.idle = setTimeout(() => void this.close(), IDLE_CLOSE_MS);
        this.idle.unref();
      }
    }
  }

  private async photograph(html: string): Promise<Buffer> {
    const browser = await this.open();
    const page = await browser.newPage();
    try {
      await page.setViewport(PICTURE_VIEWPORT);
      await page.setContent(html, { waitUntil: 'load' });
      // Faces load once the text is laid out; the photograph waits for every one of them.
      await page.evaluate('document.body.getBoundingClientRect(); document.fonts.ready.then(() => true)');
      // JPEG at this quality keeps the type crisp at about 220 KB, against 550 KB as PNG:
      // it is the customer's mobile data that downloads it.
      return Buffer.from(await page.screenshot({ type: 'jpeg', quality: JPEG_QUALITY }));
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private open(): Promise<Browser> {
    if (!this.browser) {
      this.generation += 1;
      const generation = this.generation;
      // Gone, whether it never started or crashed later: forgotten, so the next picture
      // starts a fresh one. Unless it was closed on purpose and a newer one is already up.
      const forget = (): void => {
        if (this.generation === generation) this.browser = null;
      };
      const starting = this.launch(forget);
      starting.catch(forget);
      this.browser = starting;
    }
    return this.browser;
  }

  private async launch(onGone: () => void): Promise<Browser> {
    const executablePath = await findBrowser();
    const { default: puppeteer } = await import('puppeteer-core');
    const browser = await puppeteer.launch({
      executablePath,
      headless: true,
      pipe: true,
      // The server's own shutdown runs on these signals; left to the library, it would
      // exit the process mid-shutdown. The browser is still closed when the process exits.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      args: [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--hide-scrollbars',
        '--mute-audio',
        '--font-render-hinting=none',
      ],
    });
    browser.once('disconnected', onGone);
    return browser;
  }
}

/** The process's one picture browser. */
export const pictureBrowser = new PictureBrowser();
