import { beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { EXPIRY_MS, GRACE_MS, InvoiceSweeper } from '../../src/modules/whatsapp/auto-invoices.js';
import type { Candidate, SweepStore } from '../../src/modules/whatsapp/auto-invoices.js';

/**
 * The sweeper's rules, with the clock and the data in the test's hands.
 *
 * The store is a plain object that returns whatever candidates it is told to, and
 * records what it was asked — so each case is one question: given these settings and
 * this moment, which invoices does the sweeper ask to have queued?
 */

const NOON = new Date('2026-10-14T07:00:00Z');
const minutesAgo = (count: number) => new Date(NOON.getTime() - count * 60_000);

const candidate = (overrides: Partial<Candidate> = {}): Candidate => ({
  invoiceId: 'inv-1',
  customerId: 'cus-1',
  customerName: 'Ali Traders',
  phone: '0300-1234567',
  postedAt: minutesAgo(10),
  ...overrides,
});

class FakeStore implements SweepStore {
  enabled = true;
  since: string | null = minutesAgo(60).toISOString();
  rows: Candidate[] = [];
  asked: { from: Date; to: Date; limit: number }[] = [];
  queued: { candidate: Candidate; expiresAt: Date }[] = [];
  skipped: { candidate: Candidate; reason: string }[] = [];
  failOn: string | null = null;

  async settings() {
    return { autoSendInvoices: this.enabled, autoSendInvoicesSince: this.since };
  }
  async candidates(from: Date, to: Date, limit: number) {
    this.asked.push({ from, to, limit });
    return this.rows;
  }
  async queue(item: Candidate, expiresAt: Date) {
    if (item.invoiceId === this.failOn) throw new Error('database hiccup');
    this.queued.push({ candidate: item, expiresAt });
  }
  async skip(item: Candidate, reason: string) {
    this.skipped.push({ candidate: item, reason });
  }
}

let store: FakeStore;
let connected: { value: boolean };
let sweeper: InvoiceSweeper;

beforeEach(() => {
  store = new FakeStore();
  connected = { value: true };
  sweeper = new InvoiceSweeper({
    store,
    connection: { isConnected: () => connected.value },
    logger: pino({ level: 'silent' }) as never,
    now: () => NOON,
  });
});

describe('when the sweeper does nothing', () => {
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
    // Switched on 30 seconds ago: the window [since, now − 2 min] is empty.
    store.since = new Date(NOON.getTime() - 30_000).toISOString();
    store.rows = [candidate()];

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0 });
    expect(store.asked).toHaveLength(0);
  });
});

describe('which invoices it looks at', () => {
  it('only those posted after the switch was turned on', async () => {
    store.since = minutesAgo(60).toISOString();

    await sweeper.sweep();

    expect(store.asked[0]?.from).toEqual(minutesAgo(60));
  });

  it('never further back than 48 hours, however long ago it was switched on', async () => {
    store.since = new Date(NOON.getTime() - 10 * 24 * 3_600_000).toISOString();

    await sweeper.sweep();

    expect(store.asked[0]?.from).toEqual(new Date(NOON.getTime() - EXPIRY_MS));
  });

  it('never newer than two minutes, so a mistaken sale can still be cancelled', async () => {
    await sweeper.sweep();

    expect(store.asked[0]?.to).toEqual(new Date(NOON.getTime() - GRACE_MS));
    expect(GRACE_MS).toBe(2 * 60_000);
  });

  it('takes a bounded batch', async () => {
    await sweeper.sweep();

    expect(store.asked[0]?.limit).toBe(50);
  });
});

describe('what it does with each invoice', () => {
  it('queues it, set to expire 48 hours after the sale', async () => {
    const posted = minutesAgo(10);
    store.rows = [candidate({ postedAt: posted })];

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0 });

    expect(store.queued[0]?.candidate.invoiceId).toBe('inv-1');
    expect(store.queued[0]?.expiresAt).toEqual(new Date(posted.getTime() + EXPIRY_MS));
  });

  it('measures the 48 hours from the sale, not from when it was noticed', async () => {
    const posted = new Date(NOON.getTime() - 40 * 3_600_000);
    store.rows = [candidate({ postedAt: posted })];

    await sweeper.sweep();

    // Eight hours left, not forty-eight.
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
      candidate({ invoiceId: 'a' }),
      candidate({ invoiceId: 'b', phone: 'not a number' }),
      candidate({ invoiceId: 'c', phone: '+92 345 7654321' }),
    ];

    expect(await sweeper.sweep()).toEqual({ queued: 2, skipped: 1 });
    expect(store.queued.map((item) => item.candidate.invoiceId)).toEqual(['a', 'c']);
  });

  it('carries on past an invoice that fails, and does not count it', async () => {
    store.failOn = 'b';
    store.rows = [candidate({ invoiceId: 'a' }), candidate({ invoiceId: 'b' }), candidate({ invoiceId: 'c' })];

    expect(await sweeper.sweep()).toEqual({ queued: 2, skipped: 0 });
    expect(store.queued.map((item) => item.candidate.invoiceId)).toEqual(['a', 'c']);
  });
});
