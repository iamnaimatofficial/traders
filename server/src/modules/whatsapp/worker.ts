import { env } from '../../config/env.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { prismaOutbox } from './outbox.js';
import type { Message, OutboxStore } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';
import { POLICY, isInsideSendingWindow, randomGapMs, retryDelayMs, shopDay } from './policy.js';
import { whatsapp } from './connection.js';
import { PICTURE_MIMETYPE } from './pictures/pictures.js';
import { renderOutgoing } from './render.js';
import type { Outgoing, Renderer } from './render.js';

/**
 * The only thing that sends.
 *
 * One message at a time, with a random pause after each, only while the connection
 * is up, only inside the sending window, and never past the day's cap. Everything
 * that wants a message sent leaves a row in the outbox and goes no further; this
 * is what turns rows into messages, and it is where the account's good behaviour
 * is enforced rather than hoped for.
 *
 * It decides; the connection delivers. Nothing here knows how WhatsApp is reached —
 * it is handed something that can look a number up and send to it — which is why
 * every rule below can be tested without a phone.
 */

/** What can be sent: text, or a picture or a document with a caption. */
export type Content =
  | { text: string }
  | { image: Buffer; mimetype: string; caption?: string }
  | { document: Buffer; mimetype: string; fileName: string; caption?: string };

/** The two things the worker needs from a live connection. */
export interface Sender {
  onWhatsApp(...phoneNumbers: string[]): Promise<{ jid: string; exists: boolean | undefined }[] | undefined>;
  sendMessage(jid: string, content: Content): Promise<{ key?: { id?: string | null } } | undefined>;
}

export interface WorkerDeps {
  store: OutboxStore;
  /** Builds what is sent from the row, at the moment of sending. */
  render: Renderer;
  connection: { isConnected(): boolean; requireConnected(): Sender };
  logger: Logger;
  now?: () => Date;
  random?: () => number;
}

export type TickResult =
  /** Not connected: nothing is claimed, so nothing is lost. */
  | 'offline'
  /** Still inside the pause after the last send. */
  | 'paced'
  /** Outside the sending window. */
  | 'closed'
  /** Today's cap is used. */
  | 'capped'
  /** Nothing is due. */
  | 'idle'
  | 'sent'
  | 'skipped'
  /** Went wrong; waiting for another try. */
  | 'retry'
  /** Went wrong for the last time. */
  | 'failed';

const TICK_EVERY_MS = 5_000;
const STALE_CHECK_EVERY_MS = 60_000;
const TIMEZONE_CACHE_MS = 5 * 60_000;

export class OutboxWorker {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  /** No send before this. Memory only: a restart is itself a pause. */
  private notBefore = 0;
  private lastStaleCheck = 0;
  private zone: { name: string; at: number } | undefined;
  private readonly now: () => Date;
  private readonly random: () => number;

  constructor(private readonly deps: WorkerDeps) {
    this.now = deps.now ?? (() => new Date());
    this.random = deps.random ?? Math.random;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      // One tick at a time. A send can outlast the interval, and two overlapping
      // would be two messages inside the gap.
      if (this.running) return;
      this.running = this.tick()
        .catch((error: unknown) => this.deps.logger.error({ err: error }, 'WhatsApp outbox tick failed'))
        .finally(() => {
          this.running = undefined;
        });
    }, TICK_EVERY_MS);
    this.timer.unref();
  }

  /** Stops ticking and waits for a send already under way to finish writing its result. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  /** One pass: at most one message. Exposed so the rules can be tested one decision at a time. */
  async tick(): Promise<TickResult> {
    const now = this.now();

    if (now.getTime() - this.lastStaleCheck >= STALE_CHECK_EVERY_MS) {
      this.lastStaleCheck = now.getTime();
      const stale = await this.deps.store.failStale(now);
      if (stale > 0) this.deps.logger.warn({ count: stale }, 'WhatsApp messages were interrupted mid-send');
      const expired = await this.deps.store.expireDue(now);
      if (expired > 0) this.deps.logger.info({ count: expired }, 'WhatsApp messages expired before they could be sent');
    }

    if (!this.deps.connection.isConnected()) return 'offline';
    if (now.getTime() < this.notBefore) return 'paced';

    const zone = await this.timezone(now);
    if (!isInsideSendingWindow(now, zone)) return 'closed';

    const day = shopDay(now, zone);
    if ((await this.deps.store.sentBetween(day.start, day.end)) >= POLICY.dailyCap) return 'capped';

    const message = await this.deps.store.claim(now);
    if (!message) return 'idle';

    return this.deliver(message, now);
  }

  private async deliver(message: Message, now: Date): Promise<TickResult> {
    const { store } = this.deps;

    const number = toWhatsAppNumber(message.toPhone);
    if (!number.ok) {
      await store.markSkipped(message.id, number.reason);
      return 'skipped';
    }

    // What to send is built now, not when it was queued: an invoice from the invoice as
    // it stands, a reminder with today's balance. Nothing is kept afterwards.
    let outgoing: Outgoing;
    try {
      outgoing = await this.deps.render(message, now);
    } catch (error) {
      return this.afterFailure(message, error);
    }
    if (outgoing.type === 'skip') {
      await store.markSkipped(message.id, outgoing.reason);
      return 'skipped';
    }

    try {
      const sender = this.deps.connection.requireConnected();

      // Is this number on WhatsApp? Remembered, so a customer is asked about once
      // a month and not on every message.
      let jid = `${number.digits}@s.whatsapp.net`;
      const cached = await store.getNumber(number.digits);
      const fresh =
        cached &&
        now.getTime() - cached.checkedAt.getTime() < (cached.registered ? POLICY.registeredTtlMs : POLICY.unregisteredTtlMs);

      let registered: boolean;
      if (fresh) {
        registered = cached.registered;
        jid = cached.jid ?? jid;
      } else {
        const answer = await sender.onWhatsApp(number.digits);
        // No answer at all is not "no": it is WhatsApp not responding, and must not
        // be remembered as a customer who has no WhatsApp.
        if (!answer) throw new Error('WhatsApp did not answer the number check.');
        const entry = answer.find((item) => item.exists);
        registered = Boolean(entry);
        jid = entry?.jid ?? jid;
        await store.saveNumber(number.digits, registered, entry?.jid ?? null, now);
        // A lookup is traffic to WhatsApp like any other.
        this.pace();
      }

      if (!registered) {
        await store.markSkipped(message.id, 'This number is not on WhatsApp.');
        return 'skipped';
      }

      const result = await sender.sendMessage(jid, toContent(outgoing));
      await store.markSent(message.id, result?.key?.id ?? null, this.now(), outgoing.templateGroup ?? null);
      this.pace();
      this.deps.logger.info({ messageId: message.id }, 'WhatsApp message sent');
      return 'sent';
    } catch (error) {
      this.pace();
      return this.afterFailure(message, error);
    }
  }

  private async afterFailure(message: Message, error: unknown): Promise<TickResult> {
    const reason = describeSendError(error);
    this.deps.logger.warn({ err: error, messageId: message.id, attempt: message.attempts }, 'WhatsApp send failed');

    if (message.attempts >= POLICY.maxAttempts) {
      await this.deps.store.markFailed(message.id, reason);
      return 'failed';
    }
    const next = new Date(this.now().getTime() + retryDelayMs(message.attempts));
    await this.deps.store.markRetry(message.id, `${reason} Trying again.`, next);
    return 'retry';
  }

  private pace(): void {
    this.notBefore = this.now().getTime() + randomGapMs(this.random);
  }

  private async timezone(now: Date): Promise<string> {
    if (this.zone && now.getTime() - this.zone.at < TIMEZONE_CACHE_MS) return this.zone.name;
    const name = await this.deps.store.timezone();
    this.zone = { name, at: now.getTime() };
    return name;
  }
}

function toContent(outgoing: Exclude<Outgoing, { type: 'skip' }>): Content {
  switch (outgoing.type) {
    case 'text':
      return { text: outgoing.text };
    case 'image':
      return { image: outgoing.buffer, mimetype: PICTURE_MIMETYPE, caption: outgoing.caption };
    case 'document':
      return { document: outgoing.buffer, mimetype: 'application/pdf', fileName: outgoing.fileName, caption: outgoing.caption };
  }
}

/** What to tell a person. The full error is in the log; the screen gets a sentence. */
export function describeSendError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/not connected|connection closed|connection lost|socket/i.test(text)) return 'WhatsApp was not connected.';
  if (/timed? ?out|did not answer/i.test(text)) return 'WhatsApp did not answer in time.';
  return 'WhatsApp could not send the message.';
}

/** The process's single sending worker. Does nothing unless WhatsApp is enabled and connected. */
export const outboxWorker = new OutboxWorker({
  store: prismaOutbox,
  render: renderOutgoing,
  connection: whatsapp,
  logger: appLogger,
});

export function startOutboxWorker(): void {
  if (env.WHATSAPP_ENABLED) outboxWorker.start();
}
