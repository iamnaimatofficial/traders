import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import { SETTINGS_GROUPS } from '@/features/settings/settings-sections';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { staffUser } from '@/test/session';
import { formatMoney } from '@/lib/format';
import { renderWithProviders } from '@/test/render';
import { OnlineShopSection } from './online-shop-section';

let stub: FetchStub | undefined;
afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const business = {
  id: 'b1', name: 'Naimat Traders', logoPath: null, uploadsEnabled: true, address: '12 Market Road',
  phones: [{ id: 'p1', label: 'Shop', number: '+92 300 1234567' }], invoicePrefix: 'NT-', currency: 'PKR', timezone: 'Asia/Karachi',
  defaultCustomerTypeId: null, defaultPaymentMethod: 'Cash', lowStockThreshold: '5', openingCashBalance: '0', openingCashDate: null,
  invoiceNote: null, invoiceShowSku: true, slipPaper: 'OFF', slipAfterSale: false, barcodeScanner: true, onlineMinimumOrder: '1000',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const product = (id: string, name: string, overrides: object = {}) => ({
  id, name, sku: id.toUpperCase(), unit: 'pcs', units: [], sellingPrice: '10', imagePath: '/uploads/a.webp', active: true, showOnline: false, featured: false, ...overrides,
});
const PRODUCTS = [
  product('nimko', 'Spicy Nimko', { showOnline: true, units: [{ id: 'u', unitId: 'ctn', unitName: 'ctn', conversion: '60', sellingPrice: '540' }] }),
  product('chips', 'Slim Chips', { imagePath: null }),
  product('soap', 'Soap', { sellingPrice: '0', showOnline: true }),
];

function open(permissions: Permission[], routes: RouteMap = {}) {
  stub = stubFetch({
    'GET /api/business': dataResponse(business),
    'PUT /api/business': dataResponse({ ...business, onlineMinimumOrder: '1500' }),
    'GET /api/products': () => {
      const url = stub?.calls.at(-1)?.url ?? '';
      const rows = url.includes('online=true') ? PRODUCTS.filter((row) => row.showOnline) : PRODUCTS;
      return { body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 20, pageCount: 1 } } };
    },
    'PATCH /api/products/online': dataResponse({ changed: 1 }),
    ...routes,
  });
  const user = staffUser({ id: 'u1', name: 'Owner', email: 'owner@naimat.test', permissions });
  return renderWithProviders(<OnlineShopSection />, { user });
}

const BOTH = [PERMISSIONS.BUSINESS_MANAGE, PERMISSIONS.PRODUCTS_MANAGE];
const sent = (key: string) => stub?.calls.filter((call) => call.key === key).map((call) => call.body);
const row = async (name: string) => (await screen.findByText(name)).closest('tr')!;

describe('Settings, Online shop', () => {
  it('is in Your business, for whoever may use a part of it', () => {
    const section = SETTINGS_GROUPS.find(({ id }) => id === 'business')?.sections.find(({ slug }) => slug === 'online-shop');
    expect(section?.label).toBe('Online shop');
    for (const permission of BOTH) expect(section?.allowed((...asked) => asked.includes(permission))).toBe(true);
    expect(section?.allowed(() => false)).toBe(false);
  });

  it('saves the smallest order and leaves every other setting as it was', async () => {
    open(BOTH);
    const field = await screen.findByLabelText(/smallest order/i);
    expect(field).toHaveValue('1000');
    expect(screen.getByText('Customers cannot place an order below this. Enter 0 for no limit.')).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, '1500');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent('PUT /api/business')).toHaveLength(1));
    expect(sent('PUT /api/business')?.[0]).toMatchObject({ onlineMinimumOrder: '1500', name: 'Naimat Traders', barcodeScanner: true });
  });

  it('puts one product in the shop, or marks it featured', async () => {
    open(BOTH);
    expect(await screen.findByText('2 of 3 products are in the shop.')).toBeInTheDocument();
    const chips = within(await row('Slim Chips'));
    expect(chips.getByRole('button', { name: 'Featured: Slim Chips' })).toBeDisabled();
    await userEvent.click(chips.getByRole('switch', { name: 'Show in shop: Slim Chips' }));
    await waitFor(() => expect(sent('PATCH /api/products/online')).toEqual([{ productIds: ['chips'], showOnline: true }]));

    await userEvent.click(within(await row('Spicy Nimko')).getByRole('button', { name: 'Featured: Spicy Nimko' }));
    await waitFor(() => expect(sent('PATCH /api/products/online')?.[1]).toEqual({ productIds: ['nimko'], featured: true }));
  });

  it('warns about what is missing', async () => {
    open(BOTH);
    expect(within(await row('Slim Chips')).getByText('No picture')).toBeInTheDocument();
    expect(within(await row('Soap')).getByText('No selling price, so it will not appear')).toBeInTheDocument();
    const nimko = within(await row('Spicy Nimko'));
    expect(nimko.getByText(`pcs ${formatMoney('10')}, ctn ${formatMoney('540')}`)).toBeInTheDocument();
    expect(nimko.queryByText(/^No /)).not.toBeInTheDocument();
  });

  it.each([
    ['Show all', 'Show all 3 products', true],
    ['Hide all', 'Hide all products', false],
  ])('asks before it does "%s"', async (button, confirm, showOnline) => {
    open(BOTH);
    await row('Soap');
    await userEvent.click(screen.getByRole('button', { name: button }));
    expect(sent('PATCH /api/products/online')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: confirm }));
    await waitFor(() => expect(sent('PATCH /api/products/online')).toEqual([{ productIds: 'all', showOnline }]));
  });

  it('shows each person only the part they may change', async () => {
    const first = open([PERMISSIONS.PRODUCTS_MANAGE]);
    await row('Soap');
    expect(screen.queryByLabelText(/smallest order/i)).not.toBeInTheDocument();
    first.unmount();
    stub?.restore();
    open([PERMISSIONS.BUSINESS_MANAGE]);
    await screen.findByLabelText(/smallest order/i);
    expect(screen.queryByRole('button', { name: 'Show all' })).not.toBeInTheDocument();
  });
});
