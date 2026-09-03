/**
 * PM2 process definition for the API.
 *
 *   pm2 start deploy/ecosystem.config.cjs
 *   pm2 save && pm2 startup     # once, so it survives a reboot
 *
 * One instance, deliberately. The rate limiters and the invoice-number
 * counter's row lock are correct for a single process; running a cluster
 * would need a shared store for the former before it was safe.
 *
 * Configuration comes from the repository-root `.env`, which the process
 * reads itself (`server/src/config/env.ts`). Real environment variables set
 * here or in the shell take precedence over the file, so a deployment can
 * override a value without editing it.
 */
const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'naimat-api',
      cwd: path.resolve(__dirname, '..', 'server'),
      script: 'dist/server.js',
      instances: 1,
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
      },
      // The process exits on its own when it cannot start safely (bad
      // configuration, unreachable database); PM2 restarts it with a growing
      // delay rather than hammering a database that is still coming up.
      autorestart: true,
      exp_backoff_restart_delay: 500,
      max_restarts: 20,
      max_memory_restart: '400M',
      // SIGTERM triggers the app's own graceful shutdown, which drains
      // in-flight requests for up to 10 seconds before the pool is released.
      kill_timeout: 12000,
      wait_ready: false,
      time: true,
      merge_logs: true,
      out_file: path.resolve(__dirname, '..', 'logs', 'api.out.log'),
      error_file: path.resolve(__dirname, '..', 'logs', 'api.err.log'),
    },
  ],
};
