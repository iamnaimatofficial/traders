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
  attempts: null,
  ...overrides,
});

/** The buttons that start a first link from nothing, as opposed to linking again over a failing one. */
const FRESH_LINK = /^link (whatsapp|again)$/i;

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

  it('shows which attempt is next while reconnecting, with a way to reconnect now or link again', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(
        status({
          state: 'RECONNECTING',
          phone: '+92 ••••••4567',
          retryInSeconds: 48,
          attempts: 7,
          message: 'WhatsApp has not reconnected after 7 tries. Check this computer’s internet connection, or unlink and link again.',
        }),
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/trying again in 48 seconds \(attempt 7\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reconnect now/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /unlink and link again/i })).toBeInTheDocument();
    // A plain link is refused while a login is saved; linking again goes through the unlink.
    expect(screen.queryByRole('button', { name: FRESH_LINK })).not.toBeInTheDocument();
  });

  it('says "1 second", not "1 seconds"', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 1, attempts: 2 })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/trying again in 1 second \(attempt 2\)/i)).toBeInTheDocument();
  });

  it('tries to reconnect at once when asked, without waiting out the delay', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 40, attempts: 3 })),
      'POST /api/whatsapp/reconnect': dataResponse(status({ state: 'CONNECTING', attempts: 3 })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /reconnect now/i }));

    await waitFor(() => expect(made('POST /api/whatsapp/reconnect')).toBe(true));
    expect(await screen.findByText(/connecting to whatsapp \(attempt 3\)/i)).toBeInTheDocument();
    // The attempt is under way: nothing to hurry, but the way out stays in view.
    expect(screen.queryByRole('button', { name: /reconnect now/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /unlink and link again/i })).toBeInTheDocument();
  });

  it('shows the server’s reason when reconnecting now fails', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 40, attempts: 3 })),
      'POST /api/whatsapp/reconnect': errorResponse(409, 'CONFLICT', 'WhatsApp is not waiting to reconnect.'),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /reconnect now/i }));

    expect(await screen.findByText('WhatsApp is not waiting to reconnect.')).toBeInTheDocument();
  });

  it('confirms before unlinking and linking again, then shows the new code to scan', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 50, attempts: 6 })),
      'POST /api/whatsapp/relink': dataResponse(status({ state: 'WAITING_FOR_SCAN', qr: 'data:image/png;base64,BBBB' })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /unlink and link again/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/new qr code/i)).toBeInTheDocument();
    // The old entry stays on the phone when the connection is down, and a phone holds only a few.
    expect(within(dialog).getByText(/linked devices/i)).toBeInTheDocument();
    expect(made('POST /api/whatsapp/relink')).toBe(false);

    await userEvent.click(within(dialog).getByRole('button', { name: /^unlink and link again$/i }));

    await waitFor(() => expect(made('POST /api/whatsapp/relink')).toBe(true));
    const image = await screen.findByRole('img', { name: /whatsapp qr code/i });
    expect(image).toHaveAttribute('src', 'data:image/png;base64,BBBB');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps the saved login when linking again is cancelled', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 50, attempts: 6 })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /unlink and link again/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /cancel/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(made('POST /api/whatsapp/relink')).toBe(false);
  });

  it('shows the server’s reason when linking again fails, and keeps the dialog open', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 50, attempts: 6 })),
      'POST /api/whatsapp/relink': errorResponse(
        409,
        'CONFLICT',
        'WhatsApp is connected from another running copy of this application.',
      ),
    });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /unlink and link again/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /^unlink and link again$/i }));

    expect(await within(dialog).findByText(/another running copy/i)).toBeInTheDocument();
  });

  it.each([
    ['REPLACED', 'Another device or running copy took over this WhatsApp session. Close the other one, then reconnect.'],
    ['REJECTED', 'WhatsApp refused this connection. The number may be restricted — check the WhatsApp app on the phone.'],
  ] as const)('explains %s, and offers to reconnect once the cause is dealt with, or to link again', async (state, message) => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(status({ state, message })) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reconnect now/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /unlink and link again/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: FRESH_LINK })).not.toBeInTheDocument();
  });

  it('keeps the way out in view while a retry is under way', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(status({ state: 'CONNECTING', attempts: 4 })) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/connecting to whatsapp \(attempt 4\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /unlink and link again/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reconnect now/i })).not.toBeInTheDocument();
  });

  it('offers nothing to press while a first connection or a new link is starting', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/whatsapp/status': dataResponse(status({ state: 'CONNECTING' })) });
    renderWithProviders(<WhatsAppPanel />, { user: admin });

    expect(await screen.findByText(/^connecting to whatsapp…$/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reconnect now/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link/i })).not.toBeInTheDocument();
  });

  it('shows someone who may only send what is happening, without buttons the server would refuse them', async () => {
    const sender = staffUser({ permissions: [PERMISSIONS.WHATSAPP_SEND] });
    stub = stubFetch({
      ...BASE,
      'GET /api/auth/me': dataResponse(sender),
      'GET /api/whatsapp/status': dataResponse(status({ state: 'RECONNECTING', retryInSeconds: 30, attempts: 5 })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: sender });

    expect(await screen.findByText(/trying again in 30 seconds \(attempt 5\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reconnect now/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link/i })).not.toBeInTheDocument();
  });

  it('does not offer someone who may only send to link or disconnect the number', async () => {
    const sender = staffUser({ permissions: [PERMISSIONS.WHATSAPP_SEND] });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(sender), 'GET /api/whatsapp/status': dataResponse(status()) });
    const { unmount } = renderWithProviders(<WhatsAppPanel />, { user: sender });

    expect(await screen.findByText('Not linked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /link whatsapp/i })).not.toBeInTheDocument();
    unmount();
    stub.restore();

    stub = stubFetch({
      ...BASE,
      'GET /api/auth/me': dataResponse(sender),
      'GET /api/whatsapp/status': dataResponse(status({ state: 'CONNECTED', phone: '+92 ••••••4567' })),
    });
    renderWithProviders(<WhatsAppPanel />, { user: sender });

    expect(await screen.findByText('+92 ••••••4567')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /disconnect/i })).not.toBeInTheDocument();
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
