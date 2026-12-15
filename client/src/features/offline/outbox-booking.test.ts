import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import type { BookingDetail, CreateBookingPayload } from '@/features/bookings/bookings.api';
import { createMemoryStore } from './outbox-store';
import { configureOutbox, outboxSnapshot, queueBooking, syncOutbox } from './outbox';

const BOOKER = { id: 'b1', name: 'Bilal' };
const TAKEN = new Date('2026-12-14T05:00:00.000Z');

let sent: CreateBookingPayload[];
let answer: (payload: CreateBookingPayload) => Promise<BookingDetail>;

const accepted = async (payload: CreateBookingPayload) =>
  ({ id: `bk-${payload.clientRequestId}`, number: 'BK-000001' }) as unknown as BookingDetail;

const queue = (id: string) =>
  queueBooking({
    payload: {
      clientRequestId: id,
      customerId: 'c1',
      items: [{ productId: 'p1', quantity: '2', unitPrice: '100' }],
      discount: '0',
      notes: null,
    },
    summary: { customerName: 'Ali Traders', total: '200.00', lines: 1 },
    user: BOOKER,
    now: TAKEN,
  });

const only = () => outboxSnapshot()[0];

beforeEach(() => {
  sent = [];
  answer = accepted;
  configureOutbox({
    store: createMemoryStore(),
    now: () => TAKEN,
    send: async () => {
      throw new Error('An order must never be posted as a sale.');
    },
    sendBooking: async (payload) => {
      sent.push(payload);
      return answer(payload);
    },
  });
});

describe('an order saved on the phone', () => {
  it('is sent as an order, dated when it was taken, and only once', async () => {
    await queue('r1');
    await syncOutbox(BOOKER.id, { force: true });
    await syncOutbox(BOOKER.id, { force: true });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ clientRequestId: 'r1', bookedAt: TAKEN.toISOString() });
    expect(only()).toMatchObject({ status: 'synced', invoiceNumber: 'BK-000001' });
  });

  it('waits and goes again with the same id when the line drops', async () => {
    answer = async () => {
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server.');
    };
    await queue('r1');
    await syncOutbox(BOOKER.id, { force: true });
    expect(only()?.status).toBe('waiting');

    answer = accepted;
    await syncOutbox(BOOKER.id, { force: true });
    expect(sent.map((payload) => payload.clientRequestId)).toEqual(['r1', 'r1']);
    expect(only()?.status).toBe('synced');
  });

  it('is kept with the reason when the office server refuses it', async () => {
    answer = async () => {
      throw new ApiError(422, 'UNPROCESSABLE', 'That customer is not on your route.');
    };
    await queue('r1');
    await syncOutbox(BOOKER.id, { force: true });

    expect(only()).toMatchObject({ status: 'attention', lastError: 'That customer is not on your route.' });
  });

  it('is never sent from another person’s sign-in', async () => {
    await queue('r1');
    await syncOutbox('u2', { force: true });

    expect(sent).toHaveLength(0);
    expect(only()?.status).toBe('waiting');
  });
});
