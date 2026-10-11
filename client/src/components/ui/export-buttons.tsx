import { FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { ButtonLink } from './button';
import { DownloadButton } from './download-button';
import type { RequestOptions } from '@/lib/api';

/**
 * Print, save as PDF, save as Excel — one control, three settings.
 *
 * Shared by the reports, the ledgers and the payment log, so the same three
 * words sit in the same order and behave the same way everywhere:
 *
 *  - **Print** opens the PDF inline in a new tab, which is the browser's own
 *    print preview. It is a link, not a download: a navigation the user can see.
 *  - **PDF** and **Excel** fetch inside the page, so a download-manager extension
 *    has no URL to take over and the request keeps its session cookie. See
 *    `DownloadButton`.
 *
 * All three ask the server for the same document with the same filters, so what
 * prints is what is saved.
 *
 * `path` is the API path of the export endpoint, e.g. `/payments/export`. The
 * caller passes the query without `format` or `inline`; they are added here.
 */
export function ExportButtons({
  path,
  query,
  filename,
}: {
  path: string;
  query?: RequestOptions['query'];
  /** The name to save under, without an extension. */
  filename: string;
}) {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  const params = new URLSearchParams({ format: 'pdf', inline: 'true' });
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(name, String(value));
  }

  return (
    <div role="group" aria-label="Print or download" className="flex -space-x-px">
      <ButtonLink
        href={`${base}${path}?${params.toString()}`}
        target="_blank"
        rel="noreferrer"
        className="rounded-r-none"
      >
        <Printer aria-hidden className="h-4 w-4" />
        Print
      </ButtonLink>
      <DownloadButton path={path} query={{ ...query, format: 'pdf' }} filename={`${filename}.pdf`} className="rounded-none">
        <FileText aria-hidden className="h-4 w-4" />
        PDF
      </DownloadButton>
      <DownloadButton
        path={path}
        query={{ ...query, format: 'xlsx' }}
        filename={`${filename}.xlsx`}
        className="rounded-l-none"
      >
        <FileSpreadsheet aria-hidden className="h-4 w-4" />
        Excel
      </DownloadButton>
    </div>
  );
}
