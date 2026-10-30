import { FileSpreadsheet } from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { DownloadButton } from '@/components/ui/download-button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import type { ImportColumn, ImportSpec } from './product-import.api';

/**
 * What a file must look like, shown before a file is chosen.
 *
 * Everything on it comes from the server's own column list: the headings, which
 * are required, what goes in them, and the other names each accepts. So this page
 * can never promise a column the importer does not read.
 */

const GROUPS: { group: ImportColumn['group']; title: string; note?: string }[] = [
  { group: 'product', title: 'The product' },
  { group: 'stock', title: 'Stock' },
  {
    group: 'pack',
    title: 'A second way of selling it — a pack or carton',
    note: 'Fill in all four Pack columns, or leave them all blank.',
  },
];

export function ImportInstructions({
  spec,
  isPending,
  error,
  onRetry,
}: {
  spec: ImportSpec | undefined;
  isPending: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  if (isPending) return <LoadingState label="Loading the instructions…" />;
  if (error || !spec) return <ErrorState message={error?.message ?? 'The instructions could not be loaded.'} onRetry={onRetry} />;

  return (
    <div className="grid grid-cols-1 gap-5">
      <section aria-labelledby="import-file-rules">
        <h3 id="import-file-rules" className="text-body font-semibold">
          How the file must be set out
        </h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-body-sm text-ink-muted">
          <li>
            An <strong className="text-ink">Excel</strong> file (.xlsx) or a <strong className="text-ink">CSV</strong> file (.csv).
            An older .xls file must be saved as .xlsx first.
          </li>
          <li>
            The <strong className="text-ink">first row holds the column headings</strong>, written as in the table below. Only the
            first sheet of a workbook is read.
          </li>
          <li>
            <strong className="text-ink">One product on each row.</strong> At most {spec.maxRows.toLocaleString()} products and{' '}
            {spec.maxFileMegabytes} MB per file.
          </li>
          <li>
            Columns can be in any order, and headings are matched ignoring capitals and spaces. Columns not listed here are ignored.
          </li>
          <li>
            Nothing is saved until the file has been checked and you press <strong className="text-ink">Import</strong>. If any row
            has a mistake, <strong className="text-ink">nothing is imported</strong> and every mistake is listed with its row.
          </li>
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DownloadButton path="/products/import/template" query={{ format: 'xlsx' }} filename="products-import-template.xlsx">
            <FileSpreadsheet aria-hidden className="mr-1.5 h-4 w-4" />
            Download Excel template
          </DownloadButton>
          <DownloadButton path="/products/import/template" query={{ format: 'csv' }} filename="products-import-template.csv">
            Download CSV template
          </DownloadButton>
          <span className="text-caption text-ink-muted">
            The template has the headings, two example rows and these instructions. Delete the example rows before importing.
          </span>
        </div>
      </section>

      <section aria-labelledby="import-columns">
        <h3 id="import-columns" className="text-body font-semibold">
          Columns the file may have
        </h3>
        <p className="mt-1 text-body-sm text-ink-muted">
          <Badge tone="danger">Required</Badge> columns must be in the file and filled in on every row. The rest can be left out.
        </p>

        <div className="mt-3 overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[40rem] border-collapse text-left text-body-sm">
            <caption className="sr-only">Columns accepted in a product import file</caption>
            <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Column heading
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  What to enter
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Example
                </th>
              </tr>
            </thead>
            {GROUPS.map(({ group, title, note }) => {
              const columns = spec.columns.filter((column) => column.group === group);
              if (columns.length === 0) return null;
              return (
                <tbody key={group} className="border-t border-line">
                  <tr className="bg-surface-sunken/60">
                    <th scope="colgroup" colSpan={3} className="px-3 py-1.5 text-caption font-semibold text-ink">
                      {title}
                      {note && <span className="ml-2 font-normal text-ink-muted">{note}</span>}
                    </th>
                  </tr>
                  {columns.map((column) => (
                    <tr key={column.key} className="border-t border-line align-top">
                      <th scope="row" className="whitespace-nowrap px-3 py-2 font-semibold">
                        {column.heading}
                        {column.required && (
                          <span className="ml-2 align-middle">
                            <Badge tone="danger">Required</Badge>
                          </span>
                        )}
                      </th>
                      <td className="px-3 py-2 text-ink-muted">
                        {column.summary}
                        {column.aliases.length > 0 && (
                          <span className="mt-1 block text-caption">Also accepted as: {column.aliases.join(', ')}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular text-ink">{column.example}</td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      </section>

      <section aria-labelledby="import-names">
        <h3 id="import-names" className="text-body font-semibold">
          Categories and units must match Settings
        </h3>
        <p className="mt-1 text-body-sm text-ink-muted">
          Spell them exactly as below (capitals do not matter). One that is not listed can be added for you, if you tick the box
          after choosing the file.
        </p>
        <dl className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NameList label="Your categories" names={spec.categories} empty="None yet — tick the box to create them from your file." />
          <NameList label="Your units" names={spec.units} empty="None yet — tick the box to create them from your file." />
        </dl>
      </section>
    </div>
  );
}

function NameList({ label, names, empty }: { label: string; names: string[]; empty: string }) {
  return (
    <div>
      <dt className="text-caption font-medium text-ink-muted">{label}</dt>
      <dd className="mt-1 flex flex-wrap gap-1.5">
        {names.length === 0 ? (
          <span className="text-body-sm text-ink-muted">{empty}</span>
        ) : (
          names.map((name) => (
            <span key={name} className="rounded-md border border-line bg-surface px-2 py-0.5 text-body-sm">
              {name}
            </span>
          ))
        )}
      </dd>
    </div>
  );
}
