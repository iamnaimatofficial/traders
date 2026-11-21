import type {
  CustomersInsight,
  DashboardCharts,
  DashboardSummary,
  MoneyInsight,
  SalesInsight,
  StockInsight,
} from './dashboard.api';

/**
 * One shop's dashboard, for the dashboard's tests. Typed against the API, so a
 * change to a response shape breaks the fixtures before it breaks a screen.
 */

export const summaryFixture: DashboardSummary = {
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  today: '2026-09-02',
  // Today's revenue is today's sales; the month's is the month's sales.
  profit: {
    today: {
      revenue: '4350',
      costOfGoodsSold: '2900',
      grossProfit: '1450',
      expenses: '650',
      expenseCount: 1,
      netProfit: '800',
      grossMargin: '33.3',
      netMargin: '18.4',
      expenseShare: '14.9',
    },
    month: {
      revenue: '128400',
      costOfGoodsSold: '96000',
      grossProfit: '32400',
      expenses: '9600',
      expenseCount: 12,
      netProfit: '22800',
      grossMargin: '25.2',
      netMargin: '17.8',
      expenseShare: '7.5',
    },
  },
  // 2 September 2026 is a Wednesday; a week earlier is Wednesday 26 August.
  comparison: {
    today: {
      date: '2026-08-26',
      sales: '3884',
      received: '9423',
      grossProfit: '1330',
      salesChange: '12.0',
      receivedChange: '4.0',
      grossProfitChange: '9.0',
    },
    month: { from: '2026-08-01', to: '2026-08-02', sales: '118670', salesChange: '8.2' },
  },
  profitTrend: [
    { date: '2026-08-27', grossProfit: '2100' },
    { date: '2026-08-28', grossProfit: '3300' },
    { date: '2026-08-29', grossProfit: '1600' },
    { date: '2026-08-30', grossProfit: '4100' },
    { date: '2026-08-31', grossProfit: '2500' },
    { date: '2026-09-01', grossProfit: '2900' },
    { date: '2026-09-02', grossProfit: '1450' },
  ],
  sales: { todayTotal: '4350', todayCount: 3, monthTotal: '128400', monthCount: 41 },
  // Paid + credit = today's sales; received is its own figure, larger here
  // because a collector brought in money against an older invoice.
  todayMoney: {
    paidOnInvoices: '1350',
    creditGiven: '3000',
    received: '9800',
    receiptCount: 4,
    supplierPaid: '2400',
    expensesPaid: '650',
  },
  // Smaller than `received` on purpose: the rest of the day's takings went to
  // the bank and never reached the till.
  cash: {
    inHand: '15250',
    openingBalance: '12000',
    // Midday in Karachi, so the date reads the same in any test time zone.
    openingDate: '2026-09-01T07:00:00.000Z',
    todayIn: '4500',
    todayOut: '1250',
  },
  receivables: { total: '80576', parties: 3, over90: 1 },
  payables: { total: '123500', parties: 3 },
  // 80,576 owed to the shop less 123,500 it owes: the shop is a net debtor.
  netOwed: '-42924',
  counts: { customers: 5, products: 9, suppliers: 3 },
  stock: { inStock: 7, lowStock: 1, outOfStock: 1 },
  lowStockProducts: [
    {
      productId: 'p9',
      name: 'Dishwash Liquid 1L',
      sku: 'DISH-1L',
      unit: 'btl',
      currentStock: '0',
      threshold: '10',
      status: 'OUT_OF_STOCK',
    },
    {
      productId: 'p8',
      name: 'Cooking Oil 5L',
      sku: 'OIL-5L',
      unit: 'can',
      currentStock: '4',
      threshold: '12',
      status: 'LOW_STOCK',
    },
  ],
  recentInvoices: [
    {
      id: 'i2',
      invoiceNumber: 'NT-000008',
      date: '2026-09-02T06:30:00.000Z',
      customerName: 'Ayesha Khan',
      total: '2750',
      creditAmount: '0',
      status: 'POSTED',
    },
    {
      id: 'i1',
      invoiceNumber: 'NT-000007',
      date: '2026-09-01T06:30:00.000Z',
      customerName: 'Bilal General Store',
      total: '13000',
      creditAmount: '13000',
      status: 'POSTED',
    },
  ],
};

/** A day key `index` days into August 2026, one-based: `2026-08-01`. */
const augustDay = (index: number) => `2026-08-${String(index + 1).padStart(2, '0')}`;

/**
 * The period's charts. Every sale falls on its last day, so the figures agree:
 * that day's sales are the period's revenue, and the top customers, bookers and
 * products each add up to no more than it.
 */
export function chartsFixture(days = 30): DashboardCharts {
  return {
    currency: 'PKR',
    days,
    salesOverview: Array.from({ length: days }, (_, index) => ({
      date: augustDay(index),
      total: index === days - 1 ? '79915' : '0',
      cost: index === days - 1 ? '60100' : '0',
      profit: index === days - 1 ? '19815' : '0',
      invoices: index === days - 1 ? 13 : 0,
    })),
    cashCollected: Array.from({ length: days }, (_, index) => ({
      date: augustDay(index),
      amount: index === days - 1 ? '9800' : '0',
      receipts: index === days - 1 ? 4 : 0,
    })),
    topProducts: [
      { productId: 'p1', name: 'Basmati Rice 5kg', sku: 'RICE-BAS-5', quantity: '25', revenue: '51250' },
      { productId: 'p2', name: 'Wheat Flour 10kg', sku: 'FLOUR-10', quantity: '16', revenue: '20800' },
    ],
    topCustomers: [
      { customerId: 'c1', name: 'Bilal General Store', revenue: '31960', invoices: 7 },
      { customerId: 'c2', name: 'Ayesha Khan', revenue: '4190', invoices: 2 },
    ],
    // One booker who sells and collects, one who sells and collects nothing:
    // the contrast the leaderboard exists to make visible.
    orderBookers: [
      { userId: 'u2', name: 'Imran Yousaf', invoices: 9, sales: '48200', credit: '30000', recovered: '26500' },
      { userId: 'u3', name: 'Sajid Ali', invoices: 4, sales: '21400', credit: '19000', recovered: '0' },
    ],
    // Adds up to `receivedTotal`: the split bar takes that figure apart.
    paymentMethods: [
      { method: 'Cash', total: '7800', count: 3 },
      { method: 'Bank', total: '2000', count: 1 },
    ],
    // Sums to the receivables figure in the summary: the ageing chart takes
    // that number apart rather than deriving it a second way.
    receivablesAgeing: [
      { bucket: 'DAYS_0_30', total: '44226', customers: 2 },
      { bucket: 'DAYS_31_60', total: '0', customers: 0 },
      { bucket: 'DAYS_61_90', total: '0', customers: 0 },
      { bucket: 'DAYS_90_PLUS', total: '36350', customers: 1 },
    ],
    profitSummary: {
      revenue: '79915',
      costOfGoodsSold: '60100',
      grossProfit: '19815',
      expenses: '500',
      expenseCount: 2,
      netProfit: '19315',
      byCategory: [
        { categoryId: 'e1', categoryName: 'Rent', amount: '300', count: 1 },
        { categoryId: 'e2', categoryName: 'Utilities', amount: '200', count: 1 },
      ],
    },
    receivedChange: '6.2',
    receivedTotal: '9800',
    receiptCount: 4,
  };
}

/** Twelve months to September 2026, oldest first; this month is to date. */
const MONTHS = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];

export function salesInsightFixture(days = 30): SalesInsight {
  return {
    currency: 'PKR',
    days,
    kpis: {
      sales: '1225400',
      invoices: 552,
      averageInvoice: '2220.00',
      averageChange: '4.5',
      creditAmount: '465650',
      creditShare: '38.0',
    },
    months: MONTHS.map((month, index) => ({
      month,
      // August is the best month; September has only begun.
      sales: month === '2026-08' ? '1480000' : month === '2026-09' ? '210000' : String(900000 + index * 10000),
      grossProfit: month === '2026-08' ? '236800' : month === '2026-09' ? '33600' : String(140000 + index * 1500),
    })),
    categories: [
      { categoryId: 'k1', name: 'Rice and grains', sales: '520000', grossProfit: '78000', margin: '15.0' },
      { categoryId: 'k2', name: 'Cooking oil', sales: '310000', grossProfit: '24800', margin: '8.0' },
      { categoryId: 'k3', name: 'Tea', sales: '160000', grossProfit: '-3200', margin: '-2.0' },
    ],
    hours: {
      from: 8,
      to: 19,
      cells: [
        { weekday: 5, hour: 18, sales: '96500', invoices: 31 },
        { weekday: 0, hour: 10, sales: '42000', invoices: 14 },
        { weekday: 2, hour: 13, sales: '18000', invoices: 6 },
      ],
    },
  };
}

export function moneyInsightFixture(days = 30): MoneyInsight {
  return {
    currency: 'PKR',
    days,
    // The same shop as the summary: 80,576 owed to it, 123,500 owed by it.
    position: {
      cashInHand: '15250',
      openingDate: '2026-09-01T07:00:00.000Z',
      receivables: '80576',
      receivableParties: 3,
      payables: '123500',
      payableParties: 3,
      netOwed: '-42924',
    },
    banks: [
      { accountId: 'b1', name: 'HBL · 1234560202', moneyIn: '182100', moneyOut: '95000' },
      { accountId: 'b2', name: 'Meezan · 0099887766', moneyIn: '63200', moneyOut: '28400' },
    ],
    flow: [
      { weekStart: '2026-08-03', moneyIn: '0', moneyOut: '0' },
      { weekStart: '2026-08-10', moneyIn: '310000', moneyOut: '214000' },
      { weekStart: '2026-08-17', moneyIn: '296500', moneyOut: '188000' },
      { weekStart: '2026-08-24', moneyIn: '342000', moneyOut: '251500' },
      { weekStart: '2026-08-31', moneyIn: '120000', moneyOut: '90500' },
    ],
    totals: { moneyIn: '1068500', moneyOut: '744000', leftOver: '324500' },
  };
}

export function stockInsightFixture(days = 30): StockInsight {
  return {
    currency: 'PKR',
    days,
    valueAtCost: '1842500',
    activeProducts: 132,
    inStock: 124,
    lowStock: 6,
    outOfStock: 2,
    // As the server sends them: the best sellers by quantity, not by days left.
    daysLeft: [
      { productId: 'd1', name: 'Nestle milk pack 1 L', unit: 'pack', currentStock: '190', perDay: '6.000', daysLeft: 31 },
      { productId: 'd2', name: 'Tapal Danedar 950 g', unit: 'pack', currentStock: '58', perDay: '13.967', daysLeft: 4 },
      { productId: 'd3', name: 'Basmati rice 5 kg', unit: 'bag', currentStock: '15', perDay: '1.667', daysLeft: 9 },
      { productId: 'd4', name: 'Dalda cooking oil 3 L', unit: 'tin', currentStock: '27', perDay: '1.300', daysLeft: 20 },
      { productId: 'd5', name: 'Surf Excel 1 kg', unit: 'pack', currentStock: '12', perDay: '1.000', daysLeft: 12 },
      { productId: 'd6', name: 'Lux soap', unit: 'bar', currentStock: '30', perDay: '0.300', daysLeft: 100 },
    ],
    slowMoving: {
      totalValue: '86400',
      count: 6,
      items: [
        // Midday in Karachi on 20 June: 74 days before the summary's 2 September.
        { productId: 's1', name: 'Olpers cream 200 ml', unit: 'pack', currentStock: '64', value: '21800', lastSoldAt: '2026-06-20T07:00:00.000Z' },
        { productId: 's2', name: 'Shan biryani masala', unit: 'pack', currentStock: '55', value: '13700', lastSoldAt: null },
      ],
    },
  };
}

export function customersInsightFixture(days = 30): CustomersInsight {
  return {
    currency: 'PKR',
    days,
    boughtInPeriod: 64,
    totalCustomers: 172,
    receivables: '80576',
    newThisMonth: {
      count: 2,
      items: [
        { customerId: 'n1', name: 'Faisal Store', createdAt: '2026-09-01T07:00:00.000Z', sales: '8400' },
        { customerId: 'n2', name: 'Sadiq Kiryana', createdAt: '2026-09-02T07:00:00.000Z', sales: '0' },
      ],
    },
    // One who can be called and messaged, one who opted out of WhatsApp, and
    // one with no phone on record.
    stoppedBuying: {
      count: 3,
      items: [
        {
          customerId: 'l1',
          name: 'Rehman Super Store',
          area: 'Iqbal Town',
          phone: '0300 1234567',
          whatsappOptOut: false,
          lastBoughtAt: '2026-07-26T07:00:00.000Z',
          daysSince: 38,
          usualMonthly: '46000.00',
        },
        {
          customerId: 'l2',
          name: 'Ghani Kiryana',
          area: null,
          phone: '+92 321 7654321',
          whatsappOptOut: true,
          lastBoughtAt: '2026-07-30T07:00:00.000Z',
          daysSince: 34,
          usualMonthly: '31500.00',
        },
        {
          customerId: 'l3',
          name: 'Noor Mart',
          area: 'Samanabad',
          phone: null,
          whatsappOptOut: false,
          lastBoughtAt: '2026-07-23T07:00:00.000Z',
          daysSince: 41,
          usualMonthly: '22800.00',
        },
      ],
    },
  };
}
