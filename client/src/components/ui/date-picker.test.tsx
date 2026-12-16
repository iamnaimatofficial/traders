import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatePicker } from './date-picker';
import { Dialog } from './dialog';

/**
 * The date box: a typed field with a calendar beside it.
 *
 * The browser's own date control is gone from the app. What replaces it has to
 * keep the two things that control did well — a date can be typed straight in,
 * and an impossible one is refused — and add what it never had: a calendar that
 * opens where the eye is, jumps to any month or year, and works the same on every
 * browser and in the dark theme.
 */

function Harness({
  initial = '',
  onValue,
  ...props
}: { initial?: string; onValue?: (value: string) => void } & Partial<React.ComponentProps<typeof DatePicker>>) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <DatePicker
        aria-label="Paid on"
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue?.(next);
        }}
        {...props}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const field = () => screen.getByLabelText('Paid on') as HTMLInputElement;
const value = () => screen.getByTestId('value').textContent;
const opener = () => screen.getByRole('button', { name: /open calendar/i });
const calendar = () => screen.queryByRole('dialog', { name: /choose a date/i });
const day = (iso: string) => document.querySelector(`[data-day="${iso}"] button`) as HTMLButtonElement;

beforeEach(() => {
  // Only the clock: the calendar opens on today's month.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the typed field', () => {
  it('shows the date day first, and a hint when there is none', () => {
    const { rerender } = render(<DatePicker aria-label="Paid on" value="2026-12-15" onChange={vi.fn()} />);
    expect(field()).toHaveValue('15-12-2026');

    rerender(<DatePicker aria-label="Paid on" value="" onChange={vi.fn()} />);
    expect(field()).toHaveValue('');
    expect(field()).toHaveAttribute('placeholder', 'dd-mm-yyyy');
  });

  it('follows the value when the screen changes it from outside', () => {
    const { rerender } = render(<DatePicker aria-label="Paid on" value="2026-12-15" onChange={vi.fn()} />);
    rerender(<DatePicker aria-label="Paid on" value="2026-01-02" onChange={vi.fn()} />);

    expect(field()).toHaveValue('02-01-2026');
  });

  it('reports a typed date once it is finished, not on every key', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);

    await userEvent.type(field(), '01-06-2026');
    expect(onValue).not.toHaveBeenCalled();

    await userEvent.keyboard('{Enter}');

    expect(onValue).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenCalledWith('2026-06-01');
    expect(field()).toHaveValue('01-06-2026');
  });

  it('takes the date when the field is left, too', async () => {
    render(<Harness />);

    await userEvent.type(field(), '1/6/2026');
    await userEvent.tab();

    expect(value()).toBe('2026-06-01');
    expect(field()).toHaveValue('01-06-2026');
  });

  it.each([
    ['01062026', '2026-06-01'],
    ['2026-06-01', '2026-06-01'],
    ['1.6.26', '2026-06-01'],
  ])('reads %s', async (typed, iso) => {
    render(<Harness />);

    await userEvent.type(field(), typed);
    await userEvent.tab();

    expect(value()).toBe(iso);
  });

  it('puts the old date back when what was typed is not a day', async () => {
    const onValue = vi.fn();
    render(<Harness initial="2026-12-15" onValue={onValue} />);

    await userEvent.clear(field());
    await userEvent.type(field(), '31-02-2026');
    await userEvent.tab();

    expect(onValue).not.toHaveBeenCalled();
    expect(field()).toHaveValue('15-12-2026');
    expect(value()).toBe('2026-12-15');
  });

  it('puts the old date back when what was typed is out of range', async () => {
    const onValue = vi.fn();
    render(<Harness initial="2026-12-10" max="2026-12-15" onValue={onValue} />);

    await userEvent.clear(field());
    await userEvent.type(field(), '20-12-2026');
    await userEvent.tab();

    expect(onValue).not.toHaveBeenCalled();
    expect(field()).toHaveValue('10-12-2026');

    await userEvent.clear(field());
    await userEvent.type(field(), '15-12-2026');
    await userEvent.tab();

    expect(value()).toBe('2026-12-15');
  });

  it('empties the value when the field is emptied', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.clear(field());
    await userEvent.tab();

    expect(value()).toBe('');
  });

  it('hands over the blur, so a form can mark the field as touched', async () => {
    const onBlur = vi.fn();
    render(<Harness onBlur={onBlur} />);

    await userEvent.click(field());
    await userEvent.tab();

    expect(onBlur).toHaveBeenCalled();
  });

  it('passes a form field its id, its description and its error state', () => {
    render(<DatePicker id="paid-on" value="" onChange={vi.fn()} aria-describedby="why" aria-invalid />);

    const input = document.getElementById('paid-on') as HTMLInputElement;
    expect(input).toHaveAttribute('aria-describedby', 'why');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('can be switched off, calendar and all', () => {
    render(<Harness disabled />);

    expect(field()).toBeDisabled();
    expect(opener()).toBeDisabled();
  });
});

describe('the calendar', () => {
  it('stays shut until it is asked for', async () => {
    render(<Harness />);

    expect(calendar()).not.toBeInTheDocument();
    expect(opener()).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(opener());

    expect(calendar()).toBeInTheDocument();
    expect(opener()).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens on the month of the date, with that day marked', async () => {
    render(<Harness initial="2026-03-10" />);

    await userEvent.click(opener());

    expect(within(calendar() as HTMLElement).getByRole('button', { name: 'March 2026' })).toBeInTheDocument();
    expect(day('2026-03-10').closest('[data-day]')).toHaveAttribute('data-selected', 'true');
  });

  it('opens on this month when there is no date yet', async () => {
    render(<Harness />);

    await userEvent.click(opener());

    expect(within(calendar() as HTMLElement).getByRole('button', { name: 'December 2026' })).toBeInTheDocument();
  });

  it('opens from the keyboard with the down arrow', async () => {
    render(<Harness />);

    await userEvent.click(field());
    await userEvent.keyboard('{ArrowDown}');

    expect(calendar()).toBeInTheDocument();
  });

  it('takes a day, closes, and gives focus back to the field', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    await userEvent.click(day('2026-12-24'));

    expect(value()).toBe('2026-12-24');
    expect(field()).toHaveValue('24-12-2026');
    expect(calendar()).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it('moves between months with the arrows', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    const panel = calendar() as HTMLElement;

    await userEvent.click(within(panel).getByRole('button', { name: 'Next month' }));
    expect(within(panel).getByRole('button', { name: 'January 2027' })).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'Previous month' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Previous month' }));
    expect(within(panel).getByRole('button', { name: 'November 2026' })).toBeInTheDocument();
  });

  it('jumps to a month and a year without paging there', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    const panel = calendar() as HTMLElement;

    // The heading opens the months of the year, and the year opens the years.
    await userEvent.click(within(panel).getByRole('button', { name: 'December 2026' }));
    await userEvent.click(within(panel).getByRole('button', { name: '2026' }));
    await userEvent.click(within(panel).getByRole('button', { name: '2019' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'March' }));

    expect(within(panel).getByRole('button', { name: 'March 2019' })).toBeInTheDocument();
    await userEvent.click(day('2019-03-08'));
    expect(value()).toBe('2019-03-08');
  });

  it('leaves the days out of range unclickable', async () => {
    render(<Harness initial="2026-12-10" min="2026-12-05" max="2026-12-20" />);

    await userEvent.click(opener());

    expect(day('2026-12-04')).toBeDisabled();
    expect(day('2026-12-05')).toBeEnabled();
    expect(day('2026-12-20')).toBeEnabled();
    expect(day('2026-12-21')).toBeDisabled();
  });

  it('will not page past the last month that has a day in range', async () => {
    render(<Harness initial="2026-12-10" min="2026-12-05" max="2026-12-20" />);

    await userEvent.click(opener());
    const panel = calendar() as HTMLElement;

    expect(within(panel).getByRole('button', { name: 'Next month' })).toBeDisabled();
    expect(within(panel).getByRole('button', { name: 'Previous month' })).toBeDisabled();
  });

  it('picks today in one press', async () => {
    render(<Harness initial="2026-01-02" />);

    await userEvent.click(opener());
    await userEvent.click(within(calendar() as HTMLElement).getByRole('button', { name: 'Today' }));

    expect(value()).toBe('2026-12-15');
    expect(calendar()).not.toBeInTheDocument();
  });

  it('does not offer today when today is out of range', async () => {
    render(<Harness initial="2026-12-10" max="2026-12-12" />);

    await userEvent.click(opener());

    expect(within(calendar() as HTMLElement).getByRole('button', { name: 'Today' })).toBeDisabled();
  });

  it('offers a clear only where the date may be taken away', async () => {
    const { rerender } = render(<DatePicker aria-label="Paid on" value="2026-12-15" onChange={vi.fn()} />);
    await userEvent.click(opener());
    expect(within(calendar() as HTMLElement).queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    rerender(<DatePicker aria-label="Paid on" value="2026-12-15" onChange={vi.fn()} clearable />);
    await userEvent.click(opener());
    expect(within(calendar() as HTMLElement).getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('clears the date', async () => {
    render(<Harness initial="2026-12-15" clearable />);

    await userEvent.click(opener());
    await userEvent.click(within(calendar() as HTMLElement).getByRole('button', { name: 'Clear' }));

    expect(value()).toBe('');
    expect(field()).toHaveValue('');
    expect(calendar()).not.toBeInTheDocument();
  });

  it('closes on Escape and gives focus back to the field', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    expect(calendar()).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(calendar()).not.toBeInTheDocument());
    expect(field()).toHaveFocus();
    expect(value()).toBe('2026-12-15');
  });

  it('closes on a press anywhere else', async () => {
    render(
      <>
        <button type="button">Elsewhere</button>
        <Harness initial="2026-12-15" />
      </>,
    );

    await userEvent.click(opener());
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));

    await waitFor(() => expect(calendar()).not.toBeInTheDocument());
  });

  it('does not close on a press inside it', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    await userEvent.click(within(calendar() as HTMLElement).getByRole('button', { name: 'Next month' }));

    expect(calendar()).toBeInTheDocument();
  });

  it('commits a half-typed date before the calendar takes over', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.clear(field());
    await userEvent.type(field(), '02-01-2027');
    await userEvent.click(opener());

    expect(value()).toBe('2027-01-02');
    expect(within(calendar() as HTMLElement).getByRole('button', { name: 'January 2027' })).toBeInTheDocument();
  });
});

describe('inside a dialog', () => {
  it('keeps Escape for the calendar while it is open, so the dialog is not lost with it', async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Record a payment">
        <Harness initial="2026-12-15" />
      </Dialog>,
    );

    await userEvent.click(opener());
    expect(calendar()).toBeInTheDocument();

    // A dialog treats Escape as "close me". The key press must be taken first,
    // by the calendar, or a half-filled form is thrown away along with it.
    const open = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(open);
    expect(open.defaultPrevented).toBe(true);
    await waitFor(() => expect(calendar()).not.toBeInTheDocument());

    // With nothing open, the key is the dialog's again.
    const shut = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field().dispatchEvent(shut);
    expect(shut.defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('can still be used', async () => {
    render(
      <Dialog open onClose={vi.fn()} title="Record a payment">
        <Harness initial="2026-12-15" />
      </Dialog>,
    );

    await userEvent.click(opener());
    await userEvent.click(day('2026-12-02'));

    expect(value()).toBe('2026-12-02');
  });
});

describe('with a phone', () => {
  it('sets the field to numbers, so the keypad is the number pad', () => {
    render(<Harness />);

    expect(field()).toHaveAttribute('inputmode', 'numeric');
    expect(field()).toHaveAttribute('autocomplete', 'off');
  });

  it('does not let the typed text be pushed around by the calendar being open', async () => {
    render(<Harness initial="2026-12-15" />);

    await userEvent.click(opener());
    fireEvent.change(field(), { target: { value: '16-12-2026' } });

    // Edited text is a draft until it is committed; the value has not moved.
    expect(value()).toBe('2026-12-15');
  });
});
