import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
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

const open = (routes: RouteMap = {}) => {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(user), ...routes });
  return renderWithProviders(
    <Routes>
      <Route element={<AppShell />}>
        <Route path="*" element={<p>A screen</p>} />
      </Route>
    </Routes>,
    { route: '/sales-invoices', user },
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
