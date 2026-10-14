import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pino } from 'pino';
import { OutboxWorker, describeSendError } from '../../src/modules/whatsapp/worker.js';
import type { Sender } from '../../src/modules/whatsapp/worker.js';
import type { Message, OutboxStore } from '../../src/modules/whatsapp/outbox.js';
import { POLICY } from '../../src/modules/whatsapp/policy.js';

/**
 * The worker's decisions, one at a time, with no phone and no database.
 *
 * The store is an in-memory table and the connection a fake that answers as told.
 * Each case sets up one situation — evening, offline, cap reached, a number with no
 * WhatsApp, a send that throws — and checks the one thing the worker should do.
 * The clock is a variable, so "four seconds later" costs nothing.
 */

// Wednesday 14 Oct 2026, 12:00 in Karachi (07:00Z): inside the window, mid-shop-day.
const NOON = new Date('2026-10-14T07:00:00Z');
const EVENING = new Date('2026-10-14T16:00:00Z'); // 21:00 in Karachi
const NUMBER = '0300-1234567';

let counter = 0;
function message(overrides: Partial<Message> = {}): Message {
  counter += 1;
  return {
    id: `m${counter}`,
    kind: 'TEXT',
    status: 'QUEUED',
    toPhone: NUMBER,
    recipientName: 'Ali Traders',
    customerId: null,
    body: 'Hello from the shop',
    dedupeKey: null,
    attempts: 0,
    nextAttemptAt: new Date(NOON.getTime() - 1000),
    lockedAt: null,
    sentAt: null,
    waMessageId: null,
    reason: null,
    createdById: null,
    createdByName: null,
    createdAt: new Date(NOON.getTime() - 60_000),
    updatedAt: new Date(NOON.getTime() - 60_000),
    ...overrides,
  };
}

class MemoryStore implements OutboxStore {
  rows = new Map<string, Message>();
  numbers = new Map<string, { registered: boolean; jid: string | null; checkedAt: Date }>();
  sentToday = 0;
  zone = 'Asia/Karachi';
  stale = 0;

  add(...items: Message[]): void {
    for (const item of items) this.rows.set(item.id, item);
  }
  get(id: string): Message {
    return this.rows.get(id)!;
  }
  async claim(now: Date) {
    const next = [...this.rows.values()].find((row) => row.status === 'QUEUED' && row.nextAttemptAt <= now);
    if (!next) return null;
    next.status = 'SENDING';
    next.attempts += 1;
    return { ...next };
  }
  async markSent(id: string, waMessageId: string | null, now: Date) {
    Object.assign(this.get(id), { status: 'SENT', waMessageId, sentAt: now });
  }
  async markSkipped(id: string, reason: string) {
    Object.assign(this.get(id), { status: 'SKIPPED', reason });
  }
  async markRetry(id: string, reason: string, nextAttemptAt: Date) {
    Object.assign(this.get(id), { status: 'QUEUED', reason, nextAttemptAt });
  }
  async markFailed(id: string, reason: string) {
    Object.assign(this.get(id), { status: 'FAILED', reason });
  }
  async failStale() {
    return this.stale;
  }
  async sentBetween() {
    return this.sentToday;
  }
  async getNumber(phone: string) {
    return this.numbers.get(phone) ?? null;
  }
  async saveNumber(phone: string, registered: boolean, jid: string | null, now: Date) {
    this.numbers.set(phone, { registered, jid, checkedAt: now });
  }
  async timezone() {
    return this.zone;
  }
}

interface Rig {
  worker: OutboxWorker;
  store: MemoryStore;
  sender: { onWhatsApp: ReturnType<typeof vi.fn>; sendMessage: ReturnType<typeof vi.fn> };
  clock: { now: Date; advance(ms: number): void };
  connected: { value: boolean };
}

function rig(): Rig {
  const store = new MemoryStore();
  const sender = {
    onWhatsApp: vi.fn(async (digits: string) => [{ jid: `${digits}@s.whatsapp.net`, exists: true }]),
    sendMessage: vi.fn(async () => ({ key: { id: '3EB0ABCDEF' } })),
  };
  const connected = { value: true };
  const clock = {
    now: new Date(NOON),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
  };
  const worker = new OutboxWorker({
    store,
    connection: { isConnected: () => connected.value, requireConnected: () => sender as unknown as Sender },
    logger: pino({ level: 'silent' }) as never,
    now: () => clock.now,
    random: () => 0, // the shortest gap, so tests need not guess
  });
  return { worker, store, sender, clock, connected };
}

let r: Rig;
beforeEach(() => {
  r = rig();
});

describe('when it will not send', () => {
  it('does nothing while WhatsApp is not connected, and claims nothing', async () => {
    r.connected.value = false;
    const queued = message();
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('offline');

    expect(r.store.get(queued.id)).toMatchObject({ status: 'QUEUED', attempts: 0 });
    expect(r.sender.sendMessage).not.toHaveBeenCalled();
  });

  it('holds everything outside the sending window', async () => {
    r.clock.now = EVENING;
    const queued = message({ nextAttemptAt: new Date(EVENING.getTime() - 1000) });
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('closed');

    expect(r.store.get(queued.id).status).toBe('QUEUED');
    expect(r.sender.sendMessage).not.toHaveBeenCalled();
  });

  it('stops for the day once the cap is reached', async () => {
    r.store.sentToday = POLICY.dailyCap;
    r.store.add(message());

    expect(await r.worker.tick()).toBe('capped');
    expect(r.sender.sendMessage).not.toHaveBeenCalled();
  });

  it('still sends the one message before the cap', async () => {
    r.store.sentToday = POLICY.dailyCap - 1;
    r.store.add(message());

    expect(await r.worker.tick()).toBe('sent');
  });

  it('is idle when nothing is due', async () => {
    r.store.add(message({ nextAttemptAt: new Date(NOON.getTime() + 60_000) }));

    expect(await r.worker.tick()).toBe('idle');
  });

  it('leaves a message alone until its retry time', async () => {
    const waiting = message({ attempts: 1, nextAttemptAt: new Date(NOON.getTime() + 30_000) });
    r.store.add(waiting);

    expect(await r.worker.tick()).toBe('idle');
    r.clock.advance(31_000);
    expect(await r.worker.tick()).toBe('sent');
  });
});

describe('sending', () => {
  it('sends the text to the address WhatsApp gave and records the result', async () => {
    const queued = message();
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('sent');

    expect(r.sender.onWhatsApp).toHaveBeenCalledWith('923001234567');
    expect(r.sender.sendMessage).toHaveBeenCalledWith('923001234567@s.whatsapp.net', { text: 'Hello from the shop' });
    expect(r.store.get(queued.id)).toMatchObject({ status: 'SENT', waMessageId: '3EB0ABCDEF', sentAt: NOON });
  });

  it('sends one message per pass, then pauses', async () => {
    r.store.add(message(), message());

    expect(await r.worker.tick()).toBe('sent');
    expect(await r.worker.tick()).toBe('paced');
    expect(r.sender.sendMessage).toHaveBeenCalledOnce();
  });

  it('lets the next one go once the pause is over', async () => {
    r.store.add(message(), message());
    await r.worker.tick();

    r.clock.advance(POLICY.gapMinMs - 1);
    expect(await r.worker.tick()).toBe('paced');
    r.clock.advance(1);
    expect(await r.worker.tick()).toBe('sent');
    expect(r.sender.sendMessage).toHaveBeenCalledTimes(2);
  });

});

describe('numbers that cannot be messaged', () => {
  it('skips a number that is not a valid mobile, without asking WhatsApp', async () => {
    const bad = message({ toPhone: '042 35123456' });
    r.store.add(bad);

    expect(await r.worker.tick()).toBe('skipped');

    expect(r.store.get(bad.id)).toMatchObject({ status: 'SKIPPED' });
    expect(r.store.get(bad.id).reason).toMatch(/landline/i);
    expect(r.sender.onWhatsApp).not.toHaveBeenCalled();
  });

  it('does not pause after skipping a bad number — nothing went to WhatsApp', async () => {
    r.store.add(message({ toPhone: 'abc' }), message());

    expect(await r.worker.tick()).toBe('skipped');
    expect(await r.worker.tick()).toBe('sent');
  });

  it('skips a number that is not on WhatsApp, and remembers that', async () => {
    r.sender.onWhatsApp.mockResolvedValue([{ jid: '923001234567@s.whatsapp.net', exists: false }]);
    const queued = message();
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('skipped');

    expect(r.store.get(queued.id)).toMatchObject({ status: 'SKIPPED', reason: 'This number is not on WhatsApp.' });
    expect(r.store.numbers.get('923001234567')).toMatchObject({ registered: false });
    expect(r.sender.sendMessage).not.toHaveBeenCalled();
  });

  it('treats an empty answer from WhatsApp as not registered', async () => {
    r.sender.onWhatsApp.mockResolvedValue([]);
    r.store.add(message());

    expect(await r.worker.tick()).toBe('skipped');
  });

  it('does not conclude "no WhatsApp" from WhatsApp not answering at all', async () => {
    r.sender.onWhatsApp.mockResolvedValue(undefined);
    const queued = message();
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('retry');

    expect(r.store.get(queued.id).status).toBe('QUEUED');
    expect(r.store.numbers.size).toBe(0);
  });

  it('skips a message with no text', async () => {
    const empty = message({ body: '   ' });
    r.store.add(empty);

    expect(await r.worker.tick()).toBe('skipped');
    expect(r.sender.onWhatsApp).not.toHaveBeenCalled();
  });
});

describe('remembering who has WhatsApp', () => {
  it('asks once, then trusts the answer', async () => {
    r.store.add(message(), message());

    await r.worker.tick();
    r.clock.advance(POLICY.gapMaxMs);
    await r.worker.tick();

    expect(r.sender.onWhatsApp).toHaveBeenCalledOnce();
    expect(r.sender.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('uses the address it was given when it checked, not one it made up', async () => {
    r.store.numbers.set('923001234567', { registered: true, jid: '923001234567:5@s.whatsapp.net', checkedAt: NOON });
    r.store.add(message());

    await r.worker.tick();

    expect(r.sender.sendMessage).toHaveBeenCalledWith('923001234567:5@s.whatsapp.net', expect.anything());
  });

  it('asks again once a “yes” is a month old', async () => {
    const old = new Date(NOON.getTime() - POLICY.registeredTtlMs - 1000);
    r.store.numbers.set('923001234567', { registered: true, jid: null, checkedAt: old });
    r.store.add(message());

    await r.worker.tick();

    expect(r.sender.onWhatsApp).toHaveBeenCalledOnce();
  });

  it('asks again sooner after a “no”, since people install WhatsApp', async () => {
    const aWeekAgo = new Date(NOON.getTime() - POLICY.unregisteredTtlMs - 1000);
    r.store.numbers.set('923001234567', { registered: false, jid: null, checkedAt: aWeekAgo });
    r.store.add(message());

    expect(await r.worker.tick()).toBe('sent');
    expect(r.sender.onWhatsApp).toHaveBeenCalledOnce();
  });

  it('still trusts a recent “no” and does not ask', async () => {
    r.store.numbers.set('923001234567', { registered: false, jid: null, checkedAt: NOON });
    r.store.add(message());

    expect(await r.worker.tick()).toBe('skipped');
    expect(r.sender.onWhatsApp).not.toHaveBeenCalled();
  });
});

describe('when sending goes wrong', () => {
  it('puts the message back for another try, a minute later, with a reason', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('Connection Closed'));
    const queued = message();
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('retry');

    const row = r.store.get(queued.id);
    expect(row.status).toBe('QUEUED');
    expect(row.nextAttemptAt).toEqual(new Date(NOON.getTime() + 60_000));
    expect(row.reason).toMatch(/not connected/i);
  });

  it('backs off further before the third try', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('boom'));
    const queued = message({ attempts: 1 });
    r.store.add(queued);

    await r.worker.tick();

    expect(r.store.get(queued.id).nextAttemptAt).toEqual(new Date(NOON.getTime() + 5 * 60_000));
  });

  it('gives up after the last try and says it failed', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('boom'));
    const queued = message({ attempts: POLICY.maxAttempts - 1 });
    r.store.add(queued);

    expect(await r.worker.tick()).toBe('failed');

    expect(r.store.get(queued.id)).toMatchObject({ status: 'FAILED', reason: 'WhatsApp could not send the message.' });
  });

  it('runs through all its tries over time, then stops', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('boom'));
    const queued = message();
    r.store.add(queued);

    const outcomes: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      outcomes.push(await r.worker.tick());
      r.clock.advance(6 * 60_000);
    }

    expect(outcomes.slice(0, 3)).toEqual(['retry', 'retry', 'failed']);
    expect(outcomes.slice(3)).toEqual(['idle', 'idle', 'idle']);
    expect(r.sender.sendMessage).toHaveBeenCalledTimes(3);
    expect(r.store.get(queued.id).status).toBe('FAILED');
  });

  it('slows down after a failure too, instead of hammering a struggling connection', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('boom'));
    r.store.add(message(), message());

    await r.worker.tick();

    expect(await r.worker.tick()).toBe('paced');
  });

  it('survives the connection dropping between the check and the send', async () => {
    const dying = {
      isConnected: () => true,
      requireConnected: () => {
        throw new Error('WhatsApp is not connected.');
      },
    };
    const store = new MemoryStore();
    const worker = new OutboxWorker({
      store,
      connection: dying,
      logger: pino({ level: 'silent' }) as never,
      now: () => NOON,
      random: () => 0,
    });
    const queued = message();
    store.add(queued);

    expect(await worker.tick()).toBe('retry');
    expect(store.get(queued.id).reason).toMatch(/not connected/i);
  });
});

describe('after a crash', () => {
  it('carries on sending once interrupted messages have been dealt with', async () => {
    r.store.stale = 2;
    r.store.add(message());

    await expect(r.worker.tick()).resolves.toBe('sent');
  });
});

describe('what a person is told when sending fails', () => {
  it.each([
    [new Error('Connection Closed'), 'WhatsApp was not connected.'],
    [new Error('WhatsApp is not connected.'), 'WhatsApp was not connected.'],
    [new Error('Timed Out'), 'WhatsApp did not answer in time.'],
    [new Error('WhatsApp did not answer the number check.'), 'WhatsApp did not answer in time.'],
    [new Error('something with a stack and an internal detail'), 'WhatsApp could not send the message.'],
    ['a string', 'WhatsApp could not send the message.'],
  ])('describes %j as %j', (error, expected) => {
    expect(describeSendError(error)).toBe(expected);
  });

  it('never puts the raw error in the message', async () => {
    r.sender.sendMessage.mockRejectedValue(new Error('ECONNRESET at 10.0.0.1:443 secret-token'));
    const queued = message();
    r.store.add(queued);

    await r.worker.tick();

    expect(r.store.get(queued.id).reason).not.toMatch(/ECONNRESET|secret|10\.0/);
  });
});
