import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { CommandPalette } from './command-palette';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const counter = staffUser({ id: 'u2', name: 'Counter', email: 'counter@naimat.test', permissions: [] });

const noInvoices = { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 6, pageCount: 1 } } };

function openPalette(user: typeof admin) {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(user), 'GET /api/invoices': noInvoices });
  renderWithProviders(<CommandPalette open onClose={vi.fn()} canSee={() => true} />, { user });
}

/** Each result's label and hint, as the list shows them. */
const results = () =>
  within(screen.getByRole('listbox', { name: 'Results' }))
    .queryAllByRole('option')
    .map((option) => option.textContent ?? '');

describe('CommandPalette: settings sections', () => {
  it('finds a settings section by one of its search words', async () => {
    openPalette(admin);

    await userEvent.type(screen.getByRole('combobox', { name: /search screens and invoices/i }), 'kg');

    expect(results()).toContain('UnitsSettings');
  });

  it('offers only the sections the role may open', async () => {
    openPalette(counter);

    await userEvent.type(screen.getByRole('combobox', { name: /search screens and invoices/i }), 'role');

    expect(results().some((result) => result.startsWith('Roles'))).toBe(false);
  });

  it('adds no settings sections to the palette before anything is typed', () => {
    openPalette(admin);

    // A settings result ends with its hint, "Settings"; the Settings screen itself ends "Go to".
    expect(results().filter((result) => result.endsWith('Settings'))).toEqual([]);
  });
});
