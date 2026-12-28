import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import type { AuthenticatedUser } from '@/features/auth/auth.api';
import type { Profile } from './profile.api';
import { ProfilePage } from './profile-page';

vi.mock('@/features/staff-map/map-canvas', () => ({ default: () => <div data-testid="map" /> }));

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const work = (extra: Partial<Profile> = {}, person: Partial<Profile['person']> = {}): Profile => ({
  person: {
    id: 'u1',
    name: 'Bilal Ahmed',
    roleName: 'Staff',
    phone: '03001234567',
    email: 'bilal@naimat.test',
    joiningDate: '2026-08-01T00:00:00.000Z',
    lastLoginAt: null,
    picturePath: null,
    ...person,
  },
  from: '2026-12-27',
  to: '2026-12-27',
  sales: { count: 2, total: '4500' },
  received: { count: 1, total: '700' },
  orders: { count: 0, total: '0' },
  visits: 0,
  expenses: null,
  recent: [{ id: 'i1', kind: 'sale', at: '2026-12-27T08:00:00.000Z', title: 'INV-0042', detail: 'Ali General Store', amount: '4500' }],
  map: false,
  ...extra,
});

const business = (uploadsEnabled = true) =>
  dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', timezone: 'Asia/Karachi', uploadsEnabled });

function open(user: AuthenticatedUser, routes: Parameters<typeof stubFetch>[0], route = '/profile') {
  stub = stubFetch({ 'GET /api/business': business(), ...routes });
  return renderWithProviders(
    <Routes>
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/profile/:id" element={<ProfilePage />} />
    </Routes>,
    { route, user },
  );
}

const me = staffUser({ id: 'u1', name: 'Bilal Ahmed' });
const png = () => new File(['x'], 'me.png', { type: 'image/png' });
const fileInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[type="file"]')!;

describe('ProfilePage', () => {
  it("shows the signed-in person, their figures and what they did", async () => {
    open(me, { 'GET /api/profile/u1': dataResponse(work()) });

    expect(await screen.findByRole('heading', { name: 'Bilal Ahmed' })).toBeInTheDocument();
    expect(screen.getByText('Sales').closest('div')).toHaveTextContent('4,500');
    expect(screen.getByText('Money received').closest('div')).toHaveTextContent('700');
    expect(screen.getByRole('link', { name: 'INV-0042' })).toHaveAttribute('href', '/sales-invoices/i1');
    // A kind this person may not see is left out, not shown as nothing.
    expect(screen.queryByText('Expenses')).toBeNull();
    expect(screen.queryByTestId('map')).toBeNull();
  });

  it("leaves the first period to the server, which knows the shop's date", async () => {
    open(me, { 'GET /api/profile/u1': dataResponse(work({ from: '2026-03-05', to: '2026-03-05' })) });

    await screen.findByRole('heading', { name: 'Bilal Ahmed' });
    expect(stub!.calls.find((call) => call.key === 'GET /api/profile/u1')?.url).not.toMatch(/[?&](from|to)=/);
    expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('05-03-2026');
  });

  it('counts the shops visited beside the orders, so the figures make one row', async () => {
    open(me, { 'GET /api/profile/u1': dataResponse(work({ orders: { count: 2, total: '900' }, visits: 3 })) });

    await screen.findByRole('heading', { name: 'Bilal Ahmed' });
    expect(screen.getByText('Orders booked').closest('div')).toHaveTextContent('2 orders, 3 shop visits');
    expect(screen.queryByText('Shop visits')).toBeNull();
  });

  it("gives the times of the recent work on the shop's clock", async () => {
    const recent = [{ id: 'i1', kind: 'sale' as const, at: '2026-03-04T20:00:00.000Z', title: 'INV-0042', detail: null, amount: '1' }];
    open(me, { 'GET /api/profile/u1': dataResponse(work({ recent })) });

    // 20:00 UTC is 1:00 the next morning in Karachi, whatever this computer's clock says.
    expect(await screen.findByText(/05.Mar.2026, 0?1:00.am/i)).toBeInTheDocument();
  });

  it('lets the person add their own picture, and shows it at once', async () => {
    const { container } = open(me, {
      'GET /api/profile/u1': dataResponse(work()),
      'POST /api/profile/picture': dataResponse({ ...me, picturePath: '/uploads/users/new.png' }),
    });
    await screen.findByRole('button', { name: 'Add picture' });

    await userEvent.upload(fileInput(container), png());

    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', '/uploads/users/new.png'));
    const sent = stub!.calls.find((call) => call.key === 'POST /api/profile/picture')!.body as FormData;
    expect((sent.get('picture') as File).name).toBe('me.png');
    expect(screen.getByRole('button', { name: 'Change picture' })).toBeInTheDocument();
  });

  it('lets them take it away again', async () => {
    const pictured = { ...me, picturePath: '/uploads/users/old.png' };
    const { container } = open(pictured, {
      'GET /api/profile/u1': dataResponse(work({}, { picturePath: '/uploads/users/old.png' })),
      'DELETE /api/profile/picture': dataResponse({ ...me, picturePath: null }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(container.querySelector('img')).toBeNull());
  });

  it('turns down a file that is too big without sending it', async () => {
    const { container } = open(me, { 'GET /api/profile/u1': dataResponse(work()) });
    await screen.findByRole('button', { name: 'Add picture' });
    const big = new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });

    await userEvent.upload(fileInput(container), big);

    expect(await screen.findByRole('alert')).toHaveTextContent('smaller than 3 MB');
    expect(stub!.calls.some((call) => call.key === 'POST /api/profile/picture')).toBe(false);
  });

  it('offers no upload where the server keeps no files', async () => {
    open(me, { 'GET /api/business': business(false), 'GET /api/profile/u1': dataResponse(work()) });

    await screen.findByRole('heading', { name: 'Bilal Ahmed' });
    await waitFor(() => expect(stub!.calls.some((call) => call.key === 'GET /api/business')).toBe(true));
    expect(screen.queryByRole('button', { name: 'Add picture' })).toBeNull();
  });

  it("shows another person's profile without the picture controls", async () => {
    open(administrator({ id: 'boss' }), { 'GET /api/profile/u1': dataResponse(work()) }, '/profile/u1');

    await screen.findByRole('heading', { name: 'Bilal Ahmed' });
    expect(screen.queryByRole('button', { name: /picture/i })).toBeNull();
  });

  it("shows the person's day on the map when the server offers it", async () => {
    open(
      administrator({ id: 'boss' }),
      {
        'GET /api/profile/u1': dataResponse(work({ map: true })),
        'GET /api/gps/staff/u1/day': dataResponse({
          userId: 'u1',
          name: 'Bilal Ahmed',
          date: '2026-12-27',
          distanceMetres: 1200,
          sessions: [],
          points: [],
          visits: [],
          orders: [],
        }),
      },
      '/profile/u1',
    );

    expect(await screen.findByTestId('map')).toBeInTheDocument();
    await waitFor(() => expect(stub!.calls.find((call) => call.key === 'GET /api/gps/staff/u1/day')?.url).toContain('date=2026-12-27'));
  });
});
