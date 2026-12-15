import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { ok } from '../../utils/http.js';
import { seesCosts } from '../roles/costs.js';
import * as redact from './dashboard.redact.js';
import * as service from './dashboard.service.js';
import * as insights from './insights.service.js';
import type { chartsQuerySchema, insightQuerySchema } from './dashboard.schema.js';

export async function summary(req: Request, res: Response): Promise<void> {
  const data = await service.getSummary();
  ok(res, seesCosts(req) ? data : redact.summaryWithoutCosts(data));
}

export async function charts(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof chartsQuerySchema }>(req);
  const data = await service.getCharts(query);
  ok(res, seesCosts(req) ? data : redact.chartsWithoutCosts(data));
}

/** The Sales tab: the period's figures, twelve months, categories and busy hours. */
export async function sales(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  const data = await insights.getSalesInsight(query);
  ok(res, seesCosts(req) ? data : redact.salesWithoutCosts(data));
}

/** The Money tab: the money position, bank activity and weekly money in and out. */
export async function money(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getMoneyInsight(query));
}

/** The Stock tab: stock value, days left for best sellers, and slow movers. */
export async function stock(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  const data = await insights.getStockInsight(query);
  ok(res, seesCosts(req) ? data : redact.stockWithoutCosts(data));
}

/** The Customers tab: who bought, who is new, and who stopped buying. */
export async function customers(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getCustomersInsight(query));
}
