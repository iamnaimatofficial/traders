import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KpiBand, KpiCard } from './kpi-card';

const card = (label: string, value: string | number | undefined = '1', extra: Record<string, unknown> = {}) => (
  <KpiCard key={label} label={label} value={value} {...extra} />
);

describe('KpiCard', () => {
  it('keeps the label and the figure inside one card, with no <div> between them', () => {
    // The DOM contract the tile tests depend on: find a card by its label, then
    // read the figure from the nearest div. A wrapper div around either would
    // become that nearest div and the lookup would land in the wrong place.
    render(
      <KpiBand label="Totals">
        {card('Total sales', 'Rs 1,200.00', { detail: '3 invoices' })}
        {card('Credit', 'Rs 400.00')}
        {card('Cancelled', '2')}
        {card('Drafts', '0')}
      </KpiBand>,
    );

    const tile = screen.getByText('Total sales').closest('div') as HTMLElement;
    expect(tile).toHaveAttribute('data-slot', 'card');
    expect(within(tile).getByText('Rs 1,200.00')).toBeInTheDocument();
    expect(within(tile).getByText('3 invoices')).toBeInTheDocument();
    // …and a neighbouring card's figure is not inside it.
    expect(within(tile).queryByText('Rs 400.00')).not.toBeInTheDocument();
  });

  it('shows a dash for a figure that has not arrived, never a blank or a zero', () => {
    // Built directly: the `card` helper defaults its value, which would replace
    // the very `undefined` this case is about.
    render(
      <KpiBand label="Totals">
        <KpiCard label="Total sales" value={undefined} />
        {card('Credit')}
        {card('Cancelled')}
        {card('Drafts')}
      </KpiBand>,
    );

    const tile = screen.getByText('Total sales').closest('div') as HTMLElement;
    expect(within(tile).getByText('—')).toBeInTheDocument();
    expect(within(tile).queryByText('0')).not.toBeInTheDocument();
  });
});

describe('KpiBand', () => {
  const four = [card('Sales'), card('Paid'), card('Credit'), card('Cancelled')];
  const five = [...four, card('Drafts')];

  it('says what the figures cover, so a total can be trusted', () => {
    render(
      <KpiBand label="Sales totals" scope={['Today', 'Iqbal Town']}>
        {four}
      </KpiBand>,
    );

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('Today')).toBeInTheDocument();
    expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument();
  });

  it('announces the scope politely without claiming the page’s one "status" role', () => {
    // Screens own role="status" for their own confirmations. A second one makes
    // `getByRole('status')` ambiguous — and a screen reader's "which status?"
    // just as much — so the caption is a live region without being one.
    render(
      <>
        <p role="status">Stock recorded.</p>
        <KpiBand label="Sales totals" scope={['Today']} isPending>
          {four}
        </KpiBand>
      </>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Stock recorded.');
    expect(screen.getByText('Showing').closest('p')).toHaveAttribute('aria-live', 'polite');
  });

  it('shows bars and no labels while the first answer is awaited', () => {
    // A label that appeared a commit before its figure would let a test — or a
    // fast reader — find the card and read an empty value.
    render(
      <KpiBand label="Sales totals" isPending>
        {four}
      </KpiBand>,
    );

    expect(screen.queryByText('Sales')).not.toBeInTheDocument();
    expect(screen.queryByText('Paid')).not.toBeInTheDocument();
    expect(screen.getByText('Loading figures…')).toBeInTheDocument();
    expect(screen.getByLabelText('Sales totals')).toHaveAttribute('aria-busy', 'true');
  });

  it('reports a failure in words and offers a retry', async () => {
    const onRetry = vi.fn();
    render(
      <KpiBand label="Sales totals" isError onRetry={onRetry}>
        {four}
      </KpiBand>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('The figures could not be loaded.');
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledOnce();
    // No half-drawn cards beside the error.
    expect(screen.queryByText('Sales')).not.toBeInTheDocument();
  });

  it('keeps the old figures up, marked busy, while a new filter’s answer loads', () => {
    render(
      <KpiBand label="Sales totals" isRefreshing>
        {four}
      </KpiBand>,
    );

    // The previous answer is still readable…
    expect(screen.getByText('Sales')).toBeInTheDocument();
    // …but flagged as in flux, so it is not mistaken for the new one.
    expect(screen.getByLabelText('Sales totals')).toHaveAttribute('aria-busy', 'true');
  });

  it('draws no icon, glow or watermark', () => {
    const { container } = render(<KpiBand label="Totals">{four}</KpiBand>);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('is not busy once the answer is in', () => {
    render(<KpiBand label="Sales totals">{four}</KpiBand>);
    expect(screen.getByLabelText('Sales totals')).toHaveAttribute('aria-busy', 'false');
  });

  it('gives the first two of five cards the larger headline treatment', () => {
    // Five do not divide a row evenly; they become two wide cards over three. The
    // wide ones carry the headline figures, so they get the larger type.
    const { container } = render(<KpiBand label="Totals">{five}</KpiBand>);

    const values = [...container.querySelectorAll('p.tabular')];
    expect(values).toHaveLength(5);
    expect(values.map((value) => value.classList.contains('kpi-value-hero'))).toEqual([true, true, false, false, false]);
    expect(values.slice(2).every((value) => value.classList.contains('kpi-value'))).toBe(true);
  });

  it('leaves four cards equal', () => {
    const { container } = render(<KpiBand label="Totals">{four}</KpiBand>);

    const values = [...container.querySelectorAll('p.tabular')];
    expect(values.every((value) => value.classList.contains('kpi-value'))).toBe(true);
  });

  it('ignores a card that is conditionally absent rather than leaving a hole', () => {
    const showCancelled = false;
    render(
      <KpiBand label="Totals">
        {card('Sales')}
        {card('Paid')}
        {card('Credit')}
        {showCancelled && card('Cancelled')}
      </KpiBand>,
    );

    expect(screen.getAllByText(/^(Sales|Paid|Credit)$/)).toHaveLength(3);
    expect(screen.queryByText('Cancelled')).not.toBeInTheDocument();
  });

  it('colours a figure only when the figure itself is a state', () => {
    render(
      <KpiBand label="Totals">
        {card('Over limit', '3', { tone: 'danger' })}
        {card('Customers', '40')}
        {card('A', '1')}
        {card('B', '2')}
      </KpiBand>,
    );

    expect(screen.getByText('3')).toHaveClass('text-danger');
    expect(screen.getByText('40')).toHaveClass('text-ink');
  });
});
