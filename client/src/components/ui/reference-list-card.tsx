import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { countOf } from '@/lib/format';
import type { PaginationMeta } from '@/lib/api';
import { Button } from './button';
import { Card, CardHeader } from './card';
import { DataTable } from './data-table';
import type { Column } from './data-table';
import { InitialsAvatar } from './initials-avatar';
import { ListToolbar } from './list-toolbar';
import { SegmentedControl } from './segmented-control';

/**
 * The card used by the settings reference lists — product categories, customer
 * types, units, expense categories, payment methods, recovery areas, and anything
 * of that shape added later.
 *
 * What is shared here is deliberately only the *shell*: the card, its header,
 * the search-and-status toolbar, the table and the empty copy. Each panel keeps
 * its own `columns` and its own form dialog, because those are the parts that
 * genuinely differ — a schema-driven generic panel would have to model field
 * types, validation and partial-update diffing, which is a great deal of
 * machinery to avoid writing small forms.
 *
 * The strings a reference list repeats — the search label and placeholder, the
 * loading label, the pagination unit, the scroll-region name, the empty-state
 * titles and the count — are derived from `nouns` and `noun` rather than passed,
 * so a new panel cannot word them inconsistently. `addLabel` and
 * `emptyDescription` are passed because neither is derivable — the
 * customer-type panel's button says "Add type", not "Add customer type".
 */
export interface ReferenceListCardProps<T, S extends string> {
  /** Lower-case plural of what the list holds, e.g. `categories`. */
  nouns: string;
  /** Lower-case singular, for a count of one: "1 category". */
  noun: string;
  /** The section's icon, shown in the indigo of the settings lists. */
  icon: LucideIcon;
  title: string;
  description: string;
  /** Wording of the add control, e.g. `Add category`. Not derived: the customer-type panel says "Add type". */
  addLabel: string;
  /** Empty-state body shown when the list is genuinely empty rather than filtered. */
  emptyDescription: string;
  onAdd: () => void;

  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  meta?: PaginationMeta;
  isPending: boolean;
  isError: boolean;
  error?: Error | null;
  onRetry: () => void;
  onPageChange: (page: number) => void;

  search: string;
  onSearchChange: (value: string) => void;
  status: S;
  onStatusChange: (value: S) => void;
  isFiltered: boolean;

  /** The panel's form dialog. Rendered inside the card, after the table. */
  children?: ReactNode;
}

const STATUS_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const sentenceCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/**
 * A list row's first cell: the record's initials on a tint chosen from its name,
 * the name, and an optional second line.
 */
export function ListNameCell({ name, detail }: { name: string; detail?: ReactNode }) {
  return (
    <span className="flex items-center gap-3">
      <InitialsAvatar name={name} size="sm" />
      <span className="min-w-0">
        <span className="block font-medium">{name}</span>
        {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
      </span>
    </span>
  );
}

export function ReferenceListCard<T, S extends string>({
  nouns,
  noun,
  icon,
  title,
  description,
  addLabel,
  emptyDescription,
  onAdd,
  columns,
  rows,
  rowKey,
  meta,
  isPending,
  isError,
  error,
  onRetry,
  onPageChange,
  search,
  onSearchChange,
  status,
  onStatusChange,
  isFiltered,
  children,
}: ReferenceListCardProps<T, S>) {
  const addButton = (
    <Button size="sm" onClick={onAdd}>
      <Plus aria-hidden className="h-4 w-4" />
      {addLabel}
    </Button>
  );

  return (
    <Card>
      <CardHeader
        icon={icon}
        tint="indigo"
        title={title}
        description={description}
        meta={
          meta && (
            <span className="rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-caption font-semibold tabular text-ink-muted">
              {countOf(meta.total, noun, nouns)}
            </span>
          )
        }
        actions={addButton}
      />

      <ListToolbar
        search={search}
        onSearchChange={onSearchChange}
        searchLabel={`Search ${nouns}`}
        placeholder={`Search ${nouns}…`}
      >
        <SegmentedControl
          label="Filter by status"
          value={status as string}
          options={STATUS_OPTIONS}
          onChange={(value) => onStatusChange(value as S)}
        />
      </ListToolbar>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        isPending={isPending}
        isError={isError}
        error={error}
        onRetry={onRetry}
        loadingLabel={`Loading ${nouns}…`}
        skeletonRows={6}
        stickyHeader
        scrollLabel={`${sentenceCase(nouns)}, scrollable`}
        unit={nouns}
        meta={meta}
        onPageChange={onPageChange}
        empty={{
          title: isFiltered ? `No matching ${nouns}` : `No ${nouns} yet`,
          description: isFiltered ? 'Try a different search term or filter.' : emptyDescription,
          action: isFiltered ? undefined : addButton,
        }}
      />

      {children}
    </Card>
  );
}
