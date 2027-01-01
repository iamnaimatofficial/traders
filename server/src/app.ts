import express, { type Express, Router } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { apiRateLimiter } from './middleware/rate-limit.js';
import { refreshStorageUsage } from './middleware/storage-usage.js';
import { webApp } from './middleware/web-app.js';
import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { profileRouter } from './modules/profile/profile.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { rolesRouter } from './modules/roles/role.routes.js';
import { businessRouter } from './modules/business/business.routes.js';
import { customerTypesRouter } from './modules/customer-types/customer-type.routes.js';
import { cashCountsRouter } from './modules/cash-counts/cash-count.routes.js';
import { salesReturnsRouter } from './modules/sales-returns/sales-return.routes.js';
import { categoriesRouter } from './modules/categories/category.routes.js';
import { unitsRouter } from './modules/units/unit.routes.js';
import { paymentMethodsRouter } from './modules/payment-methods/payment-method.routes.js';
import { bankAccountsRouter } from './modules/bank-accounts/bank-account.routes.js';
import { customersRouter } from './modules/customers/customer.routes.js';
import { productsRouter } from './modules/products/product.routes.js';
import { suppliersRouter } from './modules/suppliers/supplier.routes.js';
import { stockRouter } from './modules/stock/stock.routes.js';
import { invoicesRouter } from './modules/invoices/invoice.routes.js';
import { paymentsRouter } from './modules/payments/payment.routes.js';
import { bookingsRouter } from './modules/bookings/booking.routes.js';
import { gpsRouter } from './modules/gps/gps.routes.js';
import { shopDesignRouter } from './modules/shop-design/shop-design.routes.js';
import { shopRouter } from './modules/shop/shop.routes.js';
import { creditsRouter } from './modules/credits/credit.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { reportsRouter } from './modules/reports/report.routes.js';
import { expenseCategoriesRouter, expensesRouter } from './modules/expenses/expense.routes.js';
import { recoveryAreasRouter, recoveryRouter } from './modules/recovery/recovery.routes.js';
import { recoverySettingsRouter } from './modules/recovery/recovery-settings.routes.js';
import { settingsRouter } from './modules/settings/settings.routes.js';
import { payrollRouter } from './modules/payroll/payroll.routes.js';
import { whatsappRouter } from './modules/whatsapp/whatsapp.routes.js';

/**
 * Express application assembly.
 *
 * Kept free of `listen` so integration tests can drive it with supertest
 * without binding a port. Middleware order matters and is the reason this file
 * is deliberately linear: security headers, CORS, logging, body parsing,
 * static uploads, routes, then the terminal 404 and error handlers.
 */

/** All API routes live under this prefix; the SPA owns every other path. */
export const API_PREFIX = '/api';

export interface CreateAppOptions {
  /** Serve the built web app from this folder too. Defaults to WEB_APP_DIR; tests pass their own. */
  webAppDir?: string;
}

export function createApp({ webAppDir = env.WEB_APP_ROOT }: CreateAppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Behind a proxy, so client IPs — which the rate limiters key on — come from
  // X-Forwarded-For. The number of hops is configuration, not a constant: one
  // for a single Nginx or platform router, two when the web app's host also
  // rewrites /api to this service. Trusting too many lets a client spoof its
  // own address; too few makes every user share the proxy's, which turns a
  // per-IP sign-in limit into a shop-wide lockout.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(
    helmet({
      // The API's own answers are JSON and uploaded images, never HTML, so the
      // default CSP would only produce noise. The page's CSP is set by Nginx in a
      // deployment, and by middleware/web-app.ts in the Windows app.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  app.use(
    cors({
      origin: env.APP_ORIGIN,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );

  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === `${API_PREFIX}/health` },
      customLogLevel: (_req, res, error) => {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  // Uploaded files are served read-only. `index: false` and `dotfiles: 'deny'`
  // stop directory listings and hidden files from being exposed.
  app.use(
    '/uploads',
    express.static(env.UPLOAD_ROOT, {
      index: false,
      dotfiles: 'deny',
      fallthrough: true,
      maxAge: env.isProduction ? '7d' : 0,
    }),
  );

  const api = Router();
  // Health is mounted before the limiter so an uptime monitor polling it can
  // never be counted against — or blocked by — the ceiling on real traffic.
  api.use('/health', healthRouter);
  // So is the online shop: all its customers arrive from the shop server's one address,
  // and it counts them by their own (modules/shop/shop-access.ts).
  api.use('/shop', shopRouter);
  api.use(apiRateLimiter);
  api.use(refreshStorageUsage);
  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/profile', profileRouter);
  api.use('/roles', rolesRouter);
  api.use('/business', businessRouter);
  api.use('/shop-design', shopDesignRouter);
  api.use('/customer-types', customerTypesRouter);
  api.use('/categories', categoriesRouter);
  api.use('/units', unitsRouter);
  api.use('/payment-methods', paymentMethodsRouter);
  api.use('/bank-accounts', bankAccountsRouter);
  api.use('/customers', customersRouter);
  api.use('/products', productsRouter);
  api.use('/suppliers', suppliersRouter);
  api.use('/stock', stockRouter);
  api.use('/invoices', invoicesRouter);
  api.use('/payments', paymentsRouter);
  api.use('/bookings', bookingsRouter);
  api.use('/gps', gpsRouter);
  api.use('/credits', creditsRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/reports', reportsRouter);
  api.use('/expenses', expensesRouter);
  api.use('/expense-categories', expenseCategoriesRouter);
  api.use('/cash-counts', cashCountsRouter);
  api.use('/sales-returns', salesReturnsRouter);
  api.use('/recovery-areas', recoveryAreasRouter);
  api.use('/payroll', payrollRouter);
  api.use('/whatsapp', whatsappRouter);
  api.use('/recovery', recoveryRouter);
  api.use('/recovery-settings', recoverySettingsRouter);
  api.use('/settings', settingsRouter);
  app.use(API_PREFIX, api);

  // The Windows app's one process serves the screens as well. After the API, so
  // no path of the app can shadow one of the API's; before the 404, so a route of
  // the app (/sales/new) gets the page rather than a JSON error.
  // Pictures held in R2 are shown from another origin, which the page's policy must name.
  if (webAppDir) app.use(webApp(webAppDir, env.R2 ? new URL(env.R2.publicUrl).origin : undefined));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
