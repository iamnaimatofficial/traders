import type { Express } from 'express';
import request from 'supertest';
import { env } from '../../src/config/env.js';

/** A key only the tests know. The real one is made by the owner. */
export const SHOP_KEY = 'test-shop-key-0123456789-abcdefghij';

/** Turns the online shop on, as setting SHOP_API_KEY would; `undefined` turns it off. */
export function setShopKey(key: string | undefined): void {
  Object.assign(env, { SHOP_API_KEY: key });
}

export const shopGet = (app: Express, path: string, key = SHOP_KEY) =>
  request(app).get(`/api/shop${path}`).set('x-shop-key', key);

export const shopPost = (app: Express, path: string, body: object, key = SHOP_KEY) =>
  request(app).post(`/api/shop${path}`).set('x-shop-key', key).send(body);
