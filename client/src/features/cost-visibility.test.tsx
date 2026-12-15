import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { orderBooker, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import {
  chartsFixture,
  customersInsightFixture,
  moneyInsightFixture,
  salesInsightFixture,
  stockInsightFixture,
  summaryFixture,
} from '@/features/dashboard/dashboard.fixtures';
import { PaymentsPage } from '@/features/payments/payments-page';
import { ProductDetailPage } from '@/features/products/product-detail-page';
import { ProductFormPage } from '@/features/products/product-form-page';
import { ProductsPage } from '@/features/products/products-page';

/**
 * What an order booker's screens do with what the server sends them: no cost or
 * profit figure, and no empty box or "NaN" where one used to be. The responses
 * here are shaped as the server shapes them for someone without `costs.view`.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const booker = orderBooker({ id: 'u1', name: 'Imran', email: 'imran@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

function without<T extends object>(value: T, ...keys: string[]) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

const figures = (value: object) =>
  without(value, 'costOfGoodsSold', 'grossProfit', 'netProfit', 'grossMargin', 'netMargin');

const charts = chartsFixture(30);
const sales = salesInsightFixture(30);
const stock = stockInsightFixture(30);

const BOOKER_DASHBOARD = {
  'GET /api/auth/me': dataResponse(booker),
  'GET /api/dashboard/summary': dataResponse({
    ...without(summaryFixture, 'profitTrend'),
    profit: { today: figures(summaryFixture.profit.today), month: figures(summaryFixture.profit.month) },
    comparison: {
      ...summaryFixture.comparison,
      today: without(summaryFixture.comparison.today, 'grossProfit', 'grossProfitChange'),
    },
  }),
  'GET /api/dashboard/charts': dataResponse({
    ...charts,
    salesOverview: charts.salesOverview.map((day) => without(day, 'cost', 'profit')),
    profitSummary: figures(charts.profitSummary),
  }),
  'GET /api/dashboard/sales': dataResponse({
    ...sales,
    months: sales.months.map((month) => without(month, 'grossProfit')),
    categories: sales.categories.map((category) => without(category, 'grossProfit', 'margin')),
  }),
  'GET /api/dashboard/money': dataResponse(moneyInsightFixture(30)),
  'GET /api/dashboard/stock': dataResponse({
    ...without(stock, 'valueAtCost'),
    slowMoving: {
      ...without(stock.slowMoving, 'totalValue'),
      items: stock.slowMoving.items.map((item) => without(item, 'value')),
    },
  }),
  'GET /api/dashboard/customers': dataResponse(customersInsightFixture(30)),
};

/** Nothing about cost, profit or margin anywhere on the page, and nothing broken by their absence. */
function expectNoCostsOnPage() {
  expect(document.body.textContent).not.toMatch(/profit|margin|at cost|cost of|goods cost|purchase/i);
  expect(document.body.textContent).not.toMatch(/NaN|undefined/);
}

describe('the dashboard of an order booker', () => {
  function renderDashboard(route: string) {
    stub = stubFetch(BOOKER_DASHBOARD);
    return renderWithProviders(<DashboardPage />, { user: booker, route });
  }

  it('shows the day and the month without profit, keeping sales, money and expenses', async () => {
    renderDashboard('/');

    const month = await screen.findByRole('region', { name: 'This month' });
    expect(within(month).getByText('Expenses')).toBeInTheDocument();
    const today = screen.getByRole('region', { name: 'Today' });
    for (const label of ['Sales', 'Received', 'Cash in hand']) {
      expect(within(today).getByText(label)).toBeInTheDocument();
    }
    await screen.findAllByText(chartsFixture(30).topCustomers[0]!.name);
    expectNoCostsOnPage();
  });

  it('charts sales by day, month and category without what they made', async () => {
    renderDashboard('/?tab=sales');

    await screen.findByRole('table', { name: 'Daily revenue for the last 30 days' });
    await screen.findByRole('table', { name: 'Sales by month, last twelve months' });
    await screen.findByText(sales.categories[0]!.name);
    expectNoCostsOnPage();
  });

  it('shows stock without what it cost', async () => {
    renderDashboard('/?tab=stock');

    await screen.findByText('Well stocked');
    await screen.findByText(stock.slowMoving.items[0]!.name);
    expectNoCostsOnPage();
  });
});

const CATEGORY = { id: '44444444-4444-4444-8444-444444444444', name: 'Grains', active: true };
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'bag',
  active: true,
  productCount: 1,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

/** As the server sends a product to someone who may not see costs. */
const rice = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: null,
  categoryId: CATEGORY.id,
  category: CATEGORY,
  baseUnitId: BAG.id,
  unit: 'bag',
  units: [],
  sellingPrice: '1100',
  wholesalePrice: null,
  currentStock: '42.5',
  minimumStock: '10',
  imagePath: null,
  description: null,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
});

const business = dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders', uploadsEnabled: true });
const totals = { products: 1, active: 1, inactive: 0, lowStock: 0, outOfStock: 0, retailValue: '46750' };

describe('the products of an order booker', () => {
  function renderProducts(user: typeof booker, product: object, stats: object) {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(user),
      'GET /api/business': business,
      'GET /api/categories': page([{ ...CATEGORY, description: null, productCount: 1 }]),
      'GET /api/units': page([BAG]),
      'GET /api/products': page([product]),
      'GET /api/products/stats': dataResponse(stats),
    });
    return renderWithProviders(<ProductsPage />, { user });
  }

  it('lists selling prices, with no purchase column and no stock value', async () => {
    renderProducts(booker, rice, totals);

    await screen.findByRole('columnheader', { name: 'Selling' });
    await screen.findByText('Retail value');
    expect(screen.queryByRole('columnheader', { name: 'Purchase' })).not.toBeInTheDocument();
    expect(screen.queryByText('Stock value')).not.toBeInTheDocument();
    expectNoCostsOnPage();
  });

  it('still lists both for staff', async () => {
    renderProducts(staff, { ...rice, purchasePrice: '900' }, { ...totals, stockValue: '38250' });

    await screen.findByRole('columnheader', { name: 'Purchase' });
    expect(await screen.findByText('Stock value')).toBeInTheDocument();
  });

  it('shows one product without its cost or margin', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(booker),
      'GET /api/business': business,
      [`GET /api/products/${RICE_ID}`]: dataResponse(rice),
    });
    renderWithProviders(
      <Routes>
        <Route path="/products/:id" element={<ProductDetailPage />} />
      </Routes>,
      { user: booker, route: `/products/${RICE_ID}` },
    );

    await screen.findByText('Pricing');
    expect(screen.getByText('Selling')).toBeInTheDocument();
    expectNoCostsOnPage();
  });
});

describe('editing a product without seeing costs', () => {
  const supervisor = staffUser({
    id: 'u3',
    name: 'Bilal',
    permissions: [PERMISSIONS.PRODUCTS_MANAGE, PERMISSIONS.STOCK_VIEW],
  });

  const BASE = {
    'GET /api/auth/me': dataResponse(supervisor),
    'GET /api/business': business,
    'GET /api/categories': page([{ ...CATEGORY, description: null, productCount: 1 }]),
    'GET /api/units': page([BAG]),
  };

  function renderForm(route: string) {
    return renderWithProviders(
      <Routes>
        <Route path="/products/new" element={<ProductFormPage />} />
        <Route path="/products/:id/edit" element={<ProductFormPage />} />
        <Route path="/products/:id" element={<div>product detail</div>} />
      </Routes>,
      { user: supervisor, route },
    );
  }

  it('saves the rest and leaves the cost alone', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET /api/products/${RICE_ID}`]: dataResponse(rice),
      [`PATCH /api/products/${RICE_ID}`]: dataResponse(rice),
    });
    renderForm(`/products/${RICE_ID}/edit`);

    const name = await screen.findByDisplayValue('Basmati Rice 5kg');
    expect(screen.queryByLabelText(/purchase price/i)).not.toBeInTheDocument();
    await userEvent.type(name, ' new');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(stub?.calls.some((call) => call.key.startsWith('PATCH'))).toBe(true));
    const body = stub.calls.find((call) => call.key.startsWith('PATCH'))?.body as Record<string, unknown>;
    expect(body.name).toBe('Basmati Rice 5kg new');
    expect(body).not.toHaveProperty('purchasePrice');
  });

  it('still asks what a new product cost, since there is nothing stored to reveal', async () => {
    stub = stubFetch(BASE);
    renderForm('/products/new');

    expect(await screen.findByLabelText(/purchase price/i)).toBeInTheDocument();
  });
});

describe('supplier balances for an order booker', () => {
  const balance = {
    partyId: 'p1',
    name: 'Metro Foods',
    phone: null,
    balance: '40000',
    creditLimit: null,
    lastMovementAt: '2026-09-01T09:00:00.000Z',
    active: true,
  };
  const outstanding = {
    status: 200,
    body: {
      data: [balance],
      meta: {
        total: 1,
        page: 1,
        pageSize: 15,
        pageCount: 1,
        summary: { totalOutstanding: '40000', totalAdvance: '0', partiesOwing: 1, partiesInAdvance: 0 },
      },
    },
  };

  it('offers no supplier statement, which would list what each delivery cost', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(booker),
      'GET /api/business': business,
      'GET /api/credits/customers': outstanding,
      'GET /api/credits/suppliers': outstanding,
      'GET /api/recovery-areas': page([]),
      'GET /api/whatsapp/status': dataResponse({ available: false }),
    });
    renderWithProviders(<PaymentsPage />, { user: booker });

    // Their customers' statements stay.
    await screen.findByRole('link', { name: /ledger/i });
    await userEvent.click(screen.getByRole('tab', { name: 'Supplier credits' }));
    await screen.findByText('Metro Foods');
    expect(screen.queryByRole('link', { name: /ledger/i })).not.toBeInTheDocument();
  });
});
