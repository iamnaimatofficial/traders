import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { SettingsIndex } from './settings-index';
import { SettingsLayout } from './settings-layout';
import { SettingsSectionPage } from './settings-section-page';
import { SECTION_SCREENS } from './settings-screens';
import { SETTINGS_GROUPS } from './settings-sections';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  vi.restoreAllMocks();
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
/** A role a business invented: it looks after the lists and nothing else. */
const listsOnly = staffUser({
  id: 'u3',
  name: 'Lists',
  email: 'lists@naimat.test',
  permissions: [PERMISSIONS.REFERENCE_MANAGE],
});
/** Signed in, but with no part of Settings beyond their own password. */
const nobody = staffUser({ id: 'u4', name: 'Counter', email: 'counter@naimat.test', permissions: [] });

const business = {
  id: 'b1',
  name: 'Naimat Traders',
  logoPath: null,
  uploadsEnabled: true,
  address: null,
  phones: [],
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultCustomerTypeId: null,
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: '5',
  openingCashBalance: '0.00',
  openingCashDate: null,
  invoiceNote: null,
  invoiceShowSku: true,
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const emptyList = { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 100, pageCount: 1 } } };

const off = { enabled: false, state: 'DISABLED', qr: null, phone: null, connectedAt: null, message: null, retryInSeconds: null, attempts: null };

const recoveryNumbers = {
  agreedDays: 7,
  reminder2Day: 15,
  repeatEveryDays: 4,
  maxReminders: 6,
  warningDay: 21,
  updatedAt: null,
  updatedByName: null,
};

/** An administrator's Settings asks for the session, the menu counts, the WhatsApp switch and the business. */
const adminBasics = (extra: Record<string, unknown> = {}) => ({
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/settings/summary': dataResponse({}),
  'GET /api/whatsapp/status': dataResponse(off),
  // The phone's Settings page opens on the business card.
  'GET /api/business': dataResponse(business),
  ...extra,
});

function renderSettings(route: string, user: ReturnType<typeof administrator>) {
  return renderWithProviders(
    <Routes>
      <Route path="/settings" element={<SettingsLayout />}>
        <Route index element={<SettingsIndex />} />
        <Route path=":slug" element={<SettingsSectionPage />} />
      </Route>
    </Routes>,
    { route, user },
  );
}

/** jsdom reports every media query as unmatched, which reads as a phone. This makes it a laptop. */
function wideScreen() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === '(min-width: 1024px)',
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

const statusAsked = () => stub?.calls.some((call) => call.key === 'GET /api/whatsapp/status') ?? false;

describe('Settings: the menu', () => {
  it('lists exactly the sections an administrator may open, in order', async () => {
    stub = stubFetch(adminBasics());
    renderSettings('/settings/account', admin);

    const menu = await screen.findByRole('navigation', { name: 'Settings sections' });
    await waitFor(() => expect(statusAsked()).toBe(true));

    expect(within(menu).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Business details',
      'Invoices and printing',
      'Day, stock and cash',
      'Online shop',
      'Shop banners',
      'Product categories',
      'Customer types',
      'Units',
      'Expense categories',
      'Payment methods',
      'Bank accounts',
      'Recovery areas',
      'Users',
      'Roles',
      'Recovery reminders',
      'Password and sign-in',
    ]);
    expect(within(menu).getByRole('link', { name: 'Password and sign-in' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the counts from the summary beside their lists', async () => {
    stub = stubFetch(adminBasics({ 'GET /api/settings/summary': dataResponse({ units: 12, categories: 4 }) }));
    renderSettings('/settings/account', admin);

    expect(await screen.findByRole('link', { name: 'Units 12' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Product categories 4' })).toBeInTheDocument();
  });

  it('still works, just without numbers, when the counts cannot be had', async () => {
    stub = stubFetch(
      adminBasics({
        'GET /api/settings/summary': {
          status: 500,
          body: { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } },
        },
      }),
    );
    renderSettings('/settings/account', admin);

    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/settings/summary')).toBe(true));
    expect(await screen.findByRole('link', { name: 'Units' })).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument();
  });

  it('has a screen for every section in the model', () => {
    for (const group of SETTINGS_GROUPS) {
      for (const section of group.sections) expect(SECTION_SCREENS[section.slug], section.slug).toBeDefined();
    }
  });
});

describe('Settings: where it opens', () => {
  it('sends a wide screen from /settings to the first section the role may open', async () => {
    wideScreen();
    stub = stubFetch(
      adminBasics({ 'GET /api/business': dataResponse(business), 'GET /api/customer-types': emptyList }),
    );
    renderSettings('/settings', admin);

    expect(await screen.findByRole('heading', { name: 'Business details' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Business details' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens a role that only looks after lists on its first list, not on "no access"', async () => {
    wideScreen();
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(listsOnly),
      'GET /api/settings/summary': dataResponse({}),
      'GET /api/categories': emptyList,
    });
    renderSettings('/settings', listsOnly);

    expect(await screen.findByRole('heading', { name: 'Product categories' })).toBeInTheDocument();
    expect(screen.queryByText('Access restricted')).not.toBeInTheDocument();
  });

  it('shows the menu as the page on a narrow screen, and a way back from a section', async () => {
    stub = stubFetch(adminBasics());
    renderSettings('/settings', admin);

    // The rail beside the content (hidden below lg by CSS, which jsdom does not
    // apply) and the menu that is the page itself.
    const menus = await screen.findAllByRole('navigation', { name: 'Settings sections' });
    expect(menus).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();

    await userEvent.click(within(menus.at(-1) as HTMLElement).getByRole('link', { name: 'Password and sign-in' }));

    expect(await screen.findByRole('heading', { name: 'Change your password' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });

  it('goes back to Settings from an address that names no section', async () => {
    stub = stubFetch(adminBasics());
    renderSettings('/settings/nothing-here', admin);

    expect(await screen.findAllByRole('navigation', { name: 'Settings sections' })).toHaveLength(2);
  });

  it('answers an address the role may not open with no access', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(nobody), 'GET /api/settings/summary': dataResponse({}) });
    renderSettings('/settings/users', nobody);

    expect(await screen.findByText('Access restricted')).toBeInTheDocument();
  });
});

describe('Settings: WhatsApp', () => {
  it('is not offered when the server has it switched off', async () => {
    stub = stubFetch(adminBasics());
    renderSettings('/settings/account', admin);

    await screen.findByRole('navigation', { name: 'Settings sections' });
    // Judge its absence only after the server has actually been asked and answered.
    await waitFor(() => expect(statusAsked()).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('link', { name: /whatsapp/i })).not.toBeInTheDocument();
  });

  it('is offered once the server says it is on, with whether the shop number is linked', async () => {
    stub = stubFetch(
      adminBasics({ 'GET /api/whatsapp/status': dataResponse({ ...off, enabled: true, state: 'NOT_LINKED' }) }),
    );
    renderSettings('/settings/account', admin);

    expect(await screen.findByRole('link', { name: 'WhatsApp Not linked' })).toBeInTheDocument();
  });

  it('is never offered to, or even asked about for, someone without the permission', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(listsOnly), 'GET /api/settings/summary': dataResponse({}) });
    renderSettings('/settings/account', listsOnly);

    expect(await screen.findByRole('link', { name: 'Password and sign-in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /whatsapp/i })).not.toBeInTheDocument();
    expect(statusAsked()).toBe(false);
  });

  it('answers its address with a note while the server has it switched off', async () => {
    stub = stubFetch(adminBasics());
    renderSettings('/settings/whatsapp', admin);

    expect(await screen.findByText('WhatsApp is switched off on this server.')).toBeInTheDocument();
  });
});

describe('Settings: Recovery reminders', () => {
  it('is offered to someone who manages the business, and opens the recovery numbers', async () => {
    stub = stubFetch(adminBasics({ 'GET /api/recovery-settings': dataResponse(recoveryNumbers) }));
    renderSettings('/settings/account', admin);

    await userEvent.click(await screen.findByRole('link', { name: 'Recovery reminders' }));

    expect(await screen.findByLabelText('Agreed payment days')).toHaveValue(7);
  });

  it('is not offered without business.manage', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(listsOnly), 'GET /api/settings/summary': dataResponse({}) });
    renderSettings('/settings/account', listsOnly);

    expect(await screen.findByRole('link', { name: 'Password and sign-in' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Recovery reminders' })).not.toBeInTheDocument();
  });
});
