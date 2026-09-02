import type { RequestHandler } from 'express';
import type { ZodTypeAny, z } from 'zod';

/**
 * Request validation convention.
 *
 * Controllers never read `req.body` directly. They call `validated(req).body`,
 * which is populated by this middleware from a Zod schema. That guarantees the
 * service layer only ever sees parsed, coerced, trusted input — the server does
 * not rely on the browser having validated anything.
 */
export interface RequestSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export interface ValidatedRequest<S extends RequestSchemas> {
  body: S['body'] extends ZodTypeAny ? z.infer<S['body']> : undefined;
  query: S['query'] extends ZodTypeAny ? z.infer<S['query']> : undefined;
  params: S['params'] extends ZodTypeAny ? z.infer<S['params']> : undefined;
}

const VALIDATED = Symbol.for('naimat.validated');

export function validate<S extends RequestSchemas>(schemas: S): RequestHandler {
  return (req, _res, next) => {
    try {
      const result = {
        body: schemas.body ? schemas.body.parse(req.body) : undefined,
        query: schemas.query ? schemas.query.parse(req.query) : undefined,
        params: schemas.params ? schemas.params.parse(req.params) : undefined,
      };
      // Express 5 makes `req.query` a getter, and overwriting `req.body` loses
      // the raw payload, so parsed output is stored beside them instead.
      Reflect.set(req, VALIDATED, result);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Reads the parsed payload attached by `validate`. Throws rather than returning
 * `undefined` if the route forgot the middleware — a wiring bug should surface
 * on the first request, not as a silent `undefined` deep inside a service.
 */
export function validated<S extends RequestSchemas>(req: unknown): ValidatedRequest<S> {
  const result = Reflect.get(req as object, VALIDATED) as ValidatedRequest<S> | undefined;
  if (!result) {
    throw new Error('Route is missing the validate() middleware for its request schema.');
  }
  return result;
}
