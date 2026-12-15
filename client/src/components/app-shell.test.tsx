import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from './app-shell';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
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

const open = () => {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(user) });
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
});
