/**
 * The reports' period bar now lives in `components/ui/quick-range-bar`, where the
 * sales and payment lists use it too. Kept as a re-export so the reports screen —
 * and its tests — keep importing it under the name they always have.
 */
export { QuickRangeBar as ReportRangeBar } from '@/components/ui/quick-range-bar';
export type { QuickRangeBarProps as ReportRangeBarProps } from '@/components/ui/quick-range-bar';
