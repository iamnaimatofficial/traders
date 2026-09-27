import { useCallback, useState } from 'react';
import { REPORT_KEYS } from './reports.api';
import type { ReportKey } from './reports.api';

/**
 * The reports a person runs every day, kept at the top of the list.
 *
 * Fifteen reports is a long list to read when the answer is almost always one
 * of three. Pinning is the cheapest fix: no server round trip, no new column,
 * and the list is short enough that the whole feature is a stored array of
 * keys.
 *
 * Stored per user rather than per browser. A shop counter is shared — the owner
 * and whoever is on the till use the same machine — and one person's shortcuts
 * are not the other's. It is still local to that browser: this is a
 * convenience, not a setting worth a table, and somebody signing in on a
 * different machine simply starts with none.
 *
 * Every read and write is guarded. Storage throws in a private window and when
 * site data is blocked, and a pinned shortcut is never worth a blank screen.
 */

const storageKey = (userId: string) => `nt.reports.pinned.${userId}`;

const isReportKey = (value: unknown): value is ReportKey =>
  typeof value === 'string' && (REPORT_KEYS as readonly string[]).includes(value);

export function readPinnedReports(userId: string): ReportKey[] {
  try {
    const stored = window.localStorage.getItem(storageKey(userId));
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    // Filtered against the current catalogue of keys, so a report removed in a
    // later release drops out of somebody's pins instead of 404ing on click.
    return Array.isArray(parsed) ? parsed.filter(isReportKey) : [];
  } catch {
    return [];
  }
}

function writePinnedReports(userId: string, keys: ReportKey[]): void {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(keys));
  } catch {
    // Ignored on purpose: the pins still hold for this session.
  }
}

export interface PinnedReports {
  keys: ReportKey[];
  isPinned: (key: ReportKey) => boolean;
  toggle: (key: ReportKey) => void;
}

export function usePinnedReports(userId: string): PinnedReports {
  // Read once on mount rather than on every render: nothing else in the tab
  // writes this key, so the state and the store cannot drift apart.
  const [keys, setKeys] = useState<ReportKey[]>(() => readPinnedReports(userId));

  const toggle = useCallback(
    (key: ReportKey) => {
      setKeys((current) => {
        // Newly pinned reports go to the end, so the order is the order they
        // were pinned in and an existing shortcut never moves under the cursor.
        const next = current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key];
        writePinnedReports(userId, next);
        return next;
      });
    },
    [userId],
  );

  const isPinned = useCallback((key: ReportKey) => keys.includes(key), [keys]);

  return { keys, isPinned, toggle };
}
