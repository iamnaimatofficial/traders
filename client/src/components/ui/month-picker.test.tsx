import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MonthPicker } from './month-picker';

/**
 * The month box. Payroll works in whole months, so there is no day to type:
 * the field names the month in words, and the calendar is twelve months and a
 * year, with a jump to other years.
 */

function Harness({ initial = '', ...props }: { initial?: string } & Partial<React.ComponentProps<typeof MonthPicker>>) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MonthPicker aria-label="Month" value={value} onChange={setValue} {...props} />
      <output data-testid="value">{value}</output>
    </>
  );
}

const field = () => screen.getByLabelText('Month') as HTMLInputElement;
const value = () => screen.getByTestId('value').textContent;
const panel = () => screen.queryByRole('dialog', { name: /choose a month/i });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MonthPicker', () => {
  it('names the month in words, and asks for one when there is none', () => {
    const { rerender } = render(<MonthPicker aria-label="Month" value="2026-10" onChange={vi.fn()} />);
    expect(field()).toHaveValue('October 2026');

    rerender(<MonthPicker aria-label="Month" value="" onChange={vi.fn()} />);
    expect(field()).toHaveValue('');
    expect(field()).toHaveAttribute('placeholder', 'Choose a month');
  });

  it('opens on the year of the month, with that month marked', async () => {
    render(<Harness initial="2026-03" />);

    await userEvent.click(field());

    const open = panel() as HTMLElement;
    expect(within(open).getByRole('button', { name: '2026' })).toBeInTheDocument();
    expect(within(open).getByRole('button', { name: 'March' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(open).getByRole('button', { name: 'April' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('opens on this year when there is no month yet', async () => {
    render(<Harness />);

    await userEvent.click(screen.getByRole('button', { name: /open calendar/i }));

    expect(within(panel() as HTMLElement).getByRole('button', { name: '2026' })).toBeInTheDocument();
  });

  it.each([['{Enter}'], [' '], ['{ArrowDown}']])('opens from the keyboard with %s', async (key) => {
    render(<Harness />);

    field().focus();
    await userEvent.keyboard(key);

    expect(panel()).toBeInTheDocument();
  });

  it('takes a month, closes, and gives focus back to the field', async () => {
    render(<Harness initial="2026-10" />);

    await userEvent.click(field());
    await userEvent.click(within(panel() as HTMLElement).getByRole('button', { name: 'February' }));

    expect(value()).toBe('2026-02');
    expect(field()).toHaveValue('February 2026');
    expect(panel()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('moves between years, and jumps to a far one', async () => {
    render(<Harness initial="2026-10" />);

    await userEvent.click(field());
    const open = panel() as HTMLElement;

    await userEvent.click(within(open).getByRole('button', { name: 'Previous year' }));
    expect(within(open).getByRole('button', { name: '2025' })).toBeInTheDocument();

    await userEvent.click(within(open).getByRole('button', { name: '2025' }));
    await userEvent.click(within(open).getByRole('button', { name: '2019' }));
    await userEvent.click(within(open).getByRole('button', { name: 'June' }));

    expect(value()).toBe('2019-06');
  });

  it('leaves the months out of range unclickable, and will not page past them', async () => {
    render(<Harness initial="2026-06" min="2026-03" max="2026-09" />);

    await userEvent.click(field());
    const open = panel() as HTMLElement;

    expect(within(open).getByRole('button', { name: 'February' })).toBeDisabled();
    expect(within(open).getByRole('button', { name: 'March' })).toBeEnabled();
    expect(within(open).getByRole('button', { name: 'September' })).toBeEnabled();
    expect(within(open).getByRole('button', { name: 'October' })).toBeDisabled();
    expect(within(open).getByRole('button', { name: 'Previous year' })).toBeDisabled();
    expect(within(open).getByRole('button', { name: 'Next year' })).toBeDisabled();
  });

  it('closes on Escape without changing the month', async () => {
    render(<Harness initial="2026-10" />);

    await userEvent.click(field());
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(panel()).not.toBeInTheDocument());
    expect(value()).toBe('2026-10');
    expect(field()).toHaveFocus();
  });

  it('can be switched off', () => {
    render(<Harness disabled />);

    expect(field()).toBeDisabled();
    expect(screen.getByRole('button', { name: /open calendar/i })).toBeDisabled();
  });
});
