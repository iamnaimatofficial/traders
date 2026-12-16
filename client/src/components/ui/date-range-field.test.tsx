import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DateRangeField } from './date-range-field';

/**
 * The date range control.
 *
 * Worth covering directly: the calendar and its presets are the one part of the
 * redesign with real behaviour rather than styling, and the screens that use it
 * only ever exercise the typed inputs.
 */

/** Drives the component the way a screen does, so a change is reflected back. */
function Harness({ showLabels = false }: { showLabels?: boolean } = {}) {
  const [range, setRange] = useState({ from: '', to: '' });
  return (
    <>
      <DateRangeField showLabels={showLabels} from={range.from} to={range.to} onChange={setRange} />
      <output data-testid="value">{`${range.from}|${range.to}`}</output>
    </>
  );
}

const value = () => screen.getByTestId('value').textContent;

describe('DateRangeField', () => {
  it('names both inputs so the range is reachable without pointing at a calendar', () => {
    render(<DateRangeField from="" to="" onChange={vi.fn()} fromLabel="Invoices from date" toLabel="Invoices to date" />);

    expect(screen.getByLabelText('Invoices from date')).toBeInTheDocument();
    expect(screen.getByLabelText('Invoices to date')).toBeInTheDocument();
  });

  it('uses visible labels when the toolbar labels its controls visibly', () => {
    render(<Harness showLabels />);

    // Still located by name — the label is associated, not merely adjacent.
    expect(screen.getByLabelText('From')).toBeInTheDocument();
    expect(screen.getByText('To')).toBeInTheDocument();
  });

  it('reports a typed date as an ISO string, once it is finished', async () => {
    render(<Harness />);

    await userEvent.type(screen.getByLabelText('From'), '01-06-2026');
    // Not on every key: a list behind the range would refetch for `0`, `01`, `01-`.
    expect(value()).toBe('|');

    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(value()).toBe('2026-06-01|'));
  });

  it('puts a date that is not a day back, and keeps the other end', async () => {
    render(<Harness />);

    await userEvent.type(screen.getByLabelText('From'), '01-06-2026{Enter}');
    await userEvent.type(screen.getByLabelText('To'), '31-02-2026{Enter}');

    expect(value()).toBe('2026-06-01|');
    expect(screen.getByLabelText('To')).toHaveValue('');
  });

  it('has one calendar for both ends, not one for each', () => {
    render(<Harness />);

    expect(screen.getAllByRole('button', { name: /calendar|date range/i })).toHaveLength(1);
  });

  it('keeps the calendar closed until it is asked for', async () => {
    render(<Harness />);

    const trigger = screen.getByRole('button', { name: 'Choose a date range' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog', { name: 'Date range' })).not.toBeInTheDocument();

    await userEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Date range' })).toBeInTheDocument();
  });

  it('sets both ends of the range from a single preset', async () => {
    render(<Harness />);

    await userEvent.click(screen.getByRole('button', { name: 'Choose a date range' }));
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = new Date();
    const iso = `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, '0')}-${`${today.getDate()}`.padStart(2, '0')}`;

    // A preset that filled only one end would silently produce an open-ended
    // range, which is a different report from the one the label promises.
    await waitFor(() => expect(value()).toBe(`${iso}|${iso}`));
    // Choosing a preset is a complete answer, so the panel closes.
    expect(screen.queryByRole('dialog', { name: 'Date range' })).not.toBeInTheDocument();
  });

  it('picks a range by clicking two days in the calendar', async () => {
    render(<Harness />);

    await userEvent.click(screen.getByRole('button', { name: 'Choose a date range' }));

    // Days from the neighbouring months are shown but belong to another month,
    // so the two ends are taken from the month on display.
    const days = screen
      .getAllByRole('gridcell')
      .filter((day) => day.hasAttribute('data-day') && !day.hasAttribute('data-outside'));

    const first = days.at(0) as HTMLElement;
    const last = days.at(-1) as HTMLElement;
    expect(days.length).toBeGreaterThan(1);

    await userEvent.click(first.querySelector('button') as HTMLElement);
    await userEvent.click(last.querySelector('button') as HTMLElement);

    // Asserted against the calendar's own `data-day`, which is the date the cell
    // represents. This is what catches a time-zone slip: reading the clicked
    // `Date` back as UTC would report the previous day everywhere behind UTC.
    await waitFor(() =>
      expect(value()).toBe(`${first.getAttribute('data-day')}|${last.getAttribute('data-day')}`),
    );
  });

  it('offers a clear only once a range is set, and empties both ends', async () => {
    render(<Harness />);

    expect(screen.queryByRole('button', { name: 'Clear the date range' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Choose a date range' }));
    await userEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => expect(value()).not.toBe('|'));

    await userEvent.click(screen.getByRole('button', { name: 'Clear the date range' }));

    await waitFor(() => expect(value()).toBe('|'));
  });

  it('closes on Escape', async () => {
    render(<Harness />);

    await userEvent.click(screen.getByRole('button', { name: 'Choose a date range' }));
    expect(screen.getByRole('dialog', { name: 'Date range' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Date range' })).not.toBeInTheDocument());
  });
});
