import type { CashCountRecord, CountPayload } from './cash-count.api';

/** Pakistani notes, largest first. The server keeps the same list. */
export const DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10] as const;
export type Denomination = (typeof DENOMINATIONS)[number];

export const MAX_QUANTITY = 99_999;

/** Each note's own colour, dark enough for white figures on it in either theme. */
export const NOTE_COLOURS: Record<Denomination, string> = {
  5000: '#8a6110',
  1000: '#1f4e8c',
  500: '#1f6b45',
  100: '#a3303a',
  50: '#6b4190',
  20: '#a04f12',
  10: '#4a6d2e',
};

/** A count being made. `parts` keeps separate entries of one note apart: 10 + 4. */
export interface Count {
  id: string;
  parts: Partial<Record<Denomination, number[]>>;
  /** Whole rupees, written down beside the cash. */
  bank: number;
}

export const emptyCount = (): Count => ({ id: crypto.randomUUID(), parts: {}, bank: 0 });

export const quantityOf = (count: Count, note: Denomination): number =>
  (count.parts[note] ?? []).reduce((sum, part) => sum + part, 0);
export const cashOf = (count: Count): number =>
  DENOMINATIONS.reduce((sum, note) => sum + note * quantityOf(count, note), 0);
export const notesOf = (count: Count): number => DENOMINATIONS.reduce((sum, note) => sum + quantityOf(count, note), 0);
export const countedNotes = (count: Count): Denomination[] =>
  DENOMINATIONS.filter((note) => quantityOf(count, note) > 0);
export const isEmpty = (count: Count): boolean => notesOf(count) === 0 && count.bank === 0;

export function withQuantity(count: Count, note: Denomination, quantity: number): Count {
  const parts = { ...count.parts };
  const held = Math.max(0, Math.min(MAX_QUANTITY, quantity));
  if (held > 0) parts[note] = [held];
  else delete parts[note];
  return { ...count, parts };
}

/** Adds one more entry of a note to what is already counted of it. */
export function withEntry(count: Count, note: Denomination, quantity: number): Count {
  if (quantityOf(count, note) + quantity > MAX_QUANTITY) return withQuantity(count, note, MAX_QUANTITY);
  return { ...count, parts: { ...count.parts, [note]: [...(count.parts[note] ?? []), quantity] } };
}

export const toPayload = (count: Count): CountPayload => ({
  lines: countedNotes(count).map((note) => ({ denomination: note, quantity: quantityOf(count, note) })),
  bankAmount: String(count.bank),
});

export function fromRecord(record: CashCountRecord): Count {
  const parts: Count['parts'] = {};
  for (const line of record.lines) parts[line.denomination as Denomination] = [line.quantity];
  return { id: record.id, parts, bank: Number(record.bankAmount) };
}

/** What was typed, as a whole number: letters, minus signs and commas are dropped. */
export const digitsOf = (text: string, length = 9): number => Number(text.replace(/\D/g, '').slice(0, length) || 0);

const plain = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });
export const number = (value: number): string => plain.format(value);
/** Notes are whole rupees, so the paisa are shown only where there are some. */
export const rupees = (value: number): string => `${value < 0 ? '-' : ''}Rs ${number(Math.abs(value))}`;

/** Counted less expected, worked out in paisa so no float noise reaches the screen. */
export const differenceFrom = (counted: number, expected: string): number =>
  (counted * 100 - Math.round(Number(expected) * 100)) / 100;

export function differenceText(difference: number): string {
  if (difference === 0) return 'Matches';
  return `${rupees(Math.abs(difference))} ${difference < 0 ? 'short' : 'over'}`;
}

const timeOfDay = new Intl.DateTimeFormat('en-PK', { hour: 'numeric', minute: '2-digit' });

/** Today's latest count in a line, for under the dashboard's cash in hand. */
export function lastCountText(last: { at: string; use: 'DRAWER' | 'EXTRA'; cashTotal: string; difference: string | null }) {
  const time = timeOfDay.format(new Date(last.at));
  if (last.use === 'EXTRA') return `${rupees(Number(last.cashTotal))} added ${time}`;
  const difference = Number(last.difference);
  return `Counted ${time}, ${difference === 0 ? 'matches' : differenceText(difference)}`;
}

/** What an entry comes to, or why it cannot be made of whole notes. */
export type EntryCheck =
  | { state: 'empty' }
  | { state: 'ready'; quantity: number; amount: number }
  | { state: 'uneven'; amount: number; options: number[] };

export function checkEntry(note: Denomination, by: 'quantity' | 'amount', value: number): EntryCheck {
  if (value === 0) return { state: 'empty' };
  if (by === 'quantity') return { state: 'ready', quantity: value, amount: value * note };
  if (value % note === 0) return { state: 'ready', quantity: value / note, amount: value };
  const below = Math.floor(value / note) * note;
  return { state: 'uneven', amount: value, options: below > 0 ? [below, below + note] : [note] };
}

const storageKey = (userId: string) => `nt.cash-count.${userId}`;

/** A count survives a reload, kept apart per person because tills are shared. */
export function loadCount(userId: string): Count {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null') as Count | null;
    if (stored && typeof stored.id === 'string' && stored.parts && Number.isFinite(stored.bank)) return stored;
  } catch {
    // Unreadable or blocked storage: start afresh.
  }
  return emptyCount();
}

export function storeCount(userId: string, count: Count): void {
  try {
    if (isEmpty(count)) localStorage.removeItem(storageKey(userId));
    else localStorage.setItem(storageKey(userId), JSON.stringify(count));
  } catch {
    // Keeping it across a reload is a convenience.
  }
}
