import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

/**
 * Expenses — what the shop spends to keep trading.
 *
 * The server owns every figure, including net profit. Nothing here subtracts
 * one number from another: the summary arrives calculated, so the screen, the
 * report and the exported PDF cannot disagree about what the business made.
 */

export interface Expense {
  id: string;
  categoryId: string;
  categoryName: string;
  amount: string;
  date: string;
  paymentMethod: string;
  reference: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
}

export interface ExpensesQuery {
  search: string;
  categoryId: string;
  /** Local calendar dates, `YYYY-MM-DD`. Blank means unbounded. */
  dateFrom: string;
  dateTo: string;
  page: number;
  pageSize: number;
}

/** The profit-and-loss figures for a period, all computed by the server. */
export interface ExpenseSummary {
  currency: string;
  timezone: string;
  rangeLabel: string;
  /** Posted bills in the period. */
  sales: string;
  /** What customers were given back for goods brought back. */
  returns: string;
  /** `sales` less `returns`. */
  revenue: string;
  /** The cost and profit figures are left out for someone who may not see costs. */
  costOfGoodsSold?: string;
  grossProfit?: string;
  expenses: string;
  expenseCount: number;
  /** Returned goods that could not be sold again, at cost. */
  returnsLost?: string;
  netProfit?: string;
  byCategory: { categoryId: string; categoryName: string; amount: string; count: number }[];
}

export interface ExpensePayload {
  categoryId: string;
  amount: string;
  date?: string;
  paymentMethod: string;
  reference: string | null;
  notes: string | null;
}

export const expensesQueryKey = (query?: Partial<ExpensesQuery>) => ['expenses', 'list', query ?? {}] as const;
export const expenseSummaryQueryKey = (range: { dateFrom: string; dateTo: string }) =>
  ['expenses', 'summary', range] as const;

export const fetchExpenses = (query: ExpensesQuery, signal?: AbortSignal): Promise<Paginated<Expense>> =>
  apiList<Expense>('/expenses', { signal, query: { ...query } });

export const fetchExpenseSummary = (range: { dateFrom: string; dateTo: string }, signal?: AbortSignal) =>
  apiRequest<ExpenseSummary>('/expenses/summary', { signal, query: { ...range } });

export const createExpense = (payload: ExpensePayload) =>
  apiRequest<Expense>('/expenses', { method: 'POST', body: payload });

export const updateExpense = (id: string, payload: Partial<ExpensePayload>) =>
  apiRequest<Expense>(`/expenses/${id}`, { method: 'PATCH', body: payload });

export const deleteExpense = (id: string) => apiRequest<void>(`/expenses/${id}`, { method: 'DELETE' });

/**
 * The current calendar month as `YYYY-MM-DD` bounds.
 *
 * What the expenses screen opens on, because "how much did we spend this
 * month" is the question the screen exists to answer. Read from the browser's
 * own clock: the till sits in the shop, and the server resolves whatever dates
 * it is given against the business time zone anyway.
 */
export function currentMonthRange(today: Date = new Date()): { dateFrom: string; dateTo: string } {
  const iso = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

  return {
    dateFrom: iso(new Date(today.getFullYear(), today.getMonth(), 1)),
    // Day 0 of the next month is the last day of this one, so February and the
    // 31-day months need no special case.
    dateTo: iso(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
  };
}

// --- Categories -------------------------------------------------------------

export interface ExpenseCategory {
  id: string;
  name: string;
  active: boolean;
  /** How many expenses use this heading — shown so an admin can judge impact. */
  expenseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseCategoriesQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export const expenseCategoriesQueryKey = (query?: Partial<ExpenseCategoriesQuery>) =>
  ['expense-categories', query ?? {}] as const;

/** Options for a picker: active headings only, in one page. */
export const activeExpenseCategoriesQueryKey = ['expense-categories', 'options'] as const;

export const fetchExpenseCategories = (
  query: ExpenseCategoriesQuery,
  signal?: AbortSignal,
): Promise<Paginated<ExpenseCategory>> => apiList<ExpenseCategory>('/expense-categories', { signal, query: { ...query } });

export async function fetchActiveExpenseCategories(signal?: AbortSignal): Promise<ExpenseCategory[]> {
  const result = await apiList<ExpenseCategory>('/expense-categories', {
    signal,
    query: { status: 'active', pageSize: 100 },
  });
  return result.data;
}

export const createExpenseCategory = (payload: { name: string; active: boolean }) =>
  apiRequest<ExpenseCategory>('/expense-categories', { method: 'POST', body: payload });

export const updateExpenseCategory = (id: string, payload: { name?: string; active?: boolean }) =>
  apiRequest<ExpenseCategory>(`/expense-categories/${id}`, { method: 'PATCH', body: payload });
