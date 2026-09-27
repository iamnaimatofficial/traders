import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Printer, RotateCcw, Search } from 'lucide-react';
import { Input, Select } from '@/components/ui/field';
import { Button, ButtonLink } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from '@/features/invoices/customer-options';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import { activeSupplierOptionsQueryKey, fetchActiveSupplierOptions } from '@/features/suppliers/supplier-options';
import { exportUrl } from './reports.api';
import type { ReportFilter, ReportKey, ReportQuery } from './reports.api';

/**
 * The report controls.
 *
 * Only the controls a report honours are shown. The server states which those
 * are, so a customer picker cannot appear above a stock report and quietly do
 * nothing — a control with no effect is worse than a missing one.
 *
 * Split in two because the two halves now sit in different places: the period
 * belongs to the screen (`ReportRangeBar`, shared by the overview and every
 * report), while the narrowings below belong to the one report that declared
 * them. The exports sit in the card header, where they stay put as the table
 * scrolls.
 */

const OPTIONS_STALE_TIME = 5 * 60_000;

export interface ReportFiltersProps {
  filters: ReportFilter[];
  query: ReportQuery;
  search: string;
  onSearchChange: (value: string) => void;
  onQueryChange: <K extends keyof ReportQuery>(key: K, value: string) => void;
  onReset: () => void;
  /** Whether anything is narrowed, so Reset is offered only when it would do something. */
  isFiltered: boolean;
}

export function ReportFilters({
  filters,
  query,
  search,
  onSearchChange,
  onQueryChange,
  onReset,
  isFiltered,
}: ReportFiltersProps) {
  const shows = (filter: ReportFilter) => filters.includes(filter);

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
    staleTime: OPTIONS_STALE_TIME,
    enabled: shows('customer'),
  });

  const suppliers = useQuery({
    queryKey: activeSupplierOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveSupplierOptions(signal),
    staleTime: OPTIONS_STALE_TIME,
    enabled: shows('supplier'),
  });

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveProductOptions(signal),
    staleTime: OPTIONS_STALE_TIME,
    enabled: shows('product'),
  });

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: OPTIONS_STALE_TIME,
    enabled: shows('category'),
  });

  return (
    <div className="flex flex-wrap items-end gap-3">
      {shows('search') && (
        <label className="relative flex min-w-52 flex-1 flex-col gap-1 text-caption font-medium text-ink-muted">
          Search
          <Search aria-hidden className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-ink-subtle sm:bottom-2.5" />
          <Input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Name or code"
            className="h-10 pl-9 text-body-sm sm:h-9"
          />
        </label>
      )}

      {shows('customer') && (
        <label className="flex flex-col gap-1 text-caption font-medium text-ink-muted">
          Customer
          <Select
            value={query.customerId ?? 'all'}
            onChange={(event) => onQueryChange('customerId', event.target.value)}
            className="h-10 w-48 text-body-sm sm:h-9"
          >
            <option value="all">All customers</option>
            {customers.data?.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      {shows('supplier') && (
        <label className="flex flex-col gap-1 text-caption font-medium text-ink-muted">
          Supplier
          <Select
            value={query.supplierId ?? 'all'}
            onChange={(event) => onQueryChange('supplierId', event.target.value)}
            className="h-10 w-48 text-body-sm sm:h-9"
          >
            <option value="all">All suppliers</option>
            {suppliers.data?.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.companyName}
              </option>
            ))}
          </Select>
        </label>
      )}

      {shows('product') && (
        <label className="flex flex-col gap-1 text-caption font-medium text-ink-muted">
          Product
          <Select
            value={query.productId ?? 'all'}
            onChange={(event) => onQueryChange('productId', event.target.value)}
            className="h-10 w-48 text-body-sm sm:h-9"
          >
            <option value="all">All products</option>
            {products.data?.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      {shows('category') && (
        <label className="flex flex-col gap-1 text-caption font-medium text-ink-muted">
          Category
          <Select
            value={query.categoryId ?? 'all'}
            onChange={(event) => onQueryChange('categoryId', event.target.value)}
            className="h-10 w-44 text-body-sm sm:h-9"
          >
            <option value="all">All categories</option>
            {categories.data?.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
        </label>
      )}

      {isFiltered && (
        <Button size="sm" variant="ghost" onClick={onReset}>
          <RotateCcw aria-hidden className="h-4 w-4" />
          Clear filters
        </Button>
      )}
    </div>
  );
}

export interface ReportExportsProps {
  reportKey: ReportKey;
  query: ReportQuery;
  /** Disabled while the report is loading — an export of nothing is confusing. */
  disabled: boolean;
}

/**
 * Print, PDF and Excel.
 *
 * Print stays a link: it opens the same PDF inline for the browser's own print
 * view, so what comes out of the printer is the document rather than a
 * screenshot of a web page. The two saves fetch in the page instead, so a
 * download-manager extension has no remote URL to take over and the request
 * keeps its session cookie.
 *
 * All three carry the current filters, which is what stops an export handing
 * back a different report from the one on screen.
 */
export function ReportExports({ reportKey, query, disabled }: ReportExportsProps) {
  if (disabled) {
    return <span className="text-caption text-ink-muted">Preparing…</span>;
  }

  return (
    /* A segmented group: one shared edge rather than three separate outlines,
       which reads as one export control instead of three competing buttons.
       They cannot collapse into a dropdown — all three accessible names must
       remain present. */
    <div className="flex -space-x-px">
      <ButtonLink
        href={exportUrl(reportKey, query, 'pdf', { inline: true })}
        target="_blank"
        rel="noreferrer"
        className="rounded-r-none"
      >
        <Printer aria-hidden className="h-4 w-4" />
        Print
      </ButtonLink>
      <DownloadButton
        path={`/reports/${reportKey}/export`}
        query={{ ...query, format: 'pdf' }}
        filename={`${reportKey}.pdf`}
        className="rounded-none"
      >
        <FileText aria-hidden className="h-4 w-4" />
        Export PDF
      </DownloadButton>
      <DownloadButton
        path={`/reports/${reportKey}/export`}
        query={{ ...query, format: 'xlsx' }}
        filename={`${reportKey}.xlsx`}
        className="rounded-l-none"
      >
        <FileSpreadsheet aria-hidden className="h-4 w-4" />
        Export Excel
      </DownloadButton>
    </div>
  );
}
