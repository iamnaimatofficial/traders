import { pino } from 'pino';
import { env } from './env.js';

/** What never reaches the log, whoever writes the line. */
export const LOG_REDACTION = {
  paths: [
    'req.headers.cookie',
    'req.headers.authorization',
    'req.headers["x-shop-key"]',
    'res.headers["set-cookie"]',
    'password',
    'passwordHash',
    '*.password',
    '*.passwordHash',
    'token',
    '*.token',
  ],
  censor: '[redacted]',
};

/**
 * Application logger.
 *
 * Production emits newline-delimited JSON so PM2 log files stay machine
 * readable; development uses pino-pretty when it is installed. Sensitive
 * request fields are redacted centrally so no call site has to remember.
 */
export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  base: { service: 'naimat-api' },
  redact: LOG_REDACTION,
  ...(env.isProduction
    ? {}
    : {
        transport: {
          target: 'pino-pretty',
          // SYS: the PC's own clock. Without it the times are UTC, hours off from
          // the shop's, and from the Windows app's notes in the same log file.
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,service' },
        },
      }),
});

export type Logger = typeof logger;
