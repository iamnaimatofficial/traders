import { limitReached } from '../../src/modules/storage/r2-usage.js';
import type { RequestBudget, RequestClass } from '../../src/modules/storage/r2-usage.js';

/**
 * A request budget a test controls: it allows `allowed` counted requests, then refuses
 * every request the way the real counter does once a month's allowance is used up.
 */
export function fakeBudget(allowed = Number.POSITIVE_INFINITY) {
  const spent: RequestClass[] = [];
  let opened = 0;
  let asked = 0;
  const closed = () => spent.length >= allowed;
  const value: RequestBudget = {
    async spend(kind) {
      asked += 1;
      if (closed()) throw limitReached();
      spent.push(kind);
    },
    async assertOpen() {
      opened += 1;
      if (closed()) throw limitReached();
    },
  };
  return {
    value,
    /** What was let through, in order. */
    spent,
    /** How many times a free request asked whether R2 may be used. */
    opened: () => opened,
    /** How many counted requests were asked for, refused ones included. */
    asked: () => asked,
  };
}
