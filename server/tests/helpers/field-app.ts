import type { Express } from 'express';
import request from 'supertest';
import { RouteDay } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';
import { createBusinessRecord, createTestUser, resetDatabase, signIn } from './database.js';
import type { SeededUser } from './database.js';
import { createCustomerTypeRecord, customerCodeFixture } from './master-data.js';

/** A shop with two order bookers on different rounds, and a customer on each. */
export interface FieldShop {
  booker: SeededUser;
  bookerCookies: string[];
  other: SeededUser;
  otherCookies: string[];
  staffCookies: string[];
  customerId: string;
  /** On the other booker's round. */
  otherCustomerId: string;
}

export async function arrangeFieldShop(app: Express): Promise<FieldShop> {
  await resetDatabase();
  await createBusinessRecord();
  const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;

  const bookerOn = async (name: string, area: string, routeDay: RouteDay, customer: string) => {
    const user = await createTestUser({ name, role: 'order-booker' });
    const areaId = (await prisma.recoveryArea.create({ data: { name: area, routeDay } })).id;
    await prisma.userRoute.create({ data: { userId: user.id, areaId } });
    const { id } = await prisma.customer.create({ data: { code: customerCodeFixture(), name: customer, typeId, areaId } });
    return { user, customerId: id, cookies: await signIn(app, user) };
  };

  const mine = await bookerOn('Imran Yousaf', 'Iqbal Town', RouteDay.MONDAY, 'Ali General Store');
  const theirs = await bookerOn('Bilal Ahmed', 'Cantt', RouteDay.FRIDAY, 'Cantt Store');

  return {
    booker: mine.user,
    bookerCookies: mine.cookies,
    other: theirs.user,
    otherCookies: theirs.cookies,
    staffCookies: await signIn(app, await createTestUser({ name: 'Cashier', role: 'staff' })),
    customerId: mine.customerId,
    otherCustomerId: theirs.customerId,
  };
}

export const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

export const daysAgo = (days: number): Date => new Date(Date.now() - days * 86_400_000);

/** Sends as the phone does: a cookie and JSON, with no browser headers. */
export const send = (app: Express, method: 'post' | 'put', path: string, body: object, cookies: string[]) =>
  request(app)[method](`/api/gps${path}`).set('Cookie', cookies).send(body);

export const read = (app: Express, path: string, cookies: string[]) => request(app).get(`/api/gps${path}`).set('Cookie', cookies);
