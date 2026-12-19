import { randomUUID } from 'node:crypto';
import type * as BaileysModule from '@whiskeysockets/baileys';
import type { ConnectionState } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { APP_NAME } from '../../config/brand.js';
import { env } from '../../config/env.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { conflict } from '../../utils/app-error.js';
import { createAuthCipher } from './auth-crypto.js';
import { clearAuthState, loadAuthState } from './auth-store.js';
import type { LoadedAuth } from './auth-store.js';
import { RENEW_EVERY_MS, databaseLease } from './lease.js';
import type { Lease } from './lease.js';
import { sweepStaleMediaTempFiles } from './temp-files.js';

/**
 * The shop's one WhatsApp connection.
 *
 * What this owns is a *live* link — a socket that has to stay up, be rebuilt when
 * it drops, and be refused when WhatsApp says it should be. That is why it exists
 * only in a long-running process (`server.ts`, never the serverless entry), why
 * the library is loaded on demand rather than imported, and why nothing here is
 * allowed to throw out of its background work: a WhatsApp problem must never take
 * the till down with it.
 *
 * What it does not do: receive. No message handler is registered, no chat, contact
 * or media is stored, and history sync is switched off. The login still receives
 * in the library's own memory — the protocol needs that to keep its session keys
 * fresh — but nothing here reads or keeps it.
 */

type Baileys = typeof BaileysModule;
type Socket = ReturnType<Baileys['makeWASocket']>;
type ConnectionUpdate = Partial<ConnectionState>;

export type WhatsAppState =
  /** The environment switch is off. Nothing is loaded and nothing will connect. */
  | 'DISABLED'
  /** Another running copy holds the connection; this one waits and may take over. */
  | 'STANDBY'
  /** No account linked. Press Link to get a QR code. */
  | 'NOT_LINKED'
  | 'WAITING_FOR_SCAN'
  | 'CONNECTING'
  | 'CONNECTED'
  /** Linked, but the connection dropped; a retry is scheduled. */
  | 'RECONNECTING'
  /** Unlinked from the phone. Needs a new QR code. */
  | 'LOGGED_OUT'
  /** Another device or copy took the session over. Not retried — retrying fights it. */
  | 'REPLACED'
  /** WhatsApp refused the connection outright. */
  | 'REJECTED'
  /** Something local is wrong — for instance, the stored login cannot be decrypted. */
  | 'ERROR';

export interface WhatsAppStatus {
  enabled: boolean;
  state: WhatsAppState;
  /** A PNG data URL of the QR code to scan. Only present while waiting for a scan. */
  qr: string | null;
  /** The linked number with the middle hidden, e.g. `+92 ••••••4567`. */
  phone: string | null;
  connectedAt: string | null;
  /** Plain-language explanation of the current state, when there is one worth giving. */
  message: string | null;
  retryInSeconds: number | null;
  /** Tries in a row that have failed, while it is reconnecting; null otherwise. */
  attempts: number | null;
}

export interface ConnectionDeps {
  enabled: boolean;
  loadLibrary: () => Promise<Baileys>;
  loadAuth: (library: Baileys) => Promise<LoadedAuth>;
  clearAuth: () => Promise<void>;
  lease: Lease;
  logger: Logger;
  renderQr: (raw: string) => Promise<string>;
  /** Overridable so tests need not wait out real back-off. */
  now?: () => number;
}

/** WhatsApp's own status codes, mirrored so this file does not need the library to read them. */
const REASON = {
  timedOut: 408,
  loggedOut: 401,
  /** "Connection Failure": WhatsApp turned away the version of WhatsApp Web presented. */
  versionRefused: 405,
  connectionReplaced: 440,
  forbidden: 403,
  restartRequired: 515,
  multideviceMismatch: 411,
} as const;

const BACKOFF_START_MS = 2_000;
const BACKOFF_CAP_MS = 60_000;
/**
 * WhatsApp telling the app, this many times in a row, that the account no longer works with
 * this kind of login (411) means it does: retrying the same keys can only fail the same way.
 * One such close alone may pass, so it is retried.
 *
 * A 500 is deliberately not counted. The library documents it as an error on WhatsApp's side
 * that leaves the session intact, and an outage can return it for as long as it lasts. The
 * login is stored nowhere but here, and getting one back needs the phone, so it is never
 * thrown away on that evidence: a run of 500s is retried with back-off like any other drop,
 * and after a few tries the message names the code and offers "unlink and link again".
 */
const BROKEN_LOGIN_LIMIT = 3;
/** After this many failed tries the message stops promising and says what to check. */
const SLOW_HINT_AFTER = 5;
const STANDBY_RETRY_MS = 30_000;
const VERSION_CACHE_MS = 6 * 60 * 60_000;
const VERSION_TIMEOUT_MS = 5_000;
const TEMP_SWEEP_EVERY_MS = 30 * 60_000;

/** What the library calls this device in the phone's "Linked devices" list. */
const DEVICE_NAME: [string, string, string] = [APP_NAME, 'Chrome', '1.0.0'];

function statusCodeOf(error: unknown): number | undefined {
  return (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
}

/**
 * The phone logged this device out. WhatsApp says so with a stream error whose reason is a
 * conflict of type "device_removed", which the library reports as a takeover (440) unless
 * WhatsApp also attaches a 401 — so the reason is read, not only the code.
 */
function removedFromPhone(error: unknown): boolean {
  const reason = (error as { data?: { tag?: string; attrs?: { type?: string } } } | undefined)?.data;
  return reason?.tag === 'conflict' && reason.attrs?.type === 'device_removed';
}

/** How long a logout may take before the unlink goes ahead without it. */
const LOGOUT_TIMEOUT_MS = 5_000;

/** What a 405 means, said where it is shown: the network is fine, the version was not. */
const VERSION_REFUSED = 'WhatsApp did not accept the version of WhatsApp Web this app presented (WhatsApp code 405).';

function endSocket(socket: Socket | null): void {
  try {
    socket?.end(undefined);
  } catch {
    // Already closed.
  }
}

function maskPhone(jid: string | undefined): string | null {
  const digits = jid?.split(':')[0]?.split('@')[0]?.replace(/\D/g, '');
  if (!digits || digits.length < 6) return null;
  return `+${digits.slice(0, 2)} ${'•'.repeat(Math.max(digits.length - 6, 4))}${digits.slice(-4)}`;
}

export class WhatsAppConnection {
  private readonly holder = randomUUID();

  private state: WhatsAppState;
  private message: string | null = null;
  private qr: string | null = null;
  private phone: string | null = null;
  private connectedAt: number | null = null;
  private retryAt: number | null = null;

  private library: Baileys | null = null;
  private auth: LoadedAuth | null = null;
  private socket: Socket | null = null;
  private versionCache: { version: [number, number, number]; at: number } | null = null;

  /** Bumped whenever a socket is replaced, so a dying one cannot act on the new state. */
  private generation = 0;
  private attempts = 0;
  /** Closes in a row that called the saved login broken. */
  private brokenCloses = 0;
  private started = false;
  private stopping = false;
  private hasLease = false;
  /** Serialises credential writes; an older one finishing late must not overwrite a newer one. */
  private credsWrite: Promise<void> = Promise.resolve();

  private renewTimer: NodeJS.Timeout | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private standbyTimer: NodeJS.Timeout | undefined;
  private sweepTimer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: ConnectionDeps) {
    this.state = deps.enabled ? 'STANDBY' : 'DISABLED';
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  // --- Reading ----------------------------------------------------------------

  getStatus(): WhatsAppStatus {
    return {
      enabled: this.deps.enabled,
      state: this.state,
      qr: this.state === 'WAITING_FOR_SCAN' ? this.qr : null,
      phone: this.state === 'CONNECTED' || this.state === 'RECONNECTING' ? this.phone : null,
      connectedAt: this.state === 'CONNECTED' && this.connectedAt ? new Date(this.connectedAt).toISOString() : null,
      message: this.message,
      retryInSeconds:
        this.state === 'RECONNECTING' && this.retryAt ? Math.max(0, Math.ceil((this.retryAt - this.now()) / 1000)) : null,
      // Still counting through the attempt itself, so the screen keeps the way out in view.
      attempts:
        this.state === 'RECONNECTING' || (this.state === 'CONNECTING' && this.attempts > 0) ? this.attempts : null,
    };
  }

  isConnected(): boolean {
    return this.state === 'CONNECTED' && this.socket !== null;
  }

  /** The live socket, for the sending code. Throws a plain message when there isn't one. */
  requireConnected(): Socket {
    if (!this.deps.enabled) throw conflict('WhatsApp is switched off on this server.');
    if (!this.socket || this.state !== 'CONNECTED') throw conflict('WhatsApp is not connected.');
    return this.socket;
  }

  // --- Lifecycle --------------------------------------------------------------

  /**
   * Starts the connection, if this deployment has WhatsApp enabled.
   *
   * Never throws. Called once from `server.ts` after the API is listening; a
   * failure here is reported through the status and the log, and the rest of the
   * application carries on.
   */
  async start(): Promise<void> {
    if (!this.deps.enabled) {
      this.state = 'DISABLED';
      return;
    }
    if (this.started) return;
    this.started = true;
    this.stopping = false;

    try {
      // Anything a previous run left behind before it was killed mid-upload.
      this.background(sweepStaleMediaTempFiles(), 'clearing temp files');
      this.sweepTimer = setInterval(
        () => this.background(sweepStaleMediaTempFiles(), 'clearing temp files'),
        TEMP_SWEEP_EVERY_MS,
      );
      this.sweepTimer.unref();

      await this.takeLease();
    } catch (error) {
      this.deps.logger.error({ err: error }, 'WhatsApp failed to start');
      this.fail('WhatsApp could not start. See the server log.');
    }
  }

  /** Closes the socket without logging out, so the phone stays linked across a restart. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.started = false;
    for (const timer of [this.renewTimer, this.reconnectTimer, this.standbyTimer, this.sweepTimer]) clearTimeout(timer);
    this.closeSocket();
    if (this.hasLease) {
      this.hasLease = false;
      try {
        await this.deps.lease.release(this.holder);
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'Could not release the WhatsApp lease');
      }
    }
    if (this.deps.enabled) this.state = 'STANDBY';
  }

  // --- Commands ---------------------------------------------------------------

  /** Begins linking an account: discards any half-finished login and shows a fresh QR code. */
  async startLinking(): Promise<void> {
    this.assertRunnable();
    if (this.auth?.linked && this.state !== 'LOGGED_OUT') {
      throw conflict('An account is already linked. Disconnect it first to link a different one.');
    }

    // Leftover keys from an attempt that never finished would be reused and fail
    // in confusing ways; a link always begins from nothing.
    await this.deps.clearAuth();
    this.auth = await this.deps.loadAuth(this.requireLibrary());
    this.attempts = 0;
    this.message = null;
    this.state = 'CONNECTING';
    await this.connect();
  }

  /**
   * Unlinks the account for good: tells WhatsApp, then forgets the login.
   *
   * The one place that logs out. Everything else — a restart, a shutdown, a
   * crash — leaves the account linked so the next start picks it straight up.
   */
  async unlink(): Promise<void> {
    this.assertRunnable();
    // Stop listening first, so the close the logout causes is not taken for the phone unlinking
    // us; but end the socket only after the logout. A logout sent down a closed socket never
    // arrives, and the phone keeps this device in its Linked devices.
    const socket = this.detachSocket();
    this.clearTimers();
    let giveUp: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        socket?.logout(),
        new Promise((_, reject) => {
          giveUp = setTimeout(() => reject(new Error('timed out')), LOGOUT_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // Not connected, already unlinked at the other end, or too slow to answer. Either way the
      // goal — no login on this side — is met by what follows.
    } finally {
      clearTimeout(giveUp);
    }
    endSocket(socket);
    await this.deps.clearAuth();
    this.auth = null;
    this.qr = null;
    this.phone = null;
    this.connectedAt = null;
    this.retryAt = null;
    this.attempts = 0;
    this.brokenCloses = 0;
    this.state = 'NOT_LINKED';
    this.message = 'WhatsApp was disconnected. Link an account to start sending again.';
  }

  /**
   * Forgets whatever login is saved, working or not, and starts a fresh link with a new QR
   * code. The way out of a connection that keeps failing: unlinking alone leaves the shop on
   * "not linked", and linking alone is refused while a login is still saved.
   */
  async relink(): Promise<void> {
    await this.unlink();
    await this.startLinking();
  }

  /**
   * Reconnects now with the saved login: past the wait while it is retrying, or after a takeover
   * or a refusal, which are not retried on their own, once the person has dealt with the cause.
   */
  async retryNow(): Promise<void> {
    this.assertRunnable();
    if (this.state !== 'RECONNECTING' && this.state !== 'REPLACED' && this.state !== 'REJECTED') {
      throw conflict('WhatsApp is not waiting to reconnect.');
    }
    this.state = 'CONNECTING';
    this.message = null;
    await this.connect();
  }

  // --- Internals --------------------------------------------------------------

  /**
   * Runs work nobody is awaiting, and makes sure it cannot take the process down.
   *
   * `server.ts` treats an unhandled rejection as proof the process state is no
   * longer trustworthy and shuts down. Right for a bug in a request handler; wrong
   * for a dropped WhatsApp connection, which is routine. Every timer and event
   * handler in this file goes through here.
   */
  private background(task: Promise<unknown>, what: string): void {
    task.catch((error: unknown) => this.deps.logger.error({ err: error }, `WhatsApp: ${what} failed`));
  }

  private assertRunnable(): void {
    if (!this.deps.enabled) throw conflict('WhatsApp is switched off on this server.');
    if (!this.hasLease) throw conflict('WhatsApp is connected from another running copy of this application.');
  }

  private requireLibrary(): Baileys {
    if (!this.library) throw conflict('WhatsApp is not ready yet. Try again in a moment.');
    return this.library;
  }

  private fail(message: string): void {
    this.state = 'ERROR';
    this.message = message;
  }

  private clearTimers(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.retryAt = null;
  }

  private async takeLease(): Promise<void> {
    let held = false;
    try {
      held = await this.deps.lease.acquire(this.holder);
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'Could not reach the database to take the WhatsApp lease');
    }

    if (!held) {
      this.hasLease = false;
      this.state = 'STANDBY';
      this.message = 'WhatsApp is connected from another running copy of this application. This one will take over if that one stops.';
      this.standbyTimer = setTimeout(() => {
        if (!this.stopping) this.background(this.takeLease(), 'taking over the connection');
      }, STANDBY_RETRY_MS);
      this.standbyTimer.unref();
      return;
    }

    this.hasLease = true;
    this.message = null;
    this.renewTimer = setInterval(() => this.background(this.renewLease(), 'renewing the lease'), RENEW_EVERY_MS);
    this.renewTimer.unref();
    await this.boot();
  }

  private async renewLease(): Promise<void> {
    if (this.stopping || !this.hasLease) return;
    try {
      if (await this.deps.lease.acquire(this.holder)) return;
    } catch (error) {
      // Cannot tell. Carry on: if the lease really lapsed and someone took it, the
      // next renewal that does reach the database will say so.
      this.deps.logger.warn({ err: error }, 'Could not renew the WhatsApp lease');
      return;
    }

    // Someone else holds it. Stop using the login before they start, or the two
    // would knock each other off the account in turn.
    this.deps.logger.warn('Lost the WhatsApp lease to another process; standing down');
    this.hasLease = false;
    clearInterval(this.renewTimer);
    this.clearTimers();
    this.closeSocket();
    await this.takeLease();
  }

  /** Loads the library and the stored login, then connects if an account is linked. */
  private async boot(): Promise<void> {
    try {
      this.library = await this.deps.loadLibrary();
      this.auth = await this.deps.loadAuth(this.library);
    } catch (error) {
      this.deps.logger.error({ err: error }, 'Could not load the WhatsApp login');
      this.fail(error instanceof Error ? error.message : 'The stored WhatsApp login could not be read.');
      return;
    }

    if (this.auth.linked) {
      this.state = 'CONNECTING';
      await this.connect();
    } else {
      this.state = 'NOT_LINKED';
    }
  }

  /**
   * The version of WhatsApp Web to present.
   *
   * WhatsApp turns away a client presenting an out-of-date version with "Connection Failure"
   * (405), at the QR code and at every reconnect alike, and retires versions often. So the
   * version WhatsApp Web itself serves comes first. The library's repository is the fallback:
   * it has lagged behind what WhatsApp accepts — that lag is what left the shop unable to link.
   * Both lookups answer "not the latest" rather than throwing when they cannot read it; only a
   * version that is the latest is kept, and when neither is, the library's own is used.
   */
  private async waVersion(library: Baileys): Promise<[number, number, number] | undefined> {
    if (this.versionCache && this.now() - this.versionCache.at < VERSION_CACHE_MS) return this.versionCache.version;
    for (const lookup of [library.fetchLatestWaWebVersion, library.fetchLatestBaileysVersion]) {
      try {
        const result = await Promise.race([
          lookup(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), VERSION_TIMEOUT_MS).unref()),
        ]);
        if (result.isLatest) {
          this.versionCache = { version: result.version, at: this.now() };
          return result.version;
        }
      } catch {
        // Unreachable or too slow: the next source.
      }
    }
    return undefined;
  }

  /** Opens a socket, replacing whichever one is current. */
  private async connect(): Promise<void> {
    const library = this.requireLibrary();
    const auth = this.auth;
    if (!auth || this.stopping) return;

    this.clearTimers();
    this.closeSocket();
    const generation = this.generation;

    try {
      const version = await this.waVersion(library);
      if (generation !== this.generation) return;

      // The library's own logger, held to warnings: at lower levels it prints
      // phone numbers and protocol detail that have no business in this log.
      const logger = this.deps.logger.child({ module: 'baileys' }, { level: 'warn' });

      const socket = library.makeWASocket({
        ...(version ? { version } : {}),
        auth: { creds: auth.state.creds, keys: library.makeCacheableSignalKeyStore(auth.state.keys, logger) },
        browser: DEVICE_NAME,
        logger,
        // This application only sends. Nothing is downloaded, mirrored or kept.
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        getMessage: async () => undefined,
      });
      this.socket = socket;

      // The only two events anything here listens to. In particular there is no
      // `messages.upsert`: an incoming message is not read, logged or kept.
      socket.ev.on('creds.update', () => this.persistCreds(generation));
      socket.ev.on('connection.update', (update) => this.background(this.onUpdate(generation, update), 'handling a connection update'));
    } catch (error) {
      this.deps.logger.error({ err: error }, 'WhatsApp could not open a connection');
      if (generation === this.generation) this.scheduleReconnect();
    }
  }

  private persistCreds(generation: number): void {
    if (generation !== this.generation || !this.auth) return;
    const { saveCreds } = this.auth;
    this.credsWrite = this.credsWrite
      .then(() => saveCreds())
      .catch((error) => this.deps.logger.error({ err: error }, 'Could not save the WhatsApp login'));
  }

  private async onUpdate(generation: number, update: ConnectionUpdate): Promise<void> {
    // A socket that has been replaced may still be winding down and emitting. What
    // it says is about a connection nobody is using any more.
    if (generation !== this.generation) return;

    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        const image = await this.deps.renderQr(qr);
        if (generation !== this.generation) return;
        this.qr = image;
        this.state = 'WAITING_FOR_SCAN';
        this.message = 'Open WhatsApp on your phone → Linked devices → Link a device, and scan this code.';
      } catch (error) {
        this.deps.logger.error({ err: error }, 'Could not draw the WhatsApp QR code');
      }
    }

    if (connection === 'connecting' && this.state !== 'WAITING_FOR_SCAN') this.state = 'CONNECTING';

    if (connection === 'open') {
      this.state = 'CONNECTED';
      this.qr = null;
      this.message = null;
      this.attempts = 0;
      this.brokenCloses = 0;
      this.retryAt = null;
      this.connectedAt = this.now();
      this.phone = maskPhone(this.socket?.user?.id);
      if (this.auth) this.auth.linked = true;
      this.deps.logger.info('WhatsApp connected');
    }

    if (connection === 'close') await this.onClosed(generation, lastDisconnect?.error);
  }

  /** A login worth reconnecting: linked before, or scanned just now and finishing its link. */
  private hasLogin(): boolean {
    return Boolean(this.auth?.linked || this.auth?.state.creds.me?.id);
  }

  private async onClosed(generation: number, error: unknown): Promise<void> {
    const code = statusCodeOf(error);
    this.qr = null;
    this.connectedAt = null;
    this.deps.logger.warn({ code, removedFromPhone: removedFromPhone(error) || undefined }, 'WhatsApp connection closed');
    // The version was turned away: look it up again before the next try instead of presenting
    // the refused one for the rest of the cache's six hours.
    if (code === REASON.versionRefused) this.versionCache = null;

    if (code === REASON.restartRequired) {
      // Expected, once, right after a successful scan: the link completes by
      // reconnecting. Not an error, and not delayed.
      this.state = 'CONNECTING';
      this.message = null;
      await this.connect();
      return;
    }

    if (!this.hasLogin()) {
      // A link that never completed: no code was scanned, so there is no account to reconnect.
      // Retrying would only show "Reconnecting" for nothing; the shop presses Link instead.
      this.closeSocket();
      this.attempts = 0;
      this.brokenCloses = 0;
      this.retryAt = null;
      this.state = 'NOT_LINKED';
      this.message =
        code === REASON.timedOut
          ? 'The QR code expired before it was scanned. Press Link WhatsApp for a new one.'
          : code === REASON.versionRefused
            ? `${VERSION_REFUSED} It looks the current version up on each try: press Link WhatsApp again, ` +
              'and if it keeps happening, the app needs an update.'
            : `The connection to WhatsApp dropped before a QR code was scanned${code ? ` (WhatsApp code ${code})` : ''}. ` +
              "Check this computer's internet connection, then press Link WhatsApp.";
      return;
    }

    if (code === REASON.loggedOut || removedFromPhone(error)) {
      // Removed from the phone's linked devices. The login is dead; keeping it
      // would only make every later start fail the same way.
      await this.deps.clearAuth().catch(() => undefined);
      this.auth = null;
      this.closeSocket();
      this.attempts = 0;
      this.brokenCloses = 0;
      this.retryAt = null;
      this.state = 'LOGGED_OUT';
      this.message = 'WhatsApp was unlinked from the phone. Link it again to resume sending.';
      return;
    }

    if (code === REASON.connectionReplaced) {
      this.closeSocket();
      this.state = 'REPLACED';
      this.message = 'Another device or running copy took over this WhatsApp session. Close the other one, then reconnect.';
      return;
    }

    if (code === REASON.forbidden) {
      this.closeSocket();
      this.state = 'REJECTED';
      this.message = 'WhatsApp refused this connection. The number may be restricted — check the WhatsApp app on the phone.';
      return;
    }

    if (code === REASON.multideviceMismatch) {
      this.brokenCloses += 1;
      if (this.brokenCloses >= BROKEN_LOGIN_LIMIT) {
        // Retrying these keys every minute for ever is what left the shop stuck before.
        await this.deps.clearAuth().catch(() => undefined);
        this.auth = null;
        this.closeSocket();
        this.brokenCloses = 0;
        this.attempts = 0;
        this.retryAt = null;
        this.state = 'LOGGED_OUT';
        this.message = 'The saved WhatsApp login stopped working. Link it again to resume sending.';
        return;
      }
    } else {
      this.brokenCloses = 0;
    }

    if (generation === this.generation) this.scheduleReconnect(code);
  }

  /** `code` is WhatsApp's reason for the last close, when it gave one. */
  private scheduleReconnect(code?: number): void {
    if (this.stopping || !this.hasLease) return;
    this.attempts += 1;
    // Doubling, capped, with a little jitter: a router coming back should not be
    // met by a retry at the very same instant every time.
    const base = Math.min(BACKOFF_CAP_MS, BACKOFF_START_MS * 2 ** (this.attempts - 1));
    const delay = Math.trunc(base * (0.8 + Math.random() * 0.4));
    this.state = 'RECONNECTING';
    // Past a few tries the code is named, so whoever helps the shop can tell a blocked network
    // from a refused version without the server's log.
    this.message =
      this.attempts < SLOW_HINT_AFTER
        ? 'The connection to WhatsApp was lost. Retrying automatically.'
        : code === REASON.versionRefused
          ? `WhatsApp has not reconnected after ${this.attempts} tries. ${VERSION_REFUSED} If it keeps happening, the app needs an update.`
          : `WhatsApp has not reconnected after ${this.attempts} tries${code ? ` (WhatsApp code ${code})` : ''}. ` +
            "Check this computer's internet connection, or unlink and link again.";
    this.retryAt = this.now() + delay;

    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.stopping || !this.hasLease) return;
      this.background(this.connect(), 'reconnecting');
    }, delay);
    this.reconnectTimer.unref();
  }

  /** Ends the socket *without* logging out, and makes anything it still emits ignorable. */
  private closeSocket(): void {
    endSocket(this.detachSocket());
  }

  /** Lets go of the socket without ending it: whatever it emits from now on is ignored. */
  private detachSocket(): Socket | null {
    const socket = this.socket;
    this.socket = null;
    this.generation += 1;
    return socket;
  }
}

const production = new WhatsAppConnection({
  enabled: env.WHATSAPP_ENABLED,
  loadLibrary: () => import('@whiskeysockets/baileys'),
  loadAuth: (library) => loadAuthState(library, createAuthCipher(env.WHATSAPP_AUTH_KEY ?? '')),
  clearAuth: clearAuthState,
  lease: databaseLease,
  logger: appLogger,
  renderQr: (raw) => QRCode.toDataURL(raw, { margin: 2, width: 320, errorCorrectionLevel: 'M' }),
});

/** The process's single WhatsApp connection. Inert unless `WHATSAPP_ENABLED=true`. */
export const whatsapp = production;
