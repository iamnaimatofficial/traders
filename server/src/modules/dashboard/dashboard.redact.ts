import { omit } from '../roles/costs.js';
import type { DashboardCharts, DashboardSummary } from './dashboard.service.js';
import type { SalesInsight, StockInsight } from './insights.service.js';

/**
 * The dashboard for someone who may not see costs: the same figures with what
 * goods cost, and what was made on them, taken out. Sales, money received and
 * stock counts stay.
 */

/** A period's sales and running costs, without the goods' cost or anything worked out from it. */
function figuresWithoutCosts(figures: DashboardSummary['profit']['today']) {
  return omit(figures, 'costOfGoodsSold', 'grossProfit', 'returnsLost', 'netProfit', 'grossMargin', 'netMargin');
}

export function summaryWithoutCosts(data: DashboardSummary) {
  return {
    ...omit(data, 'profitTrend'),
    profit: { today: figuresWithoutCosts(data.profit.today), month: figuresWithoutCosts(data.profit.month) },
    comparison: { ...data.comparison, today: omit(data.comparison.today, 'grossProfit', 'grossProfitChange') },
  };
}

export function chartsWithoutCosts(data: DashboardCharts) {
  return {
    ...data,
    salesOverview: data.salesOverview.map((day) => omit(day, 'cost', 'profit')),
    profitSummary: omit(data.profitSummary, 'costOfGoodsSold', 'grossProfit', 'returnsLost', 'netProfit'),
  };
}

export function salesWithoutCosts(data: SalesInsight) {
  return {
    ...data,
    months: data.months.map((month) => omit(month, 'grossProfit')),
    categories: data.categories.map((category) => omit(category, 'grossProfit', 'margin')),
  };
}

export function stockWithoutCosts(data: StockInsight) {
  return {
    ...omit(data, 'valueAtCost'),
    slowMoving: {
      ...omit(data.slowMoving, 'totalValue'),
      items: data.slowMoving.items.map((item) => omit(item, 'value')),
    },
  };
}
