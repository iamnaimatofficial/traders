import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { WhatsAppPanel } from './whatsapp-panel';
import { statusRefetchInterval } from './whatsapp.api';
import type { WhatsAppSettings, WhatsAppStatus } from './whatsapp.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const status = (overrides: Partial<WhatsAppStatus> = {}): WhatsAppStatus => ({
  enabled: true,
  state: 'NOT_LINKED',
  qr: null,
  phone: null,
  connectedAt: null,
  message: null,
  retryInSeconds: null,
  ...overrides,
});

const emptyPage = { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } } };
const summary = {
  sentToday: 0,
  queued: 0,
  failed: 0,
  dailyCap: 200,
  windowOpen: true,
  windowStartHour: 9,
  windowEndHour: 20,
  timezone: 'Asia/Karachi',
  nextWindowOpensAt: null,
};

const SETTINGS: WhatsAppSettings = {
  autoSendInvoices: false,
  autoSendInvoicesSince: null,
  remindersEnabled: false,
  remindersSince: null,
  autoSendThankYou: false,
  autoSendThankYouSince: null,
  messageLanguage: 'ROMAN_URDU',
  senderName: null,
  sendPictures: true,
};

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/whatsapp/messages': emptyPage,
  'GET /api/whatsapp/messages/summary': dataResponse(summary),
  'GET /api/whatsapp/settings': dataResponse(SETTINGS),
};

const made = (key: string) => stub?.calls.some((call) => call.key === key) ?? false;

describe('WhatsAppPanel', () => {
  it('invites a first link when no account is connected', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(status()) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText('Not linked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /link whatsapp/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /disconnect/i })).not.toBeInTheDocument();
  });

  it('asks the server to start linking, and shows the QR it gets back', async () => {
    const waiting = status({ state: 'WAITING_FOR_SCAN', qr: 'data:image/png;base64,AAAA' });
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status()),
      'POST /api/whatsapp/link': dataResponse(waiting),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /link whatsapp/i }));

    const image = await screen.findByRole('img', { name: /whatsapp qr code/i });
    expect(image).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    expect(screen.getByText(/linked devices/i)).toBeInTheDocument();
    expect(screen.getByText('Waiting for scan')).toBeInTheDocument();
    // Linking replaces the button; there is nothing to press while scanning.
    expect(screen.queryByRole('button', { name: /link whatsapp/i })).not.toBeInTheDocument();
  });

  it('says so while the code is still being fetched', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'WAITING_FOR_SCAN', qr: null })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/getting a code/i)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /qr code/i })).not.toBeInTheDocument();
  });

  it('shows who is connected, since when, and offers to disconnect', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(
        status({ state: 'CONNECTED', phone: '+92 ••••••4567', connectedAt: '2026-10-14T05:00:00.000Z' }),
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText('+92 ••••••4567')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/connected since/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link/i })).not.toBeInTheDocument();
  });

  it('confirms before disconnecting, and sends the request only once confirmed', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'CONNECTED', phone: '+92 ••••••4567' })),
      'POST /api/whatsapp/disconnect': { status: 204 },
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /^disconnect$/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/no messages can be sent/i)).toBeInTheDocument();
    expect(made('POST /api/whatsapp/disconnect')).toBe(false);

    await userEvent.click(within(dialog).getByRole('button', { name: /^disconnect$/i }));

    await waitFor(() => expect(made('POST /api/whatsapp/disconnect')).toBe(true));
  });

  it('leaves the account connected when the confirmation is declined', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'CONNECTED', phone: '+92 ••••••4567' })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /^disconnect$/i }));
    await userEvent.click(await screen.findByRole('button', { name: /stay connected/i }));

    expect(made('POST /api/whatsapp/disconnect')).toBe(false);
  });

  it('tells the owner when the phone removed the link, and offers to link again', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(
        status({ state: 'LOGGED_OUT', message: 'WhatsApp was unlinked from the phone. Link it again to keep sending.' }),
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/unlinked from the phone/i)).toBeInTheDocument();
    expect(screen.getByText('Unlinked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /link again/i })).toBeInTheDocument();
  });

  it('shows when the next attempt is while reconnecting, without offering to re-link', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(
        status({
          state: 'RECONNECTING',
          phone: '+92 ••••••4567',
          retryInSeconds: 8,
          message: 'The connection to WhatsApp was lost. Retrying automatically.',
        }),
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/trying again in 8 seconds/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link/i })).not.toBeInTheDocument();
  });

  it('explains a takeover and does not offer a link that would fight the other device', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(
        status({ state: 'REPLACED', message: 'Another device took over this WhatsApp session.' }),
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/took over this whatsapp session/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link/i })).not.toBeInTheDocument();
  });

  it('shows the server’s reason when linking fails', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status()),
      'POST /api/whatsapp/link': errorResponse(409, 'CONFLICT', 'WhatsApp is switched off on this server.'),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /link whatsapp/i }));

    expect(await screen.findByText(/switched off on this server/i)).toBeInTheDocument();
  });

  it('offers a retry when the status cannot be read', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': errorResponse(500, 'INTERNAL', 'Something broke.'),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/could not check whatsapp/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('WhatsAppPanel — Messages and Settings tabs', () => {
  const connected = status({ state: 'CONNECTED', phone: '+92 ••••••4567', connectedAt: '2026-11-16T05:00:00.000Z' });

  it('opens on Messages: sending by hand and the delivery log, under the connection', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(connected) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    const tabs = await screen.findByRole('tablist', { name: 'WhatsApp sections' });
    expect(within(tabs).getByRole('tab', { name: 'Messages' })).toHaveAttribute('aria-selected', 'true');
    expect(within(tabs).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByText('Delivery log')).toBeInTheDocument();
    expect(screen.getByText('Send a message')).toBeInTheDocument();
    expect(screen.queryByText('Automatic sending')).not.toBeInTheDocument();
    // The connection sits above the tabs, in view whichever is open: nothing goes while it is down.
    expect(screen.getByText('+92 ••••••4567')).toBeInTheDocument();
    // The settings are not read until their tab is opened.
    expect(made('GET /api/whatsapp/settings')).toBe(false);
  });

  it('shows what goes out on its own, and how it reads, on the Settings tab', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(connected) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('tab', { name: 'Settings' }));

    expect(await screen.findByText('Automatic sending')).toBeInTheDocument();
    expect(screen.getByText('How the messages read')).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Send thank-yous and reminders as pictures' })).toBeInTheDocument();
    expect(screen.queryByText('Delivery log')).not.toBeInTheDocument();
    expect(screen.getByText('+92 ••••••4567')).toBeInTheDocument();
  });

  it('opens the tab the address names, so a reload or a shared link lands in the same place', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(connected) });
    renderWithProviders(<WhatsAppPanel />, { user: admin, route: '/settings/whatsapp?tab=settings' });

    expect(await screen.findByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Automatic sending')).toBeInTheDocument();
  });

  it('shows someone who may only send their messages, without tabs or settings', async () => {
    const sender = staffUser({ permissions: [PERMISSIONS.WHATSAPP_SEND] });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(sender), 'GET /api/whatsapp/status': dataResponse(connected) });
    renderWithProviders(<WhatsAppPanel />, { user: sender, route: '/settings/whatsapp?tab=settings' });

    expect(await screen.findByText('Delivery log')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByText('Automatic sending')).not.toBeInTheDocument();
  });

  it('shows someone who may only manage the settings, without the messages', async () => {
    const manager = staffUser({ permissions: [PERMISSIONS.WHATSAPP_MANAGE] });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(manager), 'GET /api/whatsapp/status': dataResponse(connected) });
    renderWithProviders(<WhatsAppPanel />, { user: manager });

    expect(await screen.findByText('Automatic sending')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByText('Delivery log')).not.toBeInTheDocument();
  });
});

describe('how often the status is re-read', () => {
  it('does not poll at all when the feature is off or nothing has loaded', () => {
    expect(statusRefetchInterval(undefined)).toBe(false);
    expect(statusRefetchInterval(status({ enabled: false, state: 'DISABLED' }))).toBe(false);
  });

  it('polls quickly while something is in motion, so the QR is never stale', () => {
    for (const state of ['WAITING_FOR_SCAN', 'CONNECTING', 'RECONNECTING', 'STANDBY'] as const) {
      expect(statusRefetchInterval(status({ state }))).toBe(2_000);
    }
  });

  it('polls slowly once settled, enough to notice a drop', () => {
    for (const state of ['CONNECTED', 'NOT_LINKED', 'LOGGED_OUT', 'REPLACED', 'REJECTED', 'ERROR'] as const) {
      expect(statusRefetchInterval(status({ state }))).toBe(15_000);
    }
  });
});
