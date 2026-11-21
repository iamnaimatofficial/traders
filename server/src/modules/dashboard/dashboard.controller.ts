import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { ok } from '../../utils/http.js';
import * as service from './dashboard.service.js';
import * as insights from './insights.service.js';
import type { chartsQuerySchema, insightQuerySchema } from './dashboard.schema.js';

export async function summary(_req: Request, res: Response): Promise<void> {
  ok(res, await service.getSummary());
}

export async function charts(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof chartsQuerySchema }>(req);
  ok(res, await service.getCharts(query));
}

/** The Sales tab: the period's figures, twelve months, categories and busy hours. */
export async function sales(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getSalesInsight(query));
}

/** The Money tab: the money position, bank activity and weekly money in and out. */
export async function money(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getMoneyInsight(query));
}

/** The Stock tab: stock value, days left for best sellers, and slow movers. */
export async function stock(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getStockInsight(query));
}

/** The Customers tab: who bought, who is new, and who stopped buying. */
export async function customers(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof insightQuerySchema }>(req);
  ok(res, await insights.getCustomersInsight(query));
}
