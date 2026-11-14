import { beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { EXPIRY_MS, GRACE_MS } from '../../src/modules/whatsapp/auto-invoices.js';
import { ThankYouSweeper } from '../../src/modules/whatsapp/auto-thanks.js';
import type { ThanksCandidate, ThanksStore } from '../../src/modules/whatsapp/auto-thanks.js';

/**
 * The thank-you sweeper's rules, with the clock and the data in the test's hands.
 *
 * Same shape as the invoice sweeper's tests: the store is a plain object that returns
 * whatever candidates it is told to and records what it was asked, so each case is one
 * question — given these settings and this moment, which payments does the sweeper ask
 * to have queued?
 */

const NOON = new Date('2026-10-14T07:00:00Z');
const minutesAgo = (count: number) => new Date(NOON.getTime() - count * 60_000);

const candidate = (overrides: Partial<ThanksCandidate> = {}): ThanksCandidate => ({
  paymentId: 'pay-1',
  customerId: 'cus-1',
  customerName: 'Ali Traders',
  phone: '0300-1234567',
  postedAt: minutesAgo(10),
  ...overrides,
});

class FakeStore implements ThanksStore {
  enabled = true;
  since: string | null = minutesAgo(60).toISOString();
  rows: ThanksCandidate[] = [];
  asked: { from: Date; to: Date; limit: number }[] = [];
  queued: { candidate: ThanksCandidate; expiresAt: Date }[] = [];
  skipped: { candidate: ThanksCandidate; reason: string }[] = [];
  failOn: string | null = null;

  async settings() {
    return { autoSendThankYou: this.enabled, autoSendThankYouSince: this.since };
  }
  async candidates(from: Date, to: Date, limit: number) {
    this.asked.push({ from, to, limit });
    return this.rows;
  }
  async queue(item: ThanksCandidate, expiresAt: Date) {
    if (item.paymentId === this.failOn) throw new Error('database hiccup');
    this.queued.push({ candidate: item, expiresAt });
  }
  async skip(item: ThanksCandidate, reason: string) {
    this.skipped.push({ candidate: item, reason });
  }
}

let store: FakeStore;
let connected: { value: boolean };
let sweeper: ThankYouSweeper;

beforeEach(() => {
  store = new FakeStore();
  connected = { value: true };
  sweeper = new ThankYouSweeper({
    store,
    connection: { isConnected: () => connected.value },
    logger: pino({ level: 'silent' }) as never,
    now: () => NOON,
  });
});

describe('when the thank-you sweeper does nothing', () => {
  it('is off until it is switched on', async () => {
    store.enabled = false;
    store.rows = [candidate()];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
    expect(store.asked).toHaveLength(0);
  });

  it('does nothing without a start time, even if somehow on', async () => {
    store.since = null;
    store.rows = [candidate()];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
    expect(store.asked).toHaveLength(0);
  });

  it('waits while WhatsApp is not connected', async () => {
    connected.value = false;
    store.rows = [candidate()];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
    expect(store.asked).toHaveLength(0);
  });

  it('has nothing to do in the first moments after switching on, before the grace period has passed', async () => {
    store.since = new Date(NOON.getTime() - 30_000).toISOString();
    store.rows = [candidate()];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
    expect(store.asked).toHaveLength(0);
  });
});

describe('which payments it looks at', () => {
  it('only those recorded after the switch was turned on', async () => {
    store.since = minutesAgo(60).toISOString();

    await sweeper.sweep();

    expect(store.asked[0]?.from).toEqual(minutesAgo(60));
  });

  it('never further back than 48 hours, however long ago it was switched on', async () => {
    store.since = new Date(NOON.getTime() - 10 * 24 * 3_600_000).toISOString();

    await sweeper.sweep();

    expect(store.asked[0]?.from).toEqual(new Date(NOON.getTime() - EXPIRY_MS));
  });

  it('never newer than two minutes, so a mistaken payment can still be put right', async () => {
    await sweeper.sweep();

    expect(store.asked[0]?.to).toEqual(new Date(NOON.getTime() - GRACE_MS));
  });

  it('takes a bounded batch', async () => {
    await sweeper.sweep();

    expect(store.asked[0]?.limit).toBe(50);
  });
});

describe('what it does with each payment', () => {
  it('queues it, set to expire 48 hours after the payment', async () => {
    const posted = minutesAgo(10);
    store.rows = [candidate({ postedAt: posted })];

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0 });

    expect(store.queued[0]?.candidate.paymentId).toBe('pay-1');
    expect(store.queued[0]?.expiresAt).toEqual(new Date(posted.getTime() + EXPIRY_MS));
  });

  it('measures the 48 hours from the payment, not from when it was noticed', async () => {
    store.rows = [candidate({ postedAt: new Date(NOON.getTime() - 40 * 3_600_000) })];

    await sweeper.sweep();

    expect(store.queued[0]!.expiresAt.getTime() - NOON.getTime()).toBe(8 * 3_600_000);
  });

  it('records a number that cannot be messaged as skipped, with the reason, instead of queuing it', async () => {
    store.rows = [candidate({ phone: '042 35123456' })];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 1 });

    expect(store.queued).toHaveLength(0);
    expect(store.skipped[0]?.reason).toMatch(/landline/i);
  });

  it('handles a mixed batch, one by one', async () => {
    store.rows = [
      candidate({ paymentId: 'a' }),
      candidate({ paymentId: 'b', phone: 'not a number' }),
      candidate({ paymentId: 'c', phone: '+92 345 7654321' }),
    ];

    expect(await sweeper.sweep()).toEqual({ queued: 2, skipped: 1 });
    expect(store.queued.map((item) => item.candidate.paymentId)).toEqual(['a', 'c']);
  });

  it('carries on past a payment that fails, and does not count it', async () => {
    store.failOn = 'b';
    store.rows = [candidate({ paymentId: 'a' }), candidate({ paymentId: 'b' }), candidate({ paymentId: 'c' })];

    expect(await sweeper.sweep()).toEqual({ queued: 2, skipped: 0 });
    expect(store.queued.map((item) => item.candidate.paymentId)).toEqual(['a', 'c']);
  });
});
