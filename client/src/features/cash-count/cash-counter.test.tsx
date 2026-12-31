import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@/components/ui/toaster';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { renderWithProviders } from '@/test/render';
import { CashCounter } from './cash-counter';
import type { CashCountRecord } from './cash-count.api';

const ID = '11111111-1111-4111-8111-111111111111';
const person = { id: 'u1', name: 'Bilal Ahmed' };

const record = (over: Partial<CashCountRecord> = {}): CashCountRecord => ({
  id: ID,
  status: 'FINAL',
  use: 'DRAWER',
  lines: [{ denomination: 1000, quantity: 9 }],
  noteCount: 9,
  cashTotal: '9000',
  bankAmount: '0',
  grandTotal: '9000',
  difference: '-350',
  note: null,
  countedByName: 'Bilal Ahmed',
  at: '2026-12-31T13:42:00.000Z',
  ...over,
});

let stub: FetchStub | undefined;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(ID);
});
afterEach(() => {
  stub?.restore();
  vi.restoreAllMocks();
});

const open = async (routes: RouteMap = {}) => {
  stub = stubFetch({ 'GET /api/cash-counts/now': dataResponse({ inHand: '9350' }), ...routes });
  const user = userEvent.setup();
  renderWithProviders(
    <>
      <CashCounter user={person} shopName="Hassan Hardware" />
      <Toaster />
    </>,
    { withSession: false },
  );
  await user.click(screen.getByRole('button', { name: 'Count cash' }));
  return user;
};
const notes = (note: string) => screen.getByLabelText(`Number of Rs ${note} notes`);
const total = () => screen.getByRole('status', { name: 'Total cash' });
const sent = (key: string) => stub?.calls.filter((call) => call.key === key) ?? [];

describe('counting', () => {
  it('totals as it is typed, and Enter moves to the next note', async () => {
    const user = await open();
    await user.type(notes('5,000'), '2{Enter}');
    expect(notes('1,000')).toHaveFocus();
    await user.keyboard('4');
    expect(total()).toHaveTextContent('Rs 14,000');
  });

  it('refuses letters and minus signs, and + adds one', async () => {
    const user = await open();
    await user.type(notes('100'), 'a3');
    expect(notes('100')).toHaveValue('3');
    await user.keyboard('+');
    expect(notes('100')).toHaveValue('4');
  });

  it('keeps the bank amount apart from the cash', async () => {
    const user = await open();
    await user.type(notes('1,000'), '1');
    await user.type(screen.getByLabelText('Bank amount'), '2500');
    expect(total()).toHaveTextContent('Rs 1,000');
    expect(screen.getByText('Rs 3,500')).toBeInTheDocument();
  });

  it('adds entries by amount, and will not round one that does not divide', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add cash entry' }));
    const panel = within(screen.getByRole('region', { name: 'Add cash entry' }));
    await user.click(panel.getByRole('radio', { name: /1,000/ }));
    await user.type(panel.getByLabelText('Amount'), '10500');

    expect(panel.getByText("Rs 10,500 can't be made from Rs 1,000 notes.")).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'Add entry' })).toBeDisabled();

    await user.click(panel.getByRole('button', { name: 'Use Rs 10,000' }));
    await user.click(panel.getByRole('button', { name: 'Add entry' }));
    expect(total()).toHaveTextContent('Rs 10,000');
  });

  it('keeps the row being retyped in the breakdown', async () => {
    const user = await open();
    await user.type(notes('500'), '8');
    const field = screen.getByLabelText('Quantity of Rs 500');
    await user.clear(field);
    await user.type(field, '12');
    expect(total()).toHaveTextContent('Rs 6,000');
  });

  it('can take a reset back', async () => {
    const user = await open();
    await user.type(notes('500'), '2');
    await user.click(screen.getByRole('button', { name: 'Reset count' }));
    expect(total()).toHaveTextContent('Rs 0');
    await user.click(screen.getByRole('button', { name: 'Undo reset' }));
    expect(total()).toHaveTextContent('Rs 1,000');
  });

  it('is still there after the window is closed', async () => {
    const user = await open();
    await user.type(notes('500'), '2');
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await user.keyboard('{Alt>}c{/Alt}');
    expect(total()).toHaveTextContent('Rs 1,000');
  });
});

describe('finalizing', () => {
  const finalizeKey = `POST /api/cash-counts/${ID}/finalize`;

  it('sends the drawer with the figure it was compared with', async () => {
    const user = await open({ [finalizeKey]: dataResponse(record()) });
    await user.type(notes('1,000'), '9');
    expect(await screen.findByText('Rs 350 short')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finalize cash count' }));

    const dialog = within(screen.getByRole('dialog', { name: 'Finalize cash count?' }));
    await user.type(dialog.getByLabelText('Reason for the difference'), 'Wrong change');
    await user.click(dialog.getByRole('button', { name: 'Finalize' }));

    expect(await screen.findByText('Cash count finalized')).toBeInTheDocument();
    expect(sent(finalizeKey)[0]?.body).toEqual({
      lines: [{ denomination: 1000, quantity: 9 }],
      bankAmount: '0',
      use: 'DRAWER',
      expectedCash: '9350',
      note: 'Wrong change',
    });
    expect(screen.queryByRole('dialog', { name: 'Count cash' })).toBeNull();
  });

  it('shows what extra cash comes to on top', async () => {
    const user = await open({ [finalizeKey]: dataResponse(record({ use: 'EXTRA', difference: null })) });
    await user.type(notes('1,000'), '1');
    await user.click(screen.getByRole('button', { name: 'Finalize cash count' }));
    await user.click(await screen.findByRole('radio', { name: /Extra cash/ }));
    expect(await screen.findByText('Rs 10,350')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finalize' }));
    await waitFor(() => expect(sent(finalizeKey)[0]?.body).toMatchObject({ use: 'EXTRA' }));
  });

  it('only keeps the count when it is not to be added', async () => {
    const user = await open({ [finalizeKey]: dataResponse(record({ use: 'NONE', difference: null })) });
    await user.type(notes('1,000'), '1');
    await user.click(screen.getByRole('switch', { name: "Add to today's cash" }));
    await user.click(screen.getByRole('button', { name: 'Finalize cash count' }));
    expect(screen.queryByText('What is this cash?')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Finalize' }));
    await waitFor(() => expect(sent(finalizeKey)[0]?.body).toMatchObject({ use: 'NONE' }));
  });

  it('keeps the count and shows the new figure when cash moved meanwhile', async () => {
    let inHand = '9350';
    const user = await open({
      'GET /api/cash-counts/now': () => dataResponse({ inHand }),
      [finalizeKey]: () => {
        inHand = '9500';
        return errorResponse(409, 'CONFLICT', "Today's cash changed while you were counting.");
      },
    });
    await user.type(notes('1,000'), '9');
    await screen.findByText('Rs 350 short');
    await user.click(screen.getByRole('button', { name: 'Finalize cash count' }));
    await user.click(screen.getByRole('button', { name: 'Finalize' }));

    expect(await screen.findByText("Today's cash changed while you were counting.")).toBeInTheDocument();
    expect(await screen.findByText(/^Rs 500 short\./)).toBeInTheDocument();
    expect(total()).toHaveTextContent('Rs 9,000');
  });

  it("does not finalize the drawer without knowing today's cash", async () => {
    const user = await open({ 'GET /api/cash-counts/now': errorResponse(500, 'INTERNAL', 'Broken') });
    await user.type(notes('1,000'), '9');
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finalize cash count' }));
    expect(screen.getByRole('button', { name: 'Finalize' })).toBeDisabled();
  });
});

describe('drafts and past counts', () => {
  const draft = record({ status: 'DRAFT', use: null, difference: null });
  const list = (...rows: CashCountRecord[]) => ({
    body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 20, pageCount: 1 } },
  });

  it('saves a draft and clears the counter', async () => {
    const user = await open({ [`PUT /api/cash-counts/${ID}`]: dataResponse(draft) });
    await user.type(notes('1,000'), '9');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Count cash' }));
    expect(total()).toHaveTextContent('Rs 0');
  });

  it('carries on with a draft', async () => {
    const user = await open({ 'GET /api/cash-counts': list(draft) });
    await user.click(screen.getByRole('button', { name: 'Past counts' }));
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(notes('1,000')).toHaveValue('9');
  });

  it('will not replace a count being made with a draft', async () => {
    const user = await open({ 'GET /api/cash-counts': list({ ...draft, id: 'another' }) });
    await user.type(notes('500'), '1');
    await user.click(screen.getByRole('button', { name: 'Past counts' }));
    expect(await screen.findByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('shows the report of a finalized count before printing it', async () => {
    const user = await open({ 'GET /api/cash-counts': list(record()) });
    await user.click(screen.getByRole('button', { name: 'Past counts' }));
    await user.click(await screen.findByRole('button', { name: 'Print' }));
    const paper = within(screen.getByRole('dialog', { name: 'Print report' }));
    expect(paper.getByText('Hassan Hardware')).toBeInTheDocument();
    expect(paper.getByText('Rs 350 short')).toBeInTheDocument();
  });
});
