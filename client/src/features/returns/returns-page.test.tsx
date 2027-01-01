import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { ReturnsPage } from './returns-page';
import type { ReturnStats, SalesReturn } from './returns.api';

const row: SalesReturn = {
  id: 'r9', returnNumber: 'RN-000009', date: '2026-12-27T10:00:00Z', status: 'POSTED', customerId: 'c', customerCode: 'C-88', customerName: 'New Karachi Mart',
  customerPhone: null, total: '4500.00', cashPaid: '500.00', offBalance: '4000.00', previousBalance: '41250.00', newBalance: '37250.00', notes: null, cancelReason: null,
  createdByName: 'Owner',
  items: [
    { id: 'i', productId: 'p', productName: 'Milk Pack', sku: 'MILK', unitName: 'pkt', conversion: '1', quantity: '12', unitPrice: '375.00', lineTotal: '4500.00', reason: 'EXPIRED', restocked: false, invoiceId: 'b', invoiceNumber: 'NT-002079' },
  ],
};
const stats: ReturnStats = {
  total: '4500.00', count: 1, sales: '90000.00', restocked: '0.00', lostAtCost: '3100.00', cashPaid: '500.00', offBalance: '4000.00',
  byReason: [{ reason: 'EXPIRED', amount: '4500.00' }], byProduct: [{ productId: 'p', name: 'Milk Pack', amount: '4500.00' }],
};

let stub: FetchStub | undefined;
afterEach(() => stub?.restore());

function open(user = administrator(), figures: ReturnStats = stats) {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:note', revokeObjectURL: () => undefined }));
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': dataResponse({ currency: 'PKR', slipPaper: 'OFF' }),
    'GET /api/sales-returns': { body: { data: [row], meta: { total: 1, page: 1, pageSize: 20, pageCount: 1 } } },
    'GET /api/sales-returns/stats': dataResponse(figures),
    'GET /api/sales-returns/r9': dataResponse(row),
    'GET /api/sales-returns/r9/pdf': dataResponse({ filename: 'RN-000009.pdf', contentType: 'application/pdf', data: btoa('%PDF-1.7') }),
    'POST /api/sales-returns/r9/cancel': dataResponse({ ...row, status: 'CANCELLED', cancelReason: 'Typed twice' }),
  });
  renderWithProviders(<ReturnsPage />, { user });
}

describe('ReturnsPage', () => {
  it('shows each return with its bill, reason and how it was given back', async () => {
    open();
    const line = (await screen.findByText('RN-000009')).closest('tr') as HTMLElement;
    expect(line).toHaveTextContent('New Karachi Mart');
    expect(line).toHaveTextContent('NT-002079');
    expect(line).toHaveTextContent('12 pkt Milk Pack. Expired');
    expect(within(line).getByText('Cash and balance')).toBeInTheDocument();
    expect(await screen.findByText('1 return, 5% of sales')).toBeInTheDocument();
    expect(screen.getByText('Lost to damage and expiry')).toBeInTheDocument();
  });

  it('asks the server for one reason', async () => {
    open();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: /filter by reason/i }), 'Expired');
    await waitFor(() => expect(stub?.calls.some((call) => call.url.includes('reason=EXPIRED'))).toBe(true));
  });

  it('cancels a return only with a reason', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'View RN-000009' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel return' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel RN-000009?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel return' }));
    expect(within(dialog).getByText('Write why you are cancelling it.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole('textbox', { name: /reason/i }), 'Typed twice');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel return' }));
    await waitFor(() => expect(stub?.calls.find((call) => call.key.endsWith('/cancel'))?.body).toEqual({ reason: 'Typed twice' }));
  });

  it('keeps cancelling, and costs, from those who may not', async () => {
    open(staffUser(), { ...stats, lostAtCost: undefined });
    await userEvent.click(await screen.findByRole('button', { name: 'View RN-000009' }));
    await screen.findByTitle(/RN-000009 preview/);
    expect(screen.queryByRole('button', { name: 'Cancel return' })).not.toBeInTheDocument();
    expect(screen.queryByText('Lost to damage and expiry')).not.toBeInTheDocument();
  });
});
