import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import type { CreateInvoicePayload, CreateInvoiceResult } from '@/features/invoices/invoices.api';
import { createMemoryStore } from './outbox-store';
import type { OutboxSale, OutboxStore } from './outbox-store';
import {
  configureOutbox,
  discardSale,
  loadOutbox,
  outboxSnapshot,
  pendingCount,
  queueSale,
  retrySale,
  syncOutbox,
} from './outbox';

const SARA = { id: 'u1', name: 'Sara' };
const IMRAN = { id: 'u2', name: 'Imran' };

let clock = new Date('2026-10-29T10:00:00.000Z');
let store: OutboxStore;
let sent: CreateInvoicePayload[];
let answer: (payload: CreateInvoicePayload, attempt: number) => Promise<CreateInvoiceResult>;
let invoiceNumber = 100;

const posted = (payload: CreateInvoicePayload): CreateInvoiceResult =>
  ({
    invoice: { id: `inv-${payload.clientRequestId}`, invoiceNumber: `NT-000${(invoiceNumber += 1)}` },
    credit: {},
    replayed: false,
  }) as unknown as CreateInvoiceResult;

function payload(id: string, extra: Partial<CreateInvoicePayload> = {}): CreateInvoicePayload {
  return {
    customerId: 'c1',
    items: [{ productId: 'p1', quantity: '2', unitPrice: '100' }],
    discount: '0',
    paidAmount: '0',
    notes: null,
    clientRequestId: id,
    ...extra,
  };
}

async function queue(id: string, user = SARA, minutesLater = 0) {
  return queueSale({
    payload: payload(id),
    summary: { customerName: 'Ali Traders', total: '200', lines: 1 },
    user,
    now: new Date(clock.getTime() + minutesLater * 60_000),
  });
}

const statusOf = (id: string) => outboxSnapshot().find((sale) => sale.clientRequestId === id)?.status;

beforeEach(() => {
  clock = new Date('2026-10-29T10:00:00.000Z');
  store = createMemoryStore();
  sent = [];
  answer = async (body) => posted(body);
  configureOutbox({
    store,
    now: () => clock,
    send: async (body) => {
      sent.push(body);
      return answer(body, sent.length);
    },
  });
});

describe('saving a sale offline', () => {
  it('numbers it on this device and dates it when it was made, not when it is sent', async () => {
    const first = await queue('a');
    const second = await queue('b', SARA, 5);

    expect(first.localNumber).toBe('OFF-0001');
    expect(second.localNumber).toBe('OFF-0002');
    expect((first.payload as CreateInvoicePayload).date).toBe('2026-10-29T10:00:00.000Z');
    expect(first.status).toBe('waiting');
    expect(pendingCount(outboxSnapshot(), SARA.id)).toBe(2);
  });

  it('refuses a sale with no request id, which could not be sent safely more than once', async () => {
    await expect(
      queueSale({ payload: payload(''), summary: { customerName: 'x', total: '0', lines: 1 }, user: SARA }),
    ).rejects.toThrow(/request id/);
  });
});

describe('syncing', () => {
  it('sends waiting sales oldest first and records the invoice number each was given', async () => {
    await queue('later', SARA, 10);
    await queue('earlier', SARA, 0);
    clock = new Date('2026-10-29T12:00:00.000Z');

    const result = await syncOutbox(SARA.id);

    expect(sent.map((body) => body.clientRequestId)).toEqual(['earlier', 'later']);
    expect(result.synced.map((sale) => sale.invoiceNumber)).toEqual(['NT-000101', 'NT-000102']);
    expect(statusOf('earlier')).toBe('synced');
    // The date that travels is the moment of sale, two hours before the sync.
    expect(sent[0]?.date).toBe('2026-10-29T10:00:00.000Z');
  });

  it('keeps a sale waiting when the server cannot be reached, and stops instead of trying the rest', async () => {
    await queue('a');
    await queue('b', SARA, 1);
    answer = async () => {
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server.');
    };

    const result = await syncOutbox(SARA.id);

    expect(sent).toHaveLength(1);
    expect(result).toMatchObject({ unreachable: true, waiting: 2, synced: [], attention: [] });
    expect(statusOf('a')).toBe('waiting');
    const a = outboxSnapshot().find((sale) => sale.clientRequestId === 'a') as OutboxSale;
    expect(a.attempts).toBe(1);
    expect(a.nextAttemptAt).toBe('2026-10-29T10:00:05.000Z');
  });

  it('waits out the back-off on a routine sync, but not when forced (back online, or "Sync now")', async () => {
    await queue('a');
    answer = async () => {
      throw new ApiError(503, 'UNAVAILABLE', 'Down for maintenance.');
    };
    await syncOutbox(SARA.id);
    answer = async (body) => posted(body);

    await syncOutbox(SARA.id);
    expect(sent).toHaveLength(1);

    await syncOutbox(SARA.id, { force: true });
    expect(sent).toHaveLength(2);
    expect(statusOf('a')).toBe('synced');
  });

  it('sends the same request id on every attempt, so a sale whose answer was lost is not posted twice', async () => {
    await queue('a');
    answer = async (_body, attempt) => {
      if (attempt === 1) throw new ApiError(0, 'NETWORK_ERROR', 'Timed out.');
      return posted(_body);
    };

    await syncOutbox(SARA.id, { force: true });
    await syncOutbox(SARA.id, { force: true });

    expect(sent.map((body) => body.clientRequestId)).toEqual(['a', 'a']);
    expect(statusOf('a')).toBe('synced');
  });

  it('sets a refused sale aside for a person and carries on with the next', async () => {
    await queue('short');
    await queue('fine', SARA, 1);
    answer = async (body) => {
      if (body.clientRequestId === 'short') {
        throw new ApiError(409, 'INSUFFICIENT_STOCK', 'Not enough stock.', { items: ['Only 1 bag of Rice 5kg left.'] });
      }
      return posted(body);
    };

    const result = await syncOutbox(SARA.id);

    expect(result.attention).toHaveLength(1);
    expect(result.synced).toHaveLength(1);
    expect(statusOf('short')).toBe('attention');
    expect(result.attention[0]?.lastError).toBe('Not enough stock. Only 1 bag of Rice 5kg left.');
    // Set aside means set aside: a routine sync does not keep resending it.
    await syncOutbox(SARA.id, { force: true });
    expect(sent.filter((body) => body.clientRequestId === 'short')).toHaveLength(1);
  });

  it('outbox: a sync refused with fieldErrors.bankAccountId is kept as needing attention', async () => {
    // A bank sale rung up offline, on an account that was deactivated before it synced.
    await queueSale({
      payload: payload('bank', { paidAmount: '200', paymentMethod: 'Bank', bankAccountId: 'acc-closed' }),
      summary: { customerName: 'Ali Traders', total: '200', lines: 1 },
      user: SARA,
      now: clock,
    });
    await queue('fine', SARA, 1);
    answer = async (body) => {
      if (body.bankAccountId) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', {
          bankAccountId: ['Choose an active bank account.'],
        });
      }
      return posted(body);
    };

    const result = await syncOutbox(SARA.id);

    // The account travelled with the sale, exactly as it was chosen.
    expect(sent[0]).toMatchObject({ clientRequestId: 'bank', paymentMethod: 'Bank', bankAccountId: 'acc-closed' });

    // Set aside for a person, with the server's reason, not dropped and not retried on its own.
    expect(statusOf('bank')).toBe('attention');
    expect(result.attention.map((sale) => sale.clientRequestId)).toEqual(['bank']);
    expect(result.attention[0]?.lastError).toBe('Check the highlighted fields. Choose an active bank account.');
    expect(outboxSnapshot().find((sale) => sale.clientRequestId === 'bank')?.payload).toMatchObject({ bankAccountId: 'acc-closed' });
    await syncOutbox(SARA.id, { force: true });
    expect(sent.filter((body) => body.clientRequestId === 'bank')).toHaveLength(1);

    // The sale behind it still went through.
    expect(statusOf('fine')).toBe('synced');
  });

  it('stops and asks for sign-in when the session has ended, keeping the sale', async () => {
    await queue('a');
    answer = async () => {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Your session has ended.');
    };

    const result = await syncOutbox(SARA.id);

    expect(result.needsSignIn).toBe(true);
    expect(statusOf('a')).toBe('waiting');
  });

  it('sends a sale dated by a fast device clock again without the date, rather than never', async () => {
    await queue('a');
    answer = async (body) => {
      if (body.date) throw new ApiError(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', { date: ['The invoice date cannot be in the future.'] });
      return posted(body);
    };

    await syncOutbox(SARA.id);

    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toHaveProperty('date');
    expect(statusOf('a')).toBe('synced');
  });

  it("sends only the signed-in person's sales: the server records a sale against whoever sends it", async () => {
    await queue('saras', SARA);
    await queue('imrans', IMRAN, 1);

    await syncOutbox(SARA.id);

    expect(sent.map((body) => body.clientRequestId)).toEqual(['saras']);
    expect(statusOf('imrans')).toBe('waiting');
  });

  it('shares one run between callers instead of sending the same sales twice at once', async () => {
    await queue('a');
    let release!: () => void;
    answer = (body) =>
      new Promise((resolve) => {
        release = () => resolve(posted(body));
      });

    const first = syncOutbox(SARA.id);
    const second = syncOutbox(SARA.id);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    release();

    expect(await first).toBe(await second);
    expect(sent).toHaveLength(1);
  });
});

describe('looking after the queue', () => {
  it('puts a sale caught mid-send back to waiting, and forgets synced sales after a few days', async () => {
    await store.put({ ...(await queue('mid-send')), status: 'sending' });
    await store.put({ ...(await queue('old', SARA, 1)), status: 'synced', syncedAt: '2026-10-20T10:00:00.000Z' });
    await store.put({ ...(await queue('recent', SARA, 2)), status: 'synced', syncedAt: '2026-10-29T09:00:00.000Z' });

    await loadOutbox();

    expect(statusOf('mid-send')).toBe('waiting');
    expect(statusOf('old')).toBeUndefined();
    expect(statusOf('recent')).toBe('synced');
  });

  it('can retry or discard a set-aside sale, but never discard one that became an invoice', async () => {
    await store.put({ ...(await queue('refused')), status: 'attention', lastError: 'Not enough stock.' });
    await store.put({ ...(await queue('done', SARA, 1)), status: 'synced', syncedAt: clock.toISOString() });

    await retrySale('refused');
    expect(statusOf('refused')).toBe('waiting');

    await discardSale('refused');
    await discardSale('done');
    expect(statusOf('refused')).toBeUndefined();
    expect(statusOf('done')).toBe('synced');
  });
});
