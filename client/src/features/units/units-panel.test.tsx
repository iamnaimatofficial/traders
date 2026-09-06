import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { UnitsPanel } from './units-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 10, pageCount: 1 } },
});

const ctn = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'ctn',
  active: true,
  productCount: 3,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const BASE = { 'GET /api/auth/me': dataResponse(admin) };

describe('UnitsPanel', () => {
  it('lists units with how many products use them', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/units': page([ctn]) });
    renderWithProviders(<UnitsPanel />, { user: admin });

    const row = (await screen.findByText('ctn')).closest('tr') as HTMLElement;
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
  });

  it('creates a unit', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/units': page([]), 'POST /api/units': dataResponse(ctn, 201) });
    renderWithProviders(<UnitsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add unit/i }));
    await userEvent.type(await screen.findByLabelText(/unit name/i), ' ctn ');
    await userEvent.click(screen.getByRole('button', { name: /create unit/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/units');
      expect(post?.body).toEqual({ name: 'ctn', active: true });
    });
  });

  it('sends only what changed when editing, and warns about products in use', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/units': page([ctn]),
      [`PATCH /api/units/${ctn.id}`]: dataResponse({ ...ctn, active: false }),
    });
    renderWithProviders(<UnitsPanel />, { user: admin });

    const row = (await screen.findByText('ctn')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByText(/3 product\(s\) use this unit/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /active/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/units/${ctn.id}`);
      expect(patch?.body).toEqual({ active: false });
    });
  });

  it('maps a duplicate-name rejection onto the name input', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/units': page([ctn]),
      'POST /api/units': errorResponse(409, 'DUPLICATE_RECORD', 'A unit with this name already exists.', {
        name: ['A unit with this name already exists.'],
      }),
    });
    renderWithProviders(<UnitsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add unit/i }));
    await userEvent.type(await screen.findByLabelText(/unit name/i), 'CTN');
    await userEvent.click(screen.getByRole('button', { name: /create unit/i }));

    expect(await screen.findByText('A unit with this name already exists.')).toBeInTheDocument();
    expect(screen.getByLabelText(/unit name/i)).toHaveAttribute('aria-invalid', 'true');
  });
});
