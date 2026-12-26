import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import type { MapCanvasProps } from './map-canvas';
import { StaffMapPage } from './staff-map-page';
import type { StaffBoard, StaffDay, StaffMember } from './staff-map.api';

/** Where the bookers are. The map itself is a stand-in: what is given to it is what matters here. */
let drawn: MapCanvasProps;
let broken = false;
vi.mock('./map-canvas', () => ({
  default: (props: MapCanvasProps) => {
    if (broken) throw new Error('The map file is gone.');
    drawn = props;
    return (
      <div data-testid="map">
        {props.pins.map((pin) => (
          <button key={pin.id} type="button" onClick={pin.onPick}>{`pin: ${pin.title}`}</button>
        ))}
      </div>
    );
  },
}));

const NOW = '2026-12-26T09:00:00.000Z';
const at = (clock: string) => `2026-12-26T${clock}:00.000Z`;
const person = (extra: Partial<StaffMember>): StaffMember => ({
  userId: 'u1', name: 'Imran Yousaf', state: 'NOT_STARTED', startedAt: null, endedAt: null, last: null,
  orders: 0, total: '0', cashReceived: '0', visits: 0, visiting: null, ...extra,
});
const position = (recordedAt: string, extra = {}) => ({ latitude: 31.5, longitude: 74.3, accuracy: 8, battery: 71, mocked: false, recordedAt, ...extra });

const board: StaffBoard = {
  date: '2026-12-26',
  serverTime: NOW,
  totals: { working: 2, orders: 5, total: '73760', cashReceived: '1500', visits: 7 },
  staff: [
    person({ state: 'WORKING', startedAt: at('04:00'), last: position(at('08:58')), orders: 5, total: '73760', visits: 6, visiting: { customerName: 'Ali General Store', since: at('08:50') } }),
    person({ userId: 'u2', name: 'Bilal Ahmed', state: 'SILENT', startedAt: at('05:00'), last: position(at('08:15'), { latitude: 31.6, battery: 9, mocked: true }), visits: 1 }),
    person({ userId: 'u3', name: 'Kashif Ali', state: 'ENDED', startedAt: at('03:00'), endedAt: at('08:00'), last: position(at('08:00'), { latitude: 31.7 }) }),
    person({ userId: 'u4', name: 'Danish Khan' }),
  ],
};

const day: StaffDay = {
  userId: 'u1', name: 'Imran Yousaf', date: '2026-12-26', distanceMetres: 12_400,
  sessions: [{ id: 's1', startedAt: at('04:00'), endedAt: null, gaps: [{ from: at('05:00'), to: at('06:00') }] }],
  points: [
    { latitude: 31.1, longitude: 74.1, recordedAt: at('04:10') },
    { latitude: 31.2, longitude: 74.2, recordedAt: at('05:00') },
    { latitude: 31.3, longitude: 74.3, recordedAt: at('06:00') },
    { latitude: 31.4, longitude: 74.4, recordedAt: at('06:10') },
  ],
  visits: [
    { id: 'v1', customer: { id: 'c1', name: 'Noor Kiryana' }, checkInAt: at('04:20'), checkOutAt: at('04:35'), place: 'AWAY', distanceMetres: 420, noOrderReason: 'SHOP_CLOSED', noOrderNote: null, position: { latitude: 31.15, longitude: 74.15 } },
    { id: 'v2', customer: { id: 'c2', name: 'Ali General Store' }, checkInAt: at('08:50'), checkOutAt: null, place: 'NO_POSITION', distanceMetres: null, noOrderReason: null, noOrderNote: null, position: null },
  ],
  orders: [{ id: 'o1', number: 'BK-000007', customerName: 'Ali General Store', total: '1500.5', state: 'PENDING', bookedAt: at('08:55'), position: { latitude: 31.4, longitude: 74.4 } }],
};

let stub: FetchStub;
afterEach(() => {
  broken = false;
  stub.restore();
});

function open(routes: RouteMap = {}, route = '/staff-map') {
  stub = stubFetch({
    'GET /api/gps/staff': dataResponse(board),
    'GET /api/gps/staff/u1/day': dataResponse(day),
    'GET /api/business': dataResponse({ currency: 'PKR', timezone: 'Asia/Karachi' }),
    ...routes,
  });
  renderWithProviders(
    <Routes>
      <Route path="/staff-map" element={<StaffMapPage />} />
    </Routes>,
    { route, user: administrator() },
  );
}
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });

describe('the staff map', () => {
  it('says in words how each person is doing', async () => {
    open();
    expect(await row('Imran Yousaf')).toHaveTextContent('Working, seen 2 min ago');
    expect(await row('Imran Yousaf')).toHaveTextContent('At Ali General Store');
    expect(await row('Bilal Ahmed')).toHaveTextContent('No position for 45 min');
    expect(await row('Bilal Ahmed')).toHaveTextContent('Battery 9%');
    expect(await row('Bilal Ahmed')).toHaveTextContent('Position may be fake');
    expect(await row('Kashif Ali')).toHaveTextContent('Day ended 1:00 pm');
    expect(await row('Danish Khan')).toHaveTextContent('Not started');
  });

  it('pins everybody who has a position, and nobody who has none', async () => {
    open();
    await screen.findByTestId('map');
    expect(drawn.pins.map(({ id, tone, label }) => [id, tone, label])).toEqual([
      ['u1', 'success', 'IY'],
      ['u2', 'warning', 'BA'],
      ['u3', 'neutral', 'KA'],
    ]);
  });

  it('shows the day’s figures for everybody', async () => {
    open();
    const figures = within(await screen.findByRole('region', { name: 'Today' }));
    for (const [label, value] of [['At work', '2'], ['Orders', '5'], ['Visits', '7']] as const) {
      expect(figures.getByText(label).closest('div')).toHaveTextContent(value);
    }
    expect(figures.getByText('Booked').closest('div')).toHaveTextContent('73,760');
    expect(figures.getByText('Cash received').closest('div')).toHaveTextContent('1,500');
  });

  it('opens somebody’s day from the list, with the route broken where nothing was recorded', async () => {
    open();
    await userEvent.click(await row('Imran Yousaf'));
    expect(await screen.findByText('12.4 km')).toBeInTheDocument();
    expect(drawn.lines).toEqual([
      [[74.1, 31.1], [74.2, 31.2]],
      [[74.3, 31.3], [74.4, 31.4]],
    ]);
    // Where they are now, the shop with a position, and the order.
    expect(drawn.pins.map(({ title }) => title)).toEqual(['Imran Yousaf, Working, seen 2 min ago', 'Noor Kiryana', 'BK-000007, Ali General Store']);
    // Only a person’s pin does something.
    expect(drawn.pins.map(({ onPick }) => Boolean(onPick))).toEqual([true, false, false]);
    expect(screen.getByText(/Shop closed/)).toBeInTheDocument();
    expect(screen.getByText(/420 m from the shop/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing recorded for 1 h/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /BK-000007/ })).toHaveAttribute('href', '/bookings/o1');

    await userEvent.click(screen.getByRole('button', { name: 'All staff' }));
    expect(await row('Danish Khan')).toBeInTheDocument();
  });

  it('opens somebody’s day from their pin', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: /^pin: Imran Yousaf/ }));
    expect(await screen.findByText('12.4 km')).toBeInTheDocument();
  });

  it('goes back a day, and not past today', async () => {
    open({}, '/staff-map?staff=u1');
    await screen.findByText('12.4 km');
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(stub.calls.some(({ url }) => url.includes('/staff/u1/day?date=2026-12-25'))).toBe(true));
    // Yesterday has nothing to do with where they are now.
    await waitFor(() => expect(drawn.pins.map(({ id }) => id)).not.toContain('u1'));
  });

  it('keeps the list when the map cannot be drawn', async () => {
    open();
    await screen.findByTestId('map');
    drawn.onFail();
    expect(await screen.findByText(/The map cannot be shown/)).toBeInTheDocument();
    expect(await row('Imran Yousaf')).toBeInTheDocument();
  });

  it('keeps the list when the map cannot be loaded', async () => {
    broken = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    open();
    expect(await screen.findByText(/The map cannot be shown/)).toBeInTheDocument();
    expect(await row('Imran Yousaf')).toBeInTheDocument();
    quiet.mockRestore();
  });

  it('counts the orders of a day as the list does', async () => {
    const [order] = day.orders;
    open({ 'GET /api/gps/staff/u1/day': dataResponse({ ...day, orders: [order, { ...order, id: 'o2', number: 'BK-000008', state: 'REJECTED' }, { ...order, id: 'o3', number: 'BK-000009', state: 'EXPIRED' }] }) }, '/staff-map?staff=u1');
    await screen.findByText('12.4 km');
    // The first is everybody’s, in the figures; this is the day’s own.
    expect(screen.getAllByText('Orders').at(-1)?.closest('div')).toHaveTextContent('Orders1');
    expect(screen.getByRole('link', { name: 'BK-000008' })).toBeInTheDocument();
  });

  it('does not call an old day’s orders none, when they are no longer kept', async () => {
    const old = { ...day, date: '2026-11-20', orders: [] };
    open({ 'GET /api/gps/staff/u1/day': dataResponse(old) }, '/staff-map?staff=u1&date=2026-11-20');
    expect(await screen.findByText(/Orders are listed here for 30 days/)).toBeInTheDocument();
    expect(screen.getAllByText('Orders').at(-1)?.closest('div')).toHaveTextContent('Orders—');
  });

  it('says when a day began the evening before', async () => {
    open({ 'GET /api/gps/staff/u1/day': dataResponse({ ...day, sessions: [{ id: 's1', startedAt: '2026-12-25T17:30:00.000Z', endedAt: null, gaps: [] }] }) }, '/staff-map?staff=u1');
    expect(await screen.findByText('Day started the day before')).toBeInTheDocument();
  });

  it('says so when nobody can be shown', async () => {
    open({ 'GET /api/gps/staff': dataResponse({ ...board, staff: [] }) });
    expect(await screen.findByText('No order bookers yet')).toBeInTheDocument();
  });

  it('offers another try when the POS does not answer', async () => {
    open({ 'GET /api/gps/staff': errorResponse(500, 'INTERNAL', 'Something went wrong.') });
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});
