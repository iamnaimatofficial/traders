import { beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { LadderSweeper, REMINDER_PRIORITY, ladderDedupeKey } from '../../src/modules/whatsapp/ladder.js';
import type { LadderCandidate, LadderStep, LadderStore } from '../../src/modules/whatsapp/ladder.js';
import { DEFAULT_RECOVERY_SETTINGS } from '../../src/modules/recovery/recovery-settings.js';
import { recoveryStatus } from '../../src/modules/recovery/status.js';
import type { LadderSettings, RecoveryEntry } from '../../src/modules/recovery/status.js';

/**
 * The ladder sweeper, by naming dates, against an in-memory store.
 *
 * Karachi is UTC+5 all year, so 10:00 there is 05:00Z. Statuses come from the real
 * `recoveryStatus`, so a customer invoiced on 1 Oct (E1) reaches step 1 on 9 Oct,
 * step 2 on 16 Oct, then 20, 24, 28 Oct and 1 Nov.
 */

const ZONE = 'Asia/Karachi';
const LADDER: LadderSettings = DEFAULT_RECOVERY_SETTINGS;
/** 10:00 shop time on a day in October 2026 (or a later month). */
const oct = (day: number, hour = 10) => new Date(Date.UTC(2026, 9, day, hour - 5, 0, 0));

let entryId = 0;
const invoice = (day: number, amount: string): RecoveryEntry => {
  entryId += 1;
  return { id: `e${String(entryId).padStart(4, '0')}`, type: 'INVOICE', amount, createdAt: oct(day), invoiceId: null };
};
const payment = (day: number, amount: string): RecoveryEntry => {
  entryId += 1;
  return { id: `e${String(entryId).padStart(4, '0')}`, type: 'PAYMENT', amount: `-${amount}`, createdAt: oct(day), invoiceId: null };
};

interface Who {
  id: string;
  entries?: RecoveryEntry[];
  phone?: string | null;
  active?: boolean;
  optedOut?: boolean;
  paused?: boolean;
}

class FakeStore implements LadderStore {
  current = { remindersEnabled: true, remindersSince: oct(1, 9).toISOString() as string | null };
  ladder: LadderSettings = LADDER;
  people: Who[] = [];
  /** Keys already in the outbox. */
  keys = new Set<string>();
  /** Customers with a reminder in the last 24 hours. */
  recent = new Set<string>();
  asked: { keys: string[]; ids: string[]; since: Date | null } = { keys: [], ids: [], since: null };
  queued: { candidate: LadderCandidate; step: LadderStep; now: Date }[] = [];
  skipped: { candidate: LadderCandidate; reason: string }[] = [];
  failFor: string | null = null;

  async settings() {
    return this.current;
  }
  async recoverySettings() {
    return this.ladder;
  }
  async timezone() {
    return ZONE;
  }
  async candidates(now: Date): Promise<LadderCandidate[]> {
    return this.people.map((who) => ({
      customerId: who.id,
      name: `Customer ${who.id}`,
      phone: who.phone === undefined ? '0300-1234567' : who.phone,
      active: who.active ?? true,
      optedOut: who.optedOut ?? false,
      status: recoveryStatus(who.entries ?? [invoice(1, '1000')], this.ladder, { paused: who.paused ?? false, resumedAt: null }, now, ZONE),
    }));
  }
  async alreadyQueued(keys: string[]) {
    this.asked.keys = keys;
    return keys.filter((key) => this.keys.has(key));
  }
  async remindedSince(customerIds: string[], since: Date) {
    this.asked.ids = customerIds;
    this.asked.since = since;
    return customerIds.filter((id) => this.recent.has(id));
  }
  async queue(candidate: LadderCandidate, step: LadderStep, now: Date) {
    if (candidate.customerId === this.failFor) throw new Error('database hiccup');
    this.queued.push({ candidate, step, now });
    this.keys.add(step.dedupeKey);
  }
  async skip(candidate: LadderCandidate, reason: string) {
    this.skipped.push({ candidate, reason });
  }
}

describe('the ladder sweeper', () => {
  let store: FakeStore;
  let connected: { value: boolean };
  let now: { value: Date };
  let sweeper: LadderSweeper;

  beforeEach(() => {
    store = new FakeStore();
    connected = { value: true };
    now = { value: oct(9) };
    sweeper = new LadderSweeper({
      store,
      connection: { isConnected: () => connected.value },
      logger: pino({ level: 'silent' }) as never,
      now: () => now.value,
    });
  });

  const queuedSteps = () => store.queued.map((item) => [item.candidate.customerId, item.step.step]);

  it('queues the latest step reached, with its dedupe key, priority 10, reminderStep and expiry at the start of step date + 3 days', async () => {
    store.people = [{ id: 'a', entries: [invoice(1, '1000')] }];

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });

    const [item] = store.queued;
    expect(REMINDER_PRIORITY).toBe(10);
    expect(item?.step).toEqual({
      step: 1,
      stepDate: '2026-10-09',
      dedupeKey: 'ladder:a:2026-10-01:1',
      // Midnight Karachi starting 12 Oct is 19:00Z on the 11th.
      expiresAt: new Date('2026-10-11T19:00:00Z'),
    });
    expect(item?.now).toEqual(oct(9));
  });

  it('does nothing when disconnected, switched off, or outside the sending window', async () => {
    store.people = [{ id: 'a' }];

    connected.value = false;
    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });

    connected.value = true;
    store.current = { remindersEnabled: false, remindersSince: null };
    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });

    store.current = { remindersEnabled: true, remindersSince: oct(1, 9).toISOString() };
    now.value = oct(9, 21); // 9pm
    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });

    expect(store.queued).toHaveLength(0);
  });

  it('does not queue a step that is already queued', async () => {
    store.people = [{ id: 'a' }];
    store.keys.add('ladder:a:2026-10-01:1');

    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });
    expect(store.asked.keys).toEqual(['ladder:a:2026-10-01:1']);
  });

  it('waits a day when any reminder went to the customer in the last 24 hours, and does not lose the step', async () => {
    store.people = [{ id: 'a' }, { id: 'b', entries: [invoice(1, '500')] }];
    store.recent.add('a');

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 1 });
    expect(queuedSteps()).toEqual([['b', 1]]);
    expect(store.asked.since).toEqual(new Date(oct(9).getTime() - 24 * 60 * 60_000));

    // The next day the gap has passed, and step 1 is still due.
    store.recent.clear();
    now.value = oct(10);
    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });
    expect(queuedSteps()).toEqual([
      ['b', 1],
      ['a', 1],
    ]);
  });

  it('sends only the latest step after downtime', async () => {
    store.people = [{ id: 'a', entries: [invoice(1, '1000')] }];
    now.value = oct(24);

    await sweeper.sweep();

    expect(queuedSteps()).toEqual([['a', 4]]);
    expect(store.queued[0]?.step.dedupeKey).toBe('ladder:a:2026-10-01:4');
  });

  it('does not send a step whose date is before remindersSince, but sends the next one', async () => {
    store.people = [{ id: 'a' }];
    // Switched on the 12th: step 1 (9 Oct) was before that, step 2 (16 Oct) is not.
    store.current = { remindersEnabled: true, remindersSince: oct(12, 15).toISOString() };

    now.value = oct(12, 16);
    expect(await sweeper.sweep()).toEqual({ queued: 0, skipped: 0, waiting: 0 });

    now.value = oct(16);
    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });
    expect(queuedSteps()).toEqual([['a', 2]]);
  });

  it('a step on the day reminders were switched on is still sent', async () => {
    store.people = [{ id: 'a' }];
    store.current = { remindersEnabled: true, remindersSince: oct(9, 9).toISOString() };

    expect(await sweeper.sweep()).toMatchObject({ queued: 1 });
  });

  it('skips paused, opted-out, inactive and no-phone customers, and CLEAR/NOT_DUE/NEEDS_VISIT ones', async () => {
    now.value = oct(16);
    store.people = [
      { id: 'late' },
      { id: 'paused', paused: true },
      { id: 'opted-out', optedOut: true },
      { id: 'inactive', active: false },
      { id: 'no-phone', phone: null },
      { id: 'blank-phone', phone: '  ' },
      { id: 'clear', entries: [invoice(1, '1000'), payment(2, '1000')] },
      { id: 'not-due', entries: [invoice(12, '1000')] },
      { id: 'needs-visit', entries: [invoice(1, '1000')] },
    ];
    // Needs a visit: invoiced long enough ago for the ladder to have ended (day 32).
    store.people[8]!.entries = [{ ...invoice(1, '1000'), createdAt: new Date(Date.UTC(2026, 8, 1, 5)) }];

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 0, waiting: 0 });
    expect(queuedSteps()).toEqual([['late', 2]]);
  });

  it('records a number that cannot be messaged as skipped, with the reason', async () => {
    store.people = [{ id: 'landline', phone: '042 35123456' }, { id: 'b' }];

    expect(await sweeper.sweep()).toEqual({ queued: 1, skipped: 1, waiting: 0 });
    expect(store.skipped[0]?.candidate.customerId).toBe('landline');
    expect(store.skipped[0]?.reason).toMatch(/landline/i);
  });

  it('starts a new ladder after a reset', async () => {
    // Paid half or more on 12 Oct, then bought again on 14 Oct: the clock restarts on the 14th.
    store.people = [{ id: 'a', entries: [invoice(1, '1000'), payment(12, '600'), invoice(14, '800')] }];
    store.keys.add('ladder:a:2026-10-01:1');
    store.keys.add('ladder:a:2026-10-01:2');
    now.value = oct(22);

    expect(await sweeper.sweep()).toMatchObject({ queued: 1 });
    expect(store.queued[0]?.step).toMatchObject({ step: 1, dedupeKey: 'ladder:a:2026-10-14:1' });
  });

  it('keys a resumed ladder apart from the main one', () => {
    const status = { clockDate: '2026-10-01', ladder: { kind: 'RESUMED' as const, resumeDate: '2026-11-05' } };

    expect(ladderDedupeKey('a', status, 2)).toBe('ladder:a:2026-10-01:r2026-11-05:2');
    expect(ladderDedupeKey('a', { clockDate: '2026-10-01', ladder: { kind: 'MAIN' } }, 2)).toBe('ladder:a:2026-10-01:2');
  });

  it('orders by overdue amount, biggest first, 100 at a time', async () => {
    store.people = Array.from({ length: 105 }, (_, index) => ({
      id: `c${String(index).padStart(3, '0')}`,
      entries: [invoice(1, String(1000 + index))],
    }));

    expect(await sweeper.sweep()).toEqual({ queued: 100, skipped: 0, waiting: 0 });
    expect(store.queued[0]?.candidate.customerId).toBe('c104');
    expect(store.queued[99]?.candidate.customerId).toBe('c005');

    expect(await sweeper.sweep()).toEqual({ queued: 5, skipped: 0, waiting: 0 });
    expect(store.queued.slice(100).map((item) => item.candidate.customerId)).toEqual(['c004', 'c003', 'c002', 'c001', 'c000']);
  });

  it('carries on past a customer that fails', async () => {
    store.failFor = 'b';
    store.people = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    expect(await sweeper.sweep()).toMatchObject({ queued: 2 });
    expect(queuedSteps().map(([id]) => id)).toEqual(['a', 'c']);
  });
});
