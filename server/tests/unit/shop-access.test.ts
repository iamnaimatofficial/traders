import type { Request } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { LOG_REDACTION } from '../../src/config/logger.js';
import { shopClientAddress } from '../../src/modules/shop/shop-access.js';
import { SHOP_KEY, setShopKey, shopGet } from '../helpers/shop.js';

/** Who may speak for the online shop. Every check here is made before the database is asked anything. */
describe('the door to the online shop', () => {
  const app = createApp();
  afterEach(() => setShopKey(undefined));

  it('does not exist until a key is set', async () => {
    await shopGet(app, '/not-a-path').expect(404);
    await shopGet(app, '/catalogue', '').expect(404);
  });

  it('needs the right key', async () => {
    setShopKey(SHOP_KEY);
    await request(app).get('/api/shop/catalogue').expect(401);
    await shopGet(app, '/catalogue', `${SHOP_KEY}x`).expect(401);
    await shopGet(app, '/catalogue', SHOP_KEY.slice(0, -1)).expect(401);
    // Past the door: there is no such path.
    const { body } = await shopGet(app, '/not-a-path').expect(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('counts by the customer’s own address, when it is an address', () => {
    const from = (header: string | undefined) =>
      shopClientAddress({ ip: '10.0.0.1', get: () => header } as unknown as Request);
    expect(from('39.40.1.2')).toBe('39.40.1.2');
    expect(from(undefined)).toBe('10.0.0.1');
    expect(from('anything else')).toBe('10.0.0.1');
    // One home has a whole block of IPv6 addresses, so the block is counted as one.
    expect(from('2400:adc5:1:2:3:4:5:6')).toBe(from('2400:adc5:1:2:9:9:9:9'));
  });
});

describe('the log', () => {
  it('never holds the shop’s key', () => {
    let written = '';
    const log = pino({ redact: LOG_REDACTION }, { write: (line: string) => void (written += line) });
    log.info({ req: { headers: { 'x-shop-key': SHOP_KEY, cookie: 'session=abc', host: 'pos' } } }, 'request');
    expect(written).toContain('pos');
    expect(written).not.toContain(SHOP_KEY);
    expect(written).not.toContain('session=abc');
  });
});
