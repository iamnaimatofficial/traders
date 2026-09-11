import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Combobox } from './combobox';
import type { ComboboxOption } from './combobox';

/**
 * The searchable select.
 *
 * What is worth pinning here is the behaviour a till depends on: that it can be
 * driven without a mouse, that it searches the fields a person actually
 * remembers rather than only the label, and that the "add a new one" row is
 * part of the keyboard sequence instead of a mouse-only afterthought.
 */

const OPTIONS: ComboboxOption[] = [
  { value: 'c1', label: 'Ali Traders', description: '0300 1234567 · Iqbal Town', keywords: '03001234567 Iqbal Town' },
  { value: 'c2', label: 'Bilal General Store', description: '0321 9876543', keywords: '03219876543' },
  { value: 'c3', label: 'Hassan Mart', description: 'Block C, Cantt Bazaar', keywords: 'Block C Cantt Bazaar' },
];

/** Controlled, like every real use of it. */
function Harness(props: Partial<React.ComponentProps<typeof Combobox>> = {}) {
  const [value, setValue] = useState('');
  return (
    <>
      <label htmlFor="customer">Customer</label>
      <Combobox
        id="customer"
        value={value}
        onChange={setValue}
        options={OPTIONS}
        placeholder="Search customers…"
        {...props}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const field = () => screen.getByLabelText('Customer');
const chosen = () => screen.getByTestId('value').textContent;

describe('Combobox', () => {
  it('opens on focus and lists everything before anything is typed', async () => {
    render(<Harness />);
    await userEvent.click(field());

    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(field()).toHaveAttribute('aria-expanded', 'true');
  });

  it('searches the description and keywords, not only the label', async () => {
    // The point of the control: a shopkeeper knows the phone number or the
    // street, not the position in an alphabetical list.
    render(<Harness />);
    await userEvent.click(field());

    await userEvent.type(field(), '9876543');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Bilal General Store');

    await userEvent.clear(field());
    await userEvent.type(field(), 'cantt');
    expect(screen.getByRole('option')).toHaveTextContent('Hassan Mart');
  });

  it('matches words in any order, so a half-remembered name and number still find the row', async () => {
    render(<Harness />);
    await userEvent.click(field());
    await userEvent.type(field(), 'iqbal ali');

    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Ali Traders');
  });

  it('can be driven entirely from the keyboard', async () => {
    // Focusing already opens the list with the first row highlighted, so one
    // ArrowDown reaches the second. That is the behaviour a till wants: tab to
    // the field and start typing or arrowing, never a keystroke spent opening.
    render(<Harness />);
    field().focus();

    await userEvent.keyboard('{ArrowDown}{Enter}');

    expect(chosen()).toBe('c2');
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    expect(field()).toHaveValue('Bilal General Store');
  });

  it('keeps focus on the input and points aria-activedescendant at the highlighted row', async () => {
    // This is what lets a screen reader announce the highlighted option while
    // the user is still typing: focus never moves into the list.
    render(<Harness />);
    // Tabbing in is enough to open it — no keystroke is spent on that.
    await userEvent.tab();

    expect(field()).toHaveFocus();
    const first = field().getAttribute('aria-activedescendant');
    expect(document.getElementById(first as string)).toHaveTextContent('Ali Traders');

    await userEvent.keyboard('{ArrowDown}');
    expect(field()).toHaveFocus();
    const second = field().getAttribute('aria-activedescendant');
    expect(document.getElementById(second as string)).toHaveTextContent('Bilal General Store');
  });

  it('shows the chosen label when closed, and searches from empty when reopened', async () => {
    // Reopening must not make the user delete the old value before they can
    // search for a new one; the previous choice becomes the placeholder.
    render(<Harness />);
    await userEvent.click(field());
    await userEvent.click(await screen.findByRole('option', { name: /ali traders/i }));

    expect(field()).toHaveValue('Ali Traders');

    await userEvent.click(field());
    expect(field()).toHaveValue('');
    expect(field()).toHaveAttribute('placeholder', 'Ali Traders');
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });

  it('says so when nothing matches, quoting what was typed', async () => {
    render(<Harness emptyMessage="No customer matches “{term}”." />);
    await userEvent.click(field());
    await userEvent.type(field(), 'zzzz');

    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No customer matches “zzzz”.')).toBeInTheDocument();
  });

  it('closes on Escape without clearing the choice', async () => {
    render(<Harness />);
    field().focus();
    // Enter with nothing moved takes the first row.
    await userEvent.keyboard('{Enter}');
    await userEvent.click(field());
    await userEvent.keyboard('{Escape}');

    expect(field()).toHaveAttribute('aria-expanded', 'false');
    expect(chosen()).toBe('c1');
  });

  it('clears only when asked, and only when clearing is offered', async () => {
    render(<Harness allowClear />);
    await userEvent.click(field());
    await userEvent.click(await screen.findByRole('option', { name: /ali traders/i }));

    await userEvent.click(screen.getByRole('button', { name: /clear selection/i }));
    expect(chosen()).toBe('');
  });

  it('offers no clear button unless allowClear is set', async () => {
    render(<Harness />);
    await userEvent.click(field());
    await userEvent.click(await screen.findByRole('option', { name: /ali traders/i }));

    expect(screen.queryByRole('button', { name: /clear selection/i })).not.toBeInTheDocument();
  });

  describe('the quick-add row', () => {
    it('hands over what was typed, so the form it opens starts part-filled', async () => {
      const onSelect = vi.fn();
      render(<Harness quickAdd={{ label: 'Add a new customer', onSelect }} />);

      await userEvent.click(field());
      await userEvent.type(field(), 'Naimat Store');
      await userEvent.click(screen.getByRole('option', { name: /add a new customer/i }));

      expect(onSelect).toHaveBeenCalledWith('Naimat Store');
    });

    it('is reachable by keyboard, past the end of the results', async () => {
      const onSelect = vi.fn();
      render(<Harness quickAdd={{ label: 'Add a new customer', onSelect }} />);

      field().focus();
      // Focus highlights the first of three options; three moves reach the
      // quick-add row that sits after them.
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');

      expect(onSelect).toHaveBeenCalledWith('');
    });

    it('stays reachable when the search matched nothing — which is when it is needed most', async () => {
      const onSelect = vi.fn();
      render(<Harness quickAdd={{ label: 'Add a new customer', onSelect }} />);

      await userEvent.click(field());
      await userEvent.type(field(), 'Brand New Shop');
      expect(screen.queryAllByRole('option', { name: /traders|store|mart/i })).toHaveLength(0);

      await userEvent.keyboard('{ArrowDown}{Enter}');
      expect(onSelect).toHaveBeenCalledWith('Brand New Shop');
    });

    it('is absent when the caller does not offer one', async () => {
      render(<Harness />);
      await userEvent.click(field());

      expect(screen.queryByRole('option', { name: /add a new/i })).not.toBeInTheDocument();
    });
  });

  it('does not open when disabled', async () => {
    render(<Harness disabled />);
    await userEvent.click(field());

    expect(field()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('marks the chosen row as selected for assistive technology', async () => {
    render(<Harness />);
    await userEvent.click(field());
    await userEvent.click(await screen.findByRole('option', { name: /hassan mart/i }));
    await userEvent.click(field());

    const list = screen.getByRole('listbox');
    expect(within(list).getByRole('option', { name: /hassan mart/i })).toHaveAttribute('aria-selected', 'true');
    expect(within(list).getByRole('option', { name: /ali traders/i })).toHaveAttribute('aria-selected', 'false');
  });
});
