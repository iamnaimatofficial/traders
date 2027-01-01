import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from './app-shell';
import { renderWithProviders } from '@/test/render';
import { administrator, orderBooker } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { resetConnection } from '@/features/offline/connectivity';
import { configureOutbox } from '@/features/offline/outbox';
import { createMemorySnapshots, createMemoryStore } from '@/features/offline/outbox-store';
import { configureSnapshots } from '@/features/offline/snapshots';

const user = administrator();

let stub: FetchStub | undefined;

beforeEach(() => {
  localStorage.clear();
  resetConnection();
  configureOutbox({ store: createMemoryStore() });
  configureSnapshots(createMemorySnapshots());
});

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const open = (routes: RouteMap = {}, route = '/sales-invoices') => {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(user), ...routes });
  return renderWithProviders(
    <Routes>
      <Route element={<AppShell />}>
        <Route path="*" element={<p>A screen</p>} />
      </Route>
    </Routes>,
    { route, user },
  );
};

describe('the sidebar', () => {
  it('keeps Settings pinned below the list that scrolls', () => {
    open();

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const settings = within(nav).getByRole('link', { name: 'Settings' });
    const dashboard = within(nav).getByRole('link', { name: 'Dashboard' });

    expect(dashboard.closest('[data-nav-scroll]')).not.toBeNull();
    expect(settings.closest('[data-nav-scroll]')).toBeNull();
  });

  it('puts the collapse button above the screens', () => {
    open();

    const collapse = screen.getByRole('button', { name: 'Collapse navigation' });
    const dashboard = screen.getByRole('link', { name: 'Dashboard' });

    expect(collapse.compareDocumentPosition(dashboard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('fills the current page with the brand colour, and no other', () => {
    open();

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const current = within(nav).getByRole('link', { name: 'Sales invoices' });

    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveClass('bg-sidebar-brand', 'text-accent-solid-ink');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveClass('bg-sidebar-brand');
  });

  // On a short window the list scrolls, and a highlight out of sight is no highlight.
  it('brings the current page into view', () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    open();

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(scrolled.mock.contexts).toContain(within(nav).getByRole('link', { name: 'Sales invoices' }));
  });
});

/** What each part of the menu lists, top to bottom, headings included. */
const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));
const pagesIn = (group: string) =>
  within(nav().getByRole('list', { name: group }))
    .getAllByRole('link')
    .map((link) => link.textContent);

describe('the groups in the sidebar', () => {
  it('sorts the screens by the job they belong to', () => {
    open();

    expect(pagesIn('Sales')).toEqual(['Sales invoices', 'Sales returns', 'Book order', 'Booked orders']);
    expect(pagesIn('Money')).toEqual(['Payments & credits', 'Recovery', 'Bank accounts', 'Expenses']);
    expect(pagesIn('Inventory')).toEqual(['Products', 'Stock', 'Suppliers']);
    expect(pagesIn('People')).toEqual(['Customers', 'Payroll', 'Staff map']);
    expect(nav().getAllByRole('link').slice(0, 2).map((link) => link.textContent)).toEqual(['Dashboard', 'Reports']);
  });

  it('folds a group away, and brings it back', async () => {
    open();
    const people = nav().getByRole('button', { name: 'People' });
    expect(people).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(people);
    expect(people).toHaveAttribute('aria-expanded', 'false');
    expect(nav().queryByRole('link', { name: 'Customers' })).toBeNull();

    await userEvent.click(people);
    expect(nav().getByRole('link', { name: 'Customers' })).toBeInTheDocument();
  });

  it('remembers what was folded the next time the app opens', async () => {
    const first = open();
    await userEvent.click(nav().getByRole('button', { name: 'Inventory' }));
    first.unmount();
    stub?.restore();

    open();
    expect(nav().getByRole('button', { name: 'Inventory' })).toHaveAttribute('aria-expanded', 'false');
    expect(nav().queryByRole('link', { name: 'Stock' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Payroll' })).toBeInTheDocument();
  });

  it('opens every group when what was remembered cannot be read', () => {
    localStorage.setItem('nt.sidebar.folded', '{broken');
    open();

    expect(nav().getByRole('button', { name: 'Sales' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the page you are on in sight when its group is folded', async () => {
    open({}, '/sales-invoices/abc');
    await userEvent.click(nav().getByRole('button', { name: 'Sales' }));

    expect(pagesIn('Sales')).toEqual(['Sales invoices']);
  });

  it('shows on a folded group what is waiting inside it', async () => {
    open({
      'GET /api/recovery/attention': dataResponse({ count: 5 }),
    });
    await nav().findByRole('link', { name: /5 customers need a visit/ });
    const money = nav().getByRole('button', { name: 'Money' });

    await userEvent.click(money);
    expect(money).toHaveAccessibleName('Money: 5 customers need a visit');
    expect(within(money).getByText('5')).toBeInTheDocument();
  });
});

describe('the collapsed sidebar', () => {
  const collapse = () => userEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));

  it('keeps the count on the icon', async () => {
    open({ 'GET /api/recovery/attention': dataResponse({ count: 5 }) });
    await collapse();

    const recovery = await nav().findByRole('link', { name: 'Recovery: 5 customers need a visit' });
    expect(within(recovery).getByText('5').closest('[class*="lg:hidden"], .sr-only')).toBeNull();
  });

  it('names the icon under the pointer, and what is waiting there', async () => {
    open({ 'GET /api/recovery/attention': dataResponse({ count: 5 }) });
    await collapse();
    const recovery = await nav().findByRole('link', { name: /5 customers need a visit/ });

    await userEvent.hover(recovery);
    expect(screen.getByTestId('nav-tip')).toHaveTextContent('Recovery5 customers need a visit');

    await userEvent.unhover(recovery);
    expect(screen.queryByTestId('nav-tip')).toBeNull();
  });

  it('forgets the name it was showing when it is opened and closed from the keyboard', async () => {
    open();
    await collapse();
    await userEvent.hover(nav().getByRole('link', { name: 'Stock' }));
    fireEvent.keyDown(document.body, { key: 'b', ctrlKey: true });
    await userEvent.unhover(nav().getByRole('link', { name: 'Stock' }));
    fireEvent.keyDown(document.body, { key: 'b', ctrlKey: true });

    expect(screen.queryByTestId('nav-tip')).toBeNull();
  });

  it('shows the screens of a folded group too, since there is no heading to open', async () => {
    open();
    await userEvent.click(nav().getByRole('button', { name: 'People' }));
    await collapse();

    expect(nav().getByRole('link', { name: 'Customers' })).toBeInTheDocument();
  });

  it('opens and closes with Ctrl+B', async () => {
    open();

    fireEvent.keyDown(document.body, { key: 'b', ctrlKey: true });
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('nt.sidebar.collapsed')).toBe('1'));

    fireEvent.keyDown(document.body, { key: 'b', ctrlKey: true });
    expect(screen.getByRole('button', { name: 'Collapse navigation' })).toBeInTheDocument();

    // Ctrl+Shift+B is the browser's own.
    fireEvent.keyDown(document.body, { key: 'B', ctrlKey: true, shiftKey: true });
    expect(screen.getByRole('button', { name: 'Collapse navigation' })).toBeInTheDocument();
  });

  it('leaves the drawer on a phone with its names and groups', async () => {
    localStorage.setItem('nt.sidebar.collapsed', '1');
    open();
    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    const drawer = within(screen.getByRole('dialog', { name: 'Navigation' }));
    expect(drawer.getByRole('button', { name: 'Sales' })).toBeInTheDocument();
    expect(drawer.getByText('Sales invoices')).not.toHaveClass('sr-only');
  });
});

describe('the drawer on a phone', () => {
  it('stays open while a group is folded, and closes once a screen is chosen', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = within(screen.getByRole('dialog', { name: 'Navigation' }));

    await userEvent.click(drawer.getByRole('button', { name: 'People' }));
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeInTheDocument();
    expect(drawer.queryByRole('link', { name: 'Customers' })).toBeNull();

    await userEvent.click(drawer.getByRole('link', { name: 'Stock' }));
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).toBeNull();
  });
});

describe('the person at the foot of the sidebar', () => {
  it('opens their own profile', () => {
    open();

    expect(screen.getAllByRole('link', { name: /your profile/i })[0]).toHaveAttribute('href', '/profile');
  });
});

describe('the shop name in the sidebar', () => {
  it("is the Business name from Settings, with that name's initials in the tile", async () => {
    open({ 'GET /api/business': dataResponse({ id: 'b1', name: 'Hassan Hardware', currency: 'PKR' }) });

    expect((await screen.findAllByText('Hassan Hardware')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('HH').length).toBeGreaterThan(0);
    expect(screen.queryByText(APP_NAME)).toBeNull();
  });

  it('is the name this build was made for until that is known', () => {
    // Nothing declared for /api/business: the request fails, as it does for a user who may not read it.
    open();

    expect(screen.getAllByText(APP_NAME).length).toBeGreaterThan(0);
    expect(screen.getAllByText(APP_SHORT_NAME).length).toBeGreaterThan(0);
  });
});

describe('counting cash', () => {
  it('is in the header for those who may count, and for no one else', () => {
    open();
    expect(screen.getByRole('button', { name: 'Count cash' })).toBeInTheDocument();
  });

  it('is left out for a role without the permission', () => {
    const booker = orderBooker();
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(booker) });
    renderWithProviders(
      <Routes>
        <Route path="*" element={<AppShell />} />
      </Routes>,
      { route: '/', user: booker },
    );
    expect(screen.queryByRole('button', { name: 'Count cash' })).toBeNull();
  });
});
