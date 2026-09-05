import { apiRequest } from '@/lib/api';

export type StockSignal = 'LOW_STOCK' | 'OUT_OF_STOCK';
export type InvoiceStatus = 'POSTED' | 'CANCELLED';

export interface DashboardSummary {
  currency: string;
  timezone: string;
  /** The local date these figures belong to, as YYYY-MM-DD. */
  today: string;
  sales: { todayTotal: string; todayCount: number; monthTotal: string; monthCount: number };
  receivables: { total: string; parties: number };
  payables: { total: string; parties: number };
  counts: { customers: number; products: number; suppliers: number };
  stock: { inStock: number; lowStock: number; outOfStock: number };
  lowStockProducts: {
    productId: string;
    name: string;
    sku: string;
    unit: string;
    currentStock: string;
    threshold: string;
    status: StockSignal;
  }[];
  recentInvoices: {
    id: string;
    invoiceNumber: string;
    date: string;
    customerName: string;
    total: string;
    creditAmount: string;
    status: InvoiceStatus;
  }[];
}

/** Revenue, cost, expenses and what is left, over the same window as the charts. */
export interface DashboardProfitSummary {
  revenue: string;
  costOfGoodsSold: string;
  grossProfit: string;
  expenses: string;
  expenseCount: number;
  netProfit: string;
  /** Largest first. */
  byCategory: { categoryId: string; categoryName: string; amount: string; count: number }[];
}

export interface DashboardCharts {
  currency: string;
  days: number;
  /** One point per local day, including days with no sales. */
  salesOverview: { date: string; total: string; cost: string; profit: string; invoices: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; revenue: string }[];
  profitSummary: DashboardProfitSummary;
}

/** Windows the server accepts; anything else is rejected. */
export const CHART_WINDOWS = [7, 30, 90] as const;
export type ChartWindow = (typeof CHART_WINDOWS)[number];

export const dashboardSummaryQueryKey = ['dashboard', 'summary'] as const;
export const dashboardChartsQueryKey = (days: number) => ['dashboard', 'charts', days] as const;

export const fetchDashboardSummary = (signal?: AbortSignal) =>
  apiRequest<DashboardSummary>('/dashboard/summary', { signal });

export const fetchDashboardCharts = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<DashboardCharts>('/dashboard/charts', { signal, query: { days } });
