import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';

export type StockSignal = 'LOW_STOCK' | 'OUT_OF_STOCK';
export type InvoiceStatus = 'POSTED' | 'CANCELLED';

/** The headline lines of a profit and loss statement, as decimal strings. */
export interface DashboardProfitFigures {
  /** Posted bills, and what was given back for goods brought back. Absent on older responses. */
  sales?: string;
  returns?: string;
  /** `sales` less `returns`. */
  revenue: string;
  /** This and the other cost and profit figures are left out for someone who may not see costs. */
  costOfGoodsSold?: string;
  /** `revenue − costOfGoodsSold`. */
  grossProfit?: string;
  /** Returned goods that could not be sold again, at cost. */
  returnsLost?: string;
  expenses: string;
  expenseCount: number;
  /** `grossProfit − returnsLost − expenses`. */
  netProfit?: string;
  /** Shares of revenue, one decimal ("25.2"); null with no sales. */
  grossMargin?: string | null;
  netMargin?: string | null;
  /** Running costs as a share of sales. */
  expenseShare: string | null;
}

export interface DashboardSummary {
  currency: string;
  timezone: string;
  /** The local date these figures belong to, as YYYY-MM-DD. */
  today: string;
  /**
   * Profit for today and for the month so far, derived by the server exactly as
   * the Profit and loss report derives it, so the two agree for the same days.
   */
  profit: { today: DashboardProfitFigures; month: DashboardProfitFigures };
  /**
   * Today against the same weekday last week, and the month so far against the
   * same days of last month. A change is a one-decimal percentage, null when
   * there is no earlier figure to compare with.
   */
  comparison: {
    today: {
      /** The local date compared with, as YYYY-MM-DD. */
      date: string;
      sales: string;
      received: string;
      grossProfit?: string;
      salesChange: string | null;
      receivedChange: string | null;
      grossProfitChange?: string | null;
    };
    month: { from: string; to: string; sales: string; salesChange: string | null };
  };
  /** Gross profit for each of the last 7 local days, oldest first, ending today. */
  profitTrend?: { date: string; grossProfit: string }[];
  sales: { todayTotal: string; todayCount: number; monthTotal: string; monthCount: number };
  /**
   * Today's money by where it stands, rather than by what was sold.
   *
   * `paidOnInvoices` and `creditGiven` add up to `sales.todayTotal`. `received`
   * counts every receipt banked today whatever it was against, so it includes
   * old credit coming back and is not a component of that split.
   */
  todayMoney: {
    paidOnInvoices: string;
    creditGiven: string;
    received: string;
    receiptCount: number;
    /** Paid to suppliers today, by any method. */
    supplierPaid: string;
    /** Running costs recorded today, by any method. */
    expensesPaid: string;
  };
  /**
   * Cash in the drawer, and what moved through it today.
   *
   * Does not tally with `todayMoney`, and is not meant to: that counts every
   * movement whatever it was settled with, while this counts only methods the
   * business has flagged as cash. A shop banking half its takings sees a large
   * `received` and a smaller `todayIn`, and both are right.
   *
   * `inHand` is the whole position, not today's part of it.
   */
  cash: {
    inHand: string;
    openingBalance: string;
    /** ISO date, or null when no opening position has been declared. */
    openingDate: string | null;
    todayIn: string;
    todayOut: string;
    /** Today's latest cash count; null when there was none, absent from an older server. */
    lastCount?: {
      at: string;
      use: 'DRAWER' | 'EXTRA';
      cashTotal: string;
      difference: string | null;
    } | null;
  };
  /** `over90`: customers who have not paid anything in more than ninety days. */
  receivables: { total: string; parties: number; over90: number };
  payables: { total: string; parties: number };
  /** What customers owe less what is owed to suppliers. */
  netOwed: string;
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
  costOfGoodsSold?: string;
  grossProfit?: string;
  expenses: string;
  expenseCount: number;
  netProfit?: string;
  /** Largest first. */
  byCategory: { categoryId: string; categoryName: string; amount: string; count: number }[];
}

/**
 * How stale a customer's debt is, by when they last paid anything.
 *
 * Ordered, and the order is the point — these are age bands, read as a sequence.
 */
export const AGEING_BUCKETS = ['DAYS_0_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_90_PLUS'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export interface DashboardCharts {
  currency: string;
  days: number;
  /** One point per local day, including days with no sales. */
  salesOverview: { date: string; total: string; cost?: string; profit?: string; invoices: number }[];
  /** One point per local day, including days when nothing was collected. */
  cashCollected: { date: string; amount: string; receipts: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; revenue: string }[];
  topCustomers: { customerId: string; name: string; revenue: string; invoices: number }[];
  /**
   * How each order booker did, best-selling first.
   *
   * Sales, credit and recovery all follow the booker named on the invoice,
   * frozen at posting, whoever's round the customer is on. A payment clears the
   * customer's oldest open credit first and counts for that sale's booker,
   * whoever recorded it. Counter sales with no booker are left out: this ranks
   * people, and nobody is not a person.
   */
  orderBookers: {
    userId: string;
    name: string;
    invoices: number;
    sales: string;
    credit: string;
    recovered: string;
  }[];
  paymentMethods: { method: string; total: string; count: number }[];
  /** A snapshot of the ledger as it stands — not a figure for the selected window. */
  receivablesAgeing: { bucket: AgeingBucket; total: string; customers: number }[];
  profitSummary: DashboardProfitSummary;
  /** Money received against the same number of days just before the window; null when nothing came in then. */
  receivedChange: string | null;
  /** Money received from customers in the window, and how many receipts it took. */
  receivedTotal: string;
  receiptCount: number;
}

/** Windows the server accepts; anything else is rejected. */
export const CHART_WINDOWS = [7, 30, 90] as const;
export type ChartWindow = (typeof CHART_WINDOWS)[number];

export const dashboardSummaryQueryKey = ['dashboard', 'summary'] as const;
export const dashboardChartsQueryKey = (days: number) => ['dashboard', 'charts', days] as const;

export const fetchDashboardSummary = (signal?: AbortSignal) =>
  apiRequest<DashboardSummary>('/dashboard/summary', { signal });

/**
 * Today, the month and the positions. Read by the page heading, Overview and the
 * Stock tab through this one definition, so they share a single request.
 */
export const dashboardSummaryQuery = queryOptions({
  queryKey: dashboardSummaryQueryKey,
  queryFn: ({ signal }) => fetchDashboardSummary(signal),
});

export const fetchDashboardCharts = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<DashboardCharts>('/dashboard/charts', { signal, query: { days } });

/** The tabs of the dashboard, in order. Overview is the landing one. */
export const DASHBOARD_TABS = ['overview', 'sales', 'money', 'stock', 'customers'] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export interface SalesInsight {
  currency: string;
  days: number;
  kpis: {
    sales: string;
    invoices: number;
    averageInvoice: string | null;
    averageChange: string | null;
    creditAmount: string;
    creditShare: string | null;
  };
  /** Twelve local months, oldest first, the current one to date; `month` is `YYYY-MM`. */
  months: { month: string; sales: string; grossProfit?: string }[];
  categories: { categoryId: string; name: string; sales: string; grossProfit?: string; margin?: string | null }[];
  /** `weekday` 0 is Monday; `hour` is the local hour the sale was recorded. */
  hours: { from: number; to: number; cells: { weekday: number; hour: number; sales: string; invoices: number }[] };
}

export interface MoneyInsight {
  currency: string;
  days: number;
  position: {
    cashInHand: string;
    openingDate: string | null;
    receivables: string;
    receivableParties: number;
    payables: string;
    payableParties: number;
    netOwed: string;
  };
  /** Money in and out of each bank account in the period. Never a balance. */
  banks: { accountId: string | null; name: string; moneyIn: string; moneyOut: string }[];
  flow: { weekStart: string; moneyIn: string; moneyOut: string }[];
  totals: { moneyIn: string; moneyOut: string; leftOver: string };
}

export interface StockInsight {
  currency: string;
  days: number;
  valueAtCost?: string;
  activeProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  daysLeft: { productId: string; name: string; unit: string; currentStock: string; perDay: string; daysLeft: number | null }[];
  slowMoving: {
    totalValue?: string;
    count: number;
    items: { productId: string; name: string; unit: string; currentStock: string; value?: string; lastSoldAt: string | null }[];
  };
}

export interface CustomersInsight {
  currency: string;
  days: number;
  boughtInPeriod: number;
  totalCustomers: number;
  receivables: string;
  newThisMonth: { count: number; items: { customerId: string; name: string; createdAt: string; sales: string }[] };
  stoppedBuying: {
    count: number;
    items: {
      customerId: string;
      name: string;
      area: string | null;
      phone: string | null;
      whatsappOptOut: boolean;
      lastBoughtAt: string;
      daysSince: number;
      usualMonthly: string;
    }[];
  };
}

export const dashboardInsightQueryKey = (tab: Exclude<DashboardTab, 'overview'>, days: number) =>
  ['dashboard', tab, days] as const;

export const fetchSalesInsight = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<SalesInsight>('/dashboard/sales', { signal, query: { days } });

export const fetchMoneyInsight = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<MoneyInsight>('/dashboard/money', { signal, query: { days } });

export const fetchStockInsight = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<StockInsight>('/dashboard/stock', { signal, query: { days } });

export const fetchCustomersInsight = (days: ChartWindow, signal?: AbortSignal) =>
  apiRequest<CustomersInsight>('/dashboard/customers', { signal, query: { days } });
