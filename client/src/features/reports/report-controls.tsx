import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Printer, RotateCcw, Search } from 'lucide-react';
import { Input, Select } from '@/components/ui/field';
import { DateRangeField } from '@/components/ui/date-range-field';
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
 * nothing — an control with no effect is worse than a missing one.
 *
 * The three export actions are plain links rather than buttons that assemble a
 * file in memory: the request carries the session cookie, the server sets the
 * disposition, and the browser saves or previews. The Print link asks for the
 * same PDF inline, so what is printed is the document, not a screenshot of a
 * web page.
 */

const OPTIONS_STALE_TIME = 5 * 60_000;

export interface ReportControlsProps {
  reportKey: ReportKey;
  filters: ReportFilter[];
  query: ReportQuery;
  search: string;
  onSearchChange: (value: string) => void;
  onQueryChange: <K extends keyof ReportQuery>(key: K, value: string) => void;
  onReset: () => void;
  /** Disabled while the report is loading — an export of nothing is confusing. */
  exportsDisabled: boolean;
}

export function ReportControls({
  reportKey,
  filters,
  query,
  search,
  onSearchChange,
  onQueryChange,
  onReset,
  exportsDisabled,
}: ReportControlsProps) {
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

  const exportHref = (format: 'pdf' | 'xlsx', inline = false) => exportUrl(reportKey, query, format, { inline });

  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-border px-5 py-4">
      {shows('dateRange') && (
        <DateRangeField
          showLabels
          from={query.dateFrom ?? ''}
          to={query.dateTo ?? ''}
          onChange={(next) => {
            // Two calls rather than one: `onQueryChange` is a functional
            // update, so a range picked in the calendar — which moves both ends
            // at once — still lands as a single render.
            onQueryChange('dateFrom', next.from);
            onQueryChange('dateTo', next.to);
          }}
        />
      )}

      {shows('search') && (
        <label className="relative flex min-w-52 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
          Search
          <Search
            aria-hidden
            className="pointer-events-none absolute bottom-2.5 left-3 h-4 w-4 text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Name or code"
            className="h-9 pl-9 text-sm"
          />
        </label>
      )}

      {shows('customer') && (
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Customer
          <Select
            value={query.customerId ?? 'all'}
            onChange={(event) => onQueryChange('customerId', event.target.value)}
            className="h-9 w-48 text-sm"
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
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Supplier
          <Select
            value={query.supplierId ?? 'all'}
            onChange={(event) => onQueryChange('supplierId', event.target.value)}
            className="h-9 w-48 text-sm"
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
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Product
          <Select
            value={query.productId ?? 'all'}
            onChange={(event) => onQueryChange('productId', event.target.value)}
            className="h-9 w-48 text-sm"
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
        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Category
          <Select
            value={query.categoryId ?? 'all'}
            onChange={(event) => onQueryChange('categoryId', event.target.value)}
            className="h-9 w-44 text-sm"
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

      {/* Full width on a phone so Reset and the export group land on separate
          rows rather than forcing the card 393px wide inside a 360px screen.
          The group itself is 306px and stays intact — splitting its shared edge
          across two lines would read as three unrelated buttons. */}
      <div className="flex w-full flex-wrap items-end justify-end gap-2 sm:ml-auto sm:w-auto">
        <Button size="sm" variant="ghost" onClick={onReset}>
          <RotateCcw aria-hidden className="h-4 w-4" />
          Reset
        </Button>

        {exportsDisabled ? (
          <span className="text-xs text-muted-foreground">Preparing…</span>
        ) : (
          <>
            {/* A segmented group: one shared edge rather than three separate
                outlines, which reads as one export control instead of three
                competing buttons. They cannot collapse into a dropdown — all
                three accessible names must remain present. */}
            <div className="flex -space-x-px">
              {/* Print stays a link: it opens the PDF inline in a new tab for the
                  browser's own print view, which is a navigation, not a save. */}
              <ButtonLink href={exportHref('pdf', true)} target="_blank" rel="noreferrer" className="rounded-r-none">
                <Printer aria-hidden className="h-4 w-4" />
                Print
              </ButtonLink>
              {/* The two saves fetch in the page, so a download-manager
                  extension has no remote URL to take over and the request keeps
                  its session cookie. */}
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
          </>
        )}
      </div>
    </div>
  );
}
