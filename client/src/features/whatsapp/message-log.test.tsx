import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { MessageLog } from './message-log';
import { SendMessageCard } from './send-message-card';
import type { MessagesSummary, WhatsAppMessage } from './whatsapp.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const message = (overrides: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'TEXT',
  summary: 'Your order is ready',
  automatic: false,
  status: 'SENT',
  recipientName: 'Ali Traders',
  customerId: null,
  phone: '+92 300 1234567',
  body: 'Your order is ready',
  attempts: 1,
  reason: null,
  reminderStep: null,
  createdByName: 'Owner',
  createdAt: '2026-10-14T05:00:00.000Z',
  sentAt: '2026-10-14T05:01:00.000Z',
  nextAttemptAt: null,
  ...overrides,
});

const page = (rows: WhatsAppMessage[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 10, pageCount: 1 } },
});

const summary = (overrides: Partial<MessagesSummary> = {}): MessagesSummary => ({
  sentToday: 12,
  queued: 3,
  failed: 1,
  dailyCap: 200,
  windowOpen: true,
  windowStartHour: 9,
  windowEndHour: 20,
  timezone: 'Asia/Karachi',
  nextWindowOpensAt: null,
  ...overrides,
});

const BASE = { 'GET /api/auth/me': dataResponse(admin) };
const SUMMARY = { 'GET /api/whatsapp/messages/summary': dataResponse(summary()) };
const made = (key: string) => stub?.calls.some((call) => call.key === key) ?? false;

const FAILED_ID = 'a0000000-0000-4000-8000-000000000001';
const WAITING_ID = 'a0000000-0000-4000-8000-000000000002';

describe('MessageLog', () => {
  it('shows what each message was, to whom, and how it went', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message(),
        message({
          id: '22222222-2222-4222-8222-222222222222',
          status: 'SKIPPED',
          recipientName: null,
          phone: '+92 321 7654321',
          body: 'Reminder',
          summary: 'Reminder',
          reason: 'This number is not on WhatsApp.',
          sentAt: null,
        }),
      ]),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    const sent = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(sent).getByText('Sent')).toBeInTheDocument();
    expect(within(sent).getByText('Your order is ready')).toBeInTheDocument();

    const skipped = screen.getByText('Reminder').closest('tr') as HTMLElement;
    expect(within(skipped).getByText('Skipped')).toBeInTheDocument();
    expect(within(skipped).getByText('This number is not on WhatsApp.')).toBeInTheDocument();
  });

  it('says which messages were sent by the system rather than a person', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message({ id: 'b0000000-0000-4000-8000-000000000001', kind: 'INVOICE', summary: 'Invoice NT-000001', automatic: true, recipientName: 'Auto Co' }),
        message({ id: 'b0000000-0000-4000-8000-000000000002', recipientName: 'Typed Co' }),
      ]),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    const auto = (await screen.findByText('Auto Co')).closest('tr') as HTMLElement;
    expect(within(auto).getByText('Sent automatically')).toBeInTheDocument();
    const typed = screen.getByText('Typed Co').closest('tr') as HTMLElement;
    expect(within(typed).queryByText('Sent automatically')).not.toBeInTheDocument();
  });

  it('labels a ladder reminder with its step, as the server words it', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message({
          id: 'c0000000-0000-4000-8000-000000000001',
          kind: 'REMINDER',
          summary: 'Reminder 2 of 6',
          reminderStep: 2,
          automatic: true,
          recipientName: 'Late Co',
        }),
      ]),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    const row = (await screen.findByText('Late Co')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Reminder 2 of 6')).toBeInTheDocument();
    expect(within(row).getByText('Sent automatically')).toBeInTheDocument();
  });

  it('shows today’s count against the cap, and the sending hours', async () => {
    stub = stubFetch({ ...BASE, ...SUMMARY, 'GET /api/whatsapp/messages': page([message()]) });
    renderWithProviders(<MessageLog />, { user: admin });

    expect(await screen.findByText('12 / 200')).toBeInTheDocument();
    expect(screen.getByText('9 am – 8 pm')).toBeInTheDocument();
    expect(screen.getByText('Open now')).toBeInTheDocument();
  });

  it('says when the window opens if it is closed', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/messages/summary': dataResponse(
        summary({ windowOpen: false, nextWindowOpensAt: '2026-10-15T04:00:00.000Z' }),
      ),
      'GET /api/whatsapp/messages': page([]),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    expect(await screen.findByText(/closed — opens/i)).toBeInTheDocument();
  });

  it('offers to try again only where it can help, and cancel only where it can still be stopped', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message({ id: FAILED_ID, status: 'FAILED', recipientName: 'Failed Co', reason: 'x', sentAt: null }),
        message({
          id: WAITING_ID,
          status: 'QUEUED',
          recipientName: 'Waiting Co',
          sentAt: null,
          nextAttemptAt: '2026-10-14T06:00:00.000Z',
        }),
        message({ id: 'a0000000-0000-4000-8000-000000000003', status: 'SENT', recipientName: 'Done Co' }),
      ]),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    await screen.findByText('Failed Co');
    expect(screen.getByRole('button', { name: /try again: message to failed co/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /cancel: message to waiting co/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /done co/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again: message to waiting co/i })).not.toBeInTheDocument();
  });

  it('retries a failed message and cancels a waiting one', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message({ id: FAILED_ID, status: 'FAILED', recipientName: 'Failed Co', sentAt: null }),
        message({ id: WAITING_ID, status: 'QUEUED', recipientName: 'Waiting Co', sentAt: null }),
      ]),
      [`POST /api/whatsapp/messages/${FAILED_ID}/retry`]: dataResponse(message({ id: FAILED_ID, status: 'QUEUED' })),
      [`POST /api/whatsapp/messages/${WAITING_ID}/cancel`]: dataResponse(message({ id: WAITING_ID, status: 'CANCELLED' })),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /try again: message to failed co/i }));
    await waitFor(() => expect(made(`POST /api/whatsapp/messages/${FAILED_ID}/retry`)).toBe(true));

    await userEvent.click(await screen.findByRole('button', { name: /cancel: message to waiting co/i }));
    await waitFor(() => expect(made(`POST /api/whatsapp/messages/${WAITING_ID}/cancel`)).toBe(true));
  });

  it('shows the server’s reason when an action is refused', async () => {
    stub = stubFetch({
      ...BASE,
      ...SUMMARY,
      'GET /api/whatsapp/messages': page([
        message({ id: FAILED_ID, status: 'FAILED', recipientName: 'Failed Co', sentAt: null }),
      ]),
      [`POST /api/whatsapp/messages/${FAILED_ID}/retry`]: errorResponse(
        422,
        'UNPROCESSABLE',
        'That message has just changed. Refresh and try again.',
      ),
    });
    renderWithProviders(<MessageLog />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /try again: message to failed co/i }));

    expect(await screen.findByText(/has just changed/i)).toBeInTheDocument();
  });

  it('filters by status through the server', async () => {
    stub = stubFetch({ ...BASE, ...SUMMARY, 'GET /api/whatsapp/messages': page([message()]) });
    renderWithProviders(<MessageLog />, { user: admin });
    await screen.findByText('Ali Traders');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: /filter by status/i }), 'FAILED');

    await waitFor(() => expect(stub?.calls.some((call) => call.url.includes('status=FAILED'))).toBe(true));
  });

  it('says so when there is nothing yet', async () => {
    stub = stubFetch({ ...BASE, ...SUMMARY, 'GET /api/whatsapp/messages': page([]) });
    renderWithProviders(<MessageLog />, { user: admin });

    expect(await screen.findByText('No messages yet')).toBeInTheDocument();
  });
});

describe('SendMessageCard', () => {
  it('queues the message and confirms it, then clears the form', async () => {
    stub = stubFetch({
      ...BASE,
      'POST /api/whatsapp/messages': dataResponse(message({ status: 'QUEUED', sentAt: null }), 201),
    });
    renderWithProviders(<SendMessageCard />, { user: admin });

    await userEvent.type(screen.getByLabelText(/phone number/i), '0300 1234567');
    await userEvent.type(screen.getByLabelText(/^message/i), '  Your order is ready ');
    await userEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(await screen.findByText(/queued for \+92 300 1234567/i)).toBeInTheDocument();
    const post = stub.calls.find((call) => call.key === 'POST /api/whatsapp/messages');
    expect(post?.body).toEqual({ phone: '0300 1234567', body: 'Your order is ready' });
    expect(screen.getByLabelText(/phone number/i)).toHaveValue('');
    expect(screen.getByLabelText(/^message/i)).toHaveValue('');
  });

  it('will not send an empty form, and says what is missing', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SendMessageCard />, { user: admin });

    await userEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(await screen.findByText(/enter the customer’s phone number/i)).toBeInTheDocument();
    expect(screen.getByText(/write a message to send/i)).toBeInTheDocument();
    expect(made('POST /api/whatsapp/messages')).toBe(false);
  });

  it('shows the server’s complaint against the phone box', async () => {
    stub = stubFetch({
      ...BASE,
      'POST /api/whatsapp/messages': errorResponse(
        422,
        'UNPROCESSABLE',
        'This looks like a landline, which is not on WhatsApp.',
        { phone: ['This looks like a landline, which is not on WhatsApp.'] },
      ),
    });
    renderWithProviders(<SendMessageCard />, { user: admin });

    await userEvent.type(screen.getByLabelText(/phone number/i), '042 35123456');
    await userEvent.type(screen.getByLabelText(/^message/i), 'Hello');
    await userEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(await screen.findByText(/landline/i)).toBeInTheDocument();
    expect(screen.queryByText(/queued for/i)).not.toBeInTheDocument();
  });

  it('counts the characters against the limit', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SendMessageCard />, { user: admin });

    await userEvent.type(screen.getByLabelText(/^message/i), 'Hello');

    expect(screen.getByText('5 / 1000')).toBeInTheDocument();
  });
});
