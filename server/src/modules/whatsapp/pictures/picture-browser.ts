import { access } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../../config/env.js';

/**
 * Photographs a picture's page with the Chrome or Edge already installed on this machine.
 *
 * Nothing is downloaded: Edge comes with Windows, and the browser is only borrowed, in
 * the background, with its own throwaway profile. It is started for the first picture,
 * draws one picture at a time, and is closed a minute after the last one. Open, it holds
 * about 290 MB (measured: its processes barely touch the CPU while idle, and the app's
 * own requests are no slower while it draws), so it is never kept longer than sending
 * needs: a run of reminders, 4 to 10 seconds apart, keeps the one browser throughout.
 *
 * A picture can delay a message, never stop anything. Every draw has a time limit; a
 * browser that hangs, fails or never starts is ended without being waited on, and the
 * next picture gets a fresh one. Every failure comes out as a PictureUnavailable whose
 * message the settings page can show as it is.
 *
 * The library that drives the browser is loaded on first use, so a server that never
 * draws a picture never loads it.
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

/** How long one picture may take, and how long the browser stays open with nothing to draw. */
const LIMITS = { drawMs: 20_000, idleMs: 60_000 };
/** How long the browser may take to start, and to answer any one command. */
const START_TIMEOUT_MS = 15_000;
const COMMAND_TIMEOUT_MS = 15_000;

const NOT_INSTALLED = 'The picture tools are not installed on this computer. Run "npm run setup", then restart the app.';

/** A started browser, as drawing uses it. */
export interface DrawingBrowser {
  /** The page as JPEG bytes. */
  photograph(html: string): Promise<Buffer>;
  /** Ends it at once, without waiting on it. */
  kill(): void;
  /** Ends it politely, once nothing is being drawn. */
  close(): Promise<void>;
  /** Called once if the browser goes away by itself. */
  onGone(listener: () => void): void;
}

/** Starts a browser to draw with. */
export type BrowserStarter = () => Promise<DrawingBrowser>;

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

/** True for a package that is not installed: the app was updated without installing its dependencies. */
export const isMissingPackage = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'].includes(String((error as { code?: unknown }).code));

/** Any failure as one the settings page can show: missing tools said plainly, anything else said simply. */
export function asUnavailable(error: unknown): PictureUnavailable {
  if (error instanceof PictureUnavailable) return error;
  if (isMissingPackage(error)) return new PictureUnavailable(NOT_INSTALLED, { cause: error });
  return new PictureUnavailable('The picture could not be drawn.', { cause: error });
}

/** Rejects when `work` takes longer than `ms`. `work` is left to finish or fail on its own. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PictureUnavailable(`The picture took longer than ${ms / 1000} seconds to draw.`)), ms);
  });
  // Once the race is lost, how `work` ends is nobody's business, and must not surface as unhandled.
  work.catch(() => undefined);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The installed Edge or Chrome, driven by puppeteer. */
export async function startInstalledBrowser(): Promise<DrawingBrowser> {
  const executablePath = await findBrowser();
  const { default: puppeteer } = await import('puppeteer-core');
  let browser: Awaited<ReturnType<typeof puppeteer.launch>>;
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      pipe: true,
      timeout: START_TIMEOUT_MS,
      protocolTimeout: COMMAND_TIMEOUT_MS,
      // The server's own shutdown runs on these signals; left to the library, it would
      // exit the process mid-shutdown. The browser is still ended when the process exits.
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
  } catch (error) {
    throw new PictureUnavailable('Edge or Chrome was found but could not be started to draw the pictures.', { cause: error });
  }

  return {
    async photograph(html) {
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
    },
    kill: () => {
      browser.process()?.kill();
    },
    close: () => browser.close(),
    onGone: (listener) => {
      browser.once('disconnected', listener);
    },
  };
}

export class PictureBrowser {
  private browser: Promise<DrawingBrowser> | null = null;
  /** Counts browsers started and let go, so a let-go one's last words are not taken for the current one's. */
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly start: BrowserStarter,
    private readonly limits: { drawMs: number; idleMs: number } = LIMITS,
  ) {}

  /** The page as JPEG bytes. One picture at a time: a second waits for the first. */
  draw(html: string): Promise<Buffer> {
    const turn = this.queue.then(() => this.drawNow(html));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** Closes the browser if one is open. The next picture starts another. */
  async close(): Promise<void> {
    const open = this.letGo();
    if (open) await open.then((browser) => browser.close()).catch(() => undefined);
  }

  private async drawNow(html: string): Promise<Buffer> {
    clearTimeout(this.idle);
    try {
      return await withTimeout(
        this.open().then((browser) => browser.photograph(html)),
        this.limits.drawMs,
      );
    } catch (error) {
      // A browser that failed, hung or never started is not trusted with the next picture.
      // It is ended without waiting on it, so nothing queued behind it is held up; one that
      // is still starting is ended as soon as it has.
      void this.letGo()?.then(
        (browser) => browser.kill(),
        () => undefined,
      );
      throw asUnavailable(error);
    } finally {
      if (this.browser) {
        this.idle = setTimeout(() => void this.close(), this.limits.idleMs);
        this.idle.unref();
      }
    }
  }

  /** Stops using the current browser and hands it back, for the caller to end. */
  private letGo(): Promise<DrawingBrowser> | null {
    clearTimeout(this.idle);
    const current = this.browser;
    this.browser = null;
    this.generation += 1;
    return current;
  }

  private open(): Promise<DrawingBrowser> {
    if (!this.browser) {
      this.generation += 1;
      const generation = this.generation;
      // Gone, whether it never started or crashed later: forgotten, so the next picture
      // starts a fresh one. Unless it was let go on purpose and a newer one is already up.
      const forget = (): void => {
        if (this.generation === generation) this.browser = null;
      };
      const starting = this.start().then((browser) => {
        browser.onGone(forget);
        return browser;
      });
      starting.catch(forget);
      this.browser = starting;
    }
    return this.browser;
  }
}

/** The process's one picture browser. */
export const pictureBrowser = new PictureBrowser(startInstalledBrowser);
