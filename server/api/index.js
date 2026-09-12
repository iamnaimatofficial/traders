/**
 * Serverless entry point for the API.
 *
 * `server.ts` is the entry point for a machine that owns a process: it binds a
 * port, installs signal handlers, prepares the upload directory and drains
 * in-flight requests on SIGTERM. None of that exists here. A serverless platform
 * hands the function one request and decides for itself when the instance lives
 * and dies, so this file builds the Express app and hands it over — an Express
 * app is already a `(req, res)` handler, which is exactly what the runtime
 * calls.
 *
 * Note what this file does *not* import: anything under `src/`. That is
 * TypeScript and never runs on the platform. `npm run build` compiles it to
 * `dist/`, and `dist/` is what is imported below.
 *
 * ## Why the app is built inside a try, and lazily
 *
 * Configuration is validated the moment `dist/config/env.js` is loaded, and
 * `assertProductionSafety()` refuses to run with a session cookie that would
 * travel in clear text or a placeholder signing secret. Both are the right
 * behaviour — the process must not serve a shop's till while misconfigured.
 *
 * But a module that throws while loading crashes the invocation, and a crashed
 * invocation is all the platform will say: `FUNCTION_INVOCATION_FAILED`, a 500,
 * and an error ID. The reason exists only in the runtime logs, which is a poor
 * place to learn that one environment variable is missing.
 *
 * So the imports are dynamic and wrapped. A misconfigured deployment answers
 * every request with a plain 503 that says it is misconfigured, and writes the
 * specific reason to the log as a single readable line. The deployment is
 * equally broken either way; it is now a broken deployment that can be
 * diagnosed. The reason is deliberately kept out of the response body: one of
 * the things it can report is that the signing secret is still the placeholder
 * published in this repository, which is nobody else's business.
 */

/** @type {Promise<{ app?: import('express').Express, failure?: Error }>|undefined} */
let building;

async function build() {
  try {
    const { assertProductionSafety } = await import('../dist/config/env.js');
    const { createApp } = await import('../dist/app.js');
    assertProductionSafety();
    return { app: createApp() };
  } catch (error) {
    // console rather than the app's logger: the logger lives behind the same
    // config that just failed to load.
    console.error(
      '\n[naimat-api] The API cannot start. Fix the configuration in the project settings and redeploy.\n',
      error instanceof Error ? error.message : error,
      '\n',
    );
    return { failure: error instanceof Error ? error : new Error(String(error)) };
  }
}

export default async function handler(request, response) {
  // Cached, not retried: every failure this catches is a configuration error,
  // which will fail identically on the next request and every one after it.
  building ??= build();
  const { app, failure } = await building;

  if (failure) {
    response.statusCode = 503;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(
      JSON.stringify({
        error: {
          code: 'CONFIGURATION_ERROR',
          message:
            'The API is not configured correctly and cannot start. The reason is in this deployment’s runtime logs.',
        },
      }),
    );
    return;
  }

  app(request, response);
}
