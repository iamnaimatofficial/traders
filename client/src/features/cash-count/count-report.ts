import { fromRecord } from './cash-count';
import type { Count } from './cash-count';
import type { CashCountRecord } from './cash-count.api';

/** What the printed report shows: a finalized count, or the one still being made. */
export interface CountReport {
  count: Count;
  at: string | Date;
  by: string;
  finalized: boolean;
  difference: string | null;
  note: string | null;
}

export const reportOf = (record: CashCountRecord): CountReport => ({
  count: fromRecord(record),
  at: record.at,
  by: record.countedByName,
  finalized: record.status === 'FINAL',
  difference: record.difference,
  note: record.note,
});
