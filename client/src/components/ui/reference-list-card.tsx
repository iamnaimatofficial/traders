import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Card, CardHeader } from './card';
import { Button } from './button';
import { DataTable } from './data-table';
import type { Column } from './data-table';
import { ListToolbar } from './list-toolbar';
import { FilterSelect } from './toolbar';
import type { PaginationMeta } from '@/lib/api';

/**
 * The card used by the settings reference lists — product categories, customer
 * types, and anything of that shape added later.
 *
 * These panels were two files with the same 64-line body and different nouns.
 * What is extracted here is deliberately only the *shell*: the card, its header,
 * the search-and-status toolbar, the table and the empty copy. Each panel keeps
 * its own `columns` and its own form dialog, because those are the parts that
 * genuinely differ — a schema-driven generic panel would have to model field
 * types, validation and partial-update diffing, which is a great deal of
 * machinery to avoid writing two small forms.
 *
 * The seven strings that a reference list repeats — the search label and
 * placeholder, the loading label, the pagination unit, the scroll-region name
 * and the two empty-state titles — are derived from `nouns` rather than passed,
 * so a new panel cannot word them inconsistently. Only the plural is needed:
 * every derived string is about the collection, and the two places that name a
 * single record (`addLabel`, `emptyDescription`) are passed because neither is
 * derivable — the customer-type panel's button says "Add type", not
 * "Add customer type".
 */
export interface ReferenceListCardProps<T, S extends string> {
  /** Lower-case plural of what the list holds, e.g. `categories`. */
  nouns: string;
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

const sentenceCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function ReferenceListCard<T, S extends string>({
  nouns,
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
      <CardHeader title={title} description={description} actions={addButton} />

      <ListToolbar
        search={search}
        onSearchChange={onSearchChange}
        searchLabel={`Search ${nouns}`}
        placeholder={`Search ${nouns}…`}
      >
        <FilterSelect
          label="Filter by status"
          value={status}
          onChange={(event) => onStatusChange(event.target.value as S)}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </FilterSelect>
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
