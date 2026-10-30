import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileUp } from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { ImportInstructions } from './import-instructions';
import { fetchImportSpec, importSpecQueryKey, sendProductImport } from './product-import.api';
import type { ImportMode, ImportOptions, ImportPreviewRow, ImportReport } from './product-import.api';

/**
 * Import products from an Excel or CSV file.
 *
 * Three beats, in this order on the screen:
 *   1. the instructions — what the file must look like and which columns it may
 *      have — before anyone has chosen anything;
 *   2. choosing a file, which is checked straight away without saving anything,
 *      and the answer shown: what would be added, what would change, and every
 *      mistake with its row and column;
 *   3. pressing Import, which is only possible once the check came back clean.
 *
 * The file is held here in the browser between 2 and 3 and sent again for the real
 * import, so the server decides against the catalogue as it is at that moment.
 */

const ACTION_LABEL: Record<ImportPreviewRow['action'], { label: string; tone: 'success' | 'accent' | 'neutral' | 'danger' }> = {
  create: { label: 'New', tone: 'success' },
  update: { label: 'Update', tone: 'accent' },
  skip: { label: 'Skipped', tone: 'neutral' },
  error: { label: 'Mistake', tone: 'danger' },
};

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function ProductImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  // Which check the screen is waiting for; an answer to an older one is ignored,
  // so changing an option twice quickly cannot show the first answer.
  const latest = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<ImportOptions>({ mode: 'skip', createMissing: false });
  const [report, setReport] = useState<ImportReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<ImportReport | null>(null);

  const spec = useQuery({
    queryKey: importSpecQueryKey,
    queryFn: ({ signal }) => fetchImportSpec(signal),
    enabled: open,
    // The categories and units in it change as Settings does.
    staleTime: 0,
  });

  const check = useMutation({
    mutationFn: ({ target, chosen }: { target: File; chosen: ImportOptions; ticket: number }) =>
      sendProductImport(target, { ...chosen, dryRun: true }),
    onSuccess: (result, { ticket }) => {
      if (ticket !== latest.current) return;
      setReport(result);
      setProblem(null);
    },
    onError: (error, { ticket }) => {
      if (ticket !== latest.current) return;
      setReport(null);
      setProblem(error.message);
    },
  });

  const run = useMutation({
    mutationFn: () => sendProductImport(file as File, { ...options, dryRun: false }),
    onSuccess: async (result) => {
      if (!result.imported) {
        // The catalogue changed since the check and the file no longer passes.
        setReport(result);
        return;
      }
      setDone(result);
      setReport(null);
      toast({
        tone: 'success',
        title: `${plural(result.summary.create, 'product')} imported`,
        description: result.summary.update > 0 ? `${plural(result.summary.update, 'existing product')} updated.` : undefined,
      });
      await Promise.all(['products', 'stock', 'categories', 'units'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
    onError: (error) => setProblem(error.message),
  });

  const runCheck = (target: File, chosen: ImportOptions) => {
    latest.current += 1;
    setProblem(null);
    check.mutate({ target, chosen, ticket: latest.current });
  };

  const choose = (chosen: File | null) => {
    setDone(null);
    setReport(null);
    setProblem(null);
    setFile(chosen);
    if (chosen) runCheck(chosen, options);
  };

  const change = (next: Partial<ImportOptions>) => {
    const merged = { ...options, ...next };
    setOptions(merged);
    if (file && !done) runCheck(file, merged);
  };

  const again = () => {
    setDone(null);
    setReport(null);
    setProblem(null);
    setFile(null);
    if (input.current) input.current.value = '';
  };

  const checking = check.isPending;
  const importable = report !== null && report.issueCount === 0 && report.summary.create + report.summary.update > 0;
  const total = report ? report.summary.create + report.summary.update : 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title="Import products"
      description="Add many products at once from an Excel or CSV file."
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {done ? (
            <>
              <Button variant="secondary" size="sm" onClick={again}>
                Import another file
              </Button>
              <Button size="sm" onClick={onClose}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => run.mutate()} loading={run.isPending} disabled={!importable || checking || run.isPending}>
                {importable ? `Import ${plural(total, 'product')}` : 'Import'}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-5 p-5">
        {done ? (
          <DoneView report={done} />
        ) : (
          <>
            <details open={file === null} className="group rounded-md border border-line">
              <summary className="cursor-pointer select-none px-4 py-3 text-body font-semibold">
                Instructions — how to prepare the file
                <span className="ml-2 text-caption font-normal text-ink-muted group-open:hidden">(show)</span>
              </summary>
              <div className="border-t border-line p-4">
                <ImportInstructions
                  spec={spec.data}
                  isPending={spec.isPending}
                  error={spec.error}
                  onRetry={() => void spec.refetch()}
                />
              </div>
            </details>

            <section aria-labelledby="import-choose" className="grid grid-cols-1 gap-4 rounded-md border border-line p-4">
              <h3 id="import-choose" className="text-body font-semibold">
                Choose your file
              </h3>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor="import-file"
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface px-3 text-body-sm font-semibold hover:bg-surface-sunken focus-within:ring-2 focus-within:ring-focus"
                >
                  <FileUp aria-hidden className="h-4 w-4" />
                  {file ? 'Choose a different file' : 'Product file (.xlsx or .csv)'}
                  <input
                    id="import-file"
                    ref={input}
                    type="file"
                    accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    className="sr-only"
                    onChange={(event) => choose(event.target.files?.[0] ?? null)}
                  />
                </label>
                {file && (
                  <span className="min-w-0 truncate text-body-sm text-ink-muted">
                    {file.name} · {(file.size / 1024).toFixed(file.size < 10_240 ? 1 : 0)} KB
                  </span>
                )}
              </div>

              <fieldset className="grid grid-cols-1 gap-2">
                <legend className="text-body-sm font-medium">If a product with the same SKU already exists</legend>
                <ModeOption
                  mode="skip"
                  current={options.mode}
                  onChange={(mode) => change({ mode })}
                  title="Leave it as it is"
                  detail="Only products that are not in your catalogue yet are added."
                />
                <ModeOption
                  mode="update"
                  current={options.mode}
                  onChange={(mode) => change({ mode })}
                  title="Update it from the file"
                  detail="Use this for a new price list. A blank cell leaves the stored value alone. Only the SKU column is required. Unit, Pack and Opening Stock are never changed on an existing product."
                />
              </fieldset>

              <label className="flex items-start gap-2.5 text-body-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-[hsl(var(--brand))]"
                  checked={options.createMissing}
                  onChange={(event) => change({ createMissing: event.target.checked })}
                />
                <span>
                  <span className="font-medium">Add categories and units that do not exist yet</span>
                  <span className="block text-ink-muted">
                    Leave this off to be told about a misspelt category instead of getting a new one.
                  </span>
                </span>
              </label>
            </section>

            {checking && (
              <p role="status" className="text-body-sm text-ink-muted">
                Checking the file…
              </p>
            )}
            {problem && <Callout tone="danger" role="alert">{problem}</Callout>}
            {report && !checking && <ReportView report={report} />}
          </>
        )}
      </div>
    </Dialog>
  );
}

function ModeOption({
  mode,
  current,
  onChange,
  title,
  detail,
}: {
  mode: ImportMode;
  current: ImportMode;
  onChange: (mode: ImportMode) => void;
  title: string;
  detail: string;
}) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-body-sm', current === mode ? 'border-brand bg-brand-surface' : 'border-line')}>
      <input
        type="radio"
        name="import-mode"
        className="mt-0.5 h-4 w-4 accent-[hsl(var(--brand))]"
        checked={current === mode}
        onChange={() => onChange(mode)}
      />
      <span>
        <span className="font-medium">{title}</span>
        <span className="block text-ink-muted">{detail}</span>
      </span>
    </label>
  );
}

function ReportView({ report }: { report: ImportReport }) {
  const { summary } = report;
  const clean = report.issueCount === 0;

  return (
    <section aria-labelledby="import-result" className="grid grid-cols-1 gap-4">
      <h3 id="import-result" className="text-body font-semibold">
        {clean ? 'The file is ready to import' : 'The file has mistakes — nothing will be imported until they are fixed'}
      </h3>

      <ul className="flex flex-wrap gap-2" aria-label="Summary of the file">
        <li>
          <Badge tone="neutral">{plural(summary.rows, 'row')} read</Badge>
        </li>
        {summary.create > 0 && (
          <li>
            <Badge tone="success">{summary.create.toLocaleString()} new</Badge>
          </li>
        )}
        {summary.update > 0 && (
          <li>
            <Badge tone="accent">{summary.update.toLocaleString()} to update</Badge>
          </li>
        )}
        {summary.skip > 0 && (
          <li>
            <Badge tone="neutral">{summary.skip.toLocaleString()} already exist, left as they are</Badge>
          </li>
        )}
        {summary.withErrors > 0 && (
          <li>
            <Badge tone="danger">{plural(summary.withErrors, 'row')} with mistakes</Badge>
          </li>
        )}
        {summary.openingStockProducts > 0 && (
          <li>
            <Badge tone="neutral">{plural(summary.openingStockProducts, 'product')} with opening stock</Badge>
          </li>
        )}
      </ul>

      {clean && summary.create + summary.update === 0 && (
        <Callout tone="info">Every product in this file already exists, so there is nothing to import. Choose “Update it from the file” to change them.</Callout>
      )}

      {(summary.newCategories.length > 0 || summary.newUnits.length > 0) && (
        <Callout tone="info">
          These will be added to Settings:{' '}
          {[
            summary.newCategories.length > 0 && `categories ${summary.newCategories.join(', ')}`,
            summary.newUnits.length > 0 && `units ${summary.newUnits.join(', ')}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          .
        </Callout>
      )}

      {report.warnings.map((warning) => (
        <Callout key={warning} tone="warning">
          {warning}
        </Callout>
      ))}

      {report.issueCount > 0 && (
        <div>
          <p className="mb-1.5 text-body-sm font-medium text-danger">
            {plural(report.issueCount, 'mistake')} to fix
            {report.issues.length < report.issueCount && ` (the first ${report.issues.length} are listed)`}
          </p>
          <div className="max-h-64 overflow-auto rounded-md border border-danger-line">
            <table className="w-full min-w-[32rem] border-collapse text-left text-body-sm">
              <caption className="sr-only">Mistakes found in the file</caption>
              <thead className="sticky top-0 bg-danger-surface text-caption uppercase tracking-wide text-danger">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Row
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Column
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    What is wrong
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.issues.map((issue, index) => (
                  <tr key={`${issue.row}-${issue.column}-${index}`} className="border-t border-line align-top">
                    <td className="tabular whitespace-nowrap px-3 py-2">{issue.row === 0 ? 'File' : issue.row}</td>
                    <td className="whitespace-nowrap px-3 py-2">{issue.column ?? '—'}</td>
                    <td className="px-3 py-2">{issue.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-caption text-ink-muted">
            Fix these in your file, then choose it again. Row numbers are the ones shown in your spreadsheet.
          </p>
        </div>
      )}

      {report.preview.length > 0 && (
        <div>
          <p className="mb-1.5 text-body-sm font-medium">
            {report.summary.rows > report.preview.length ? `The first ${report.preview.length} rows` : 'The rows'}
          </p>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full min-w-[40rem] border-collapse text-left text-body-sm">
              <caption className="sr-only">Preview of the file</caption>
              <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
                <tr>
                  {['Row', 'Result', 'SKU', 'Name', 'Category', 'Unit', 'Cost', 'Price', 'Stock'].map((heading) => (
                    <th key={heading} scope="col" className="px-3 py-2 font-medium">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.preview.map((row) => (
                  <tr key={row.row} className="border-t border-line">
                    <td className="tabular px-3 py-1.5">{row.row}</td>
                    <td className="px-3 py-1.5">
                      <Badge tone={ACTION_LABEL[row.action].tone}>{ACTION_LABEL[row.action].label}</Badge>
                    </td>
                    <td className="px-3 py-1.5">{row.sku}</td>
                    <td className="px-3 py-1.5">{row.name}</td>
                    <td className="px-3 py-1.5">{row.category}</td>
                    <td className="px-3 py-1.5">{row.unit}</td>
                    <td className="tabular px-3 py-1.5">{row.purchasePrice}</td>
                    <td className="tabular px-3 py-1.5">{row.sellingPrice}</td>
                    <td className="tabular px-3 py-1.5">{row.openingStock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function DoneView({ report }: { report: ImportReport }) {
  const { summary } = report;
  return (
    <div role="status" className="grid grid-cols-1 gap-3 py-4 text-center">
      <CheckCircle2 aria-hidden className="mx-auto h-10 w-10 text-success" />
      <h3 className="text-heading-sm font-semibold">Import complete</h3>
      <p className="text-body text-ink-muted">
        {plural(summary.create, 'new product')} added
        {summary.update > 0 && `, ${plural(summary.update, 'existing product')} updated`}
        {summary.skip > 0 && `, ${plural(summary.skip, 'product')} left as they were`}.
      </p>
      {summary.openingStockProducts > 0 && (
        <p className="text-body-sm text-ink-muted">Opening stock was recorded for {plural(summary.openingStockProducts, 'product')}.</p>
      )}
      {(summary.newCategories.length > 0 || summary.newUnits.length > 0) && (
        <p className="text-body-sm text-ink-muted">
          Added to Settings: {[...summary.newCategories, ...summary.newUnits].join(', ')}.
        </p>
      )}
    </div>
  );
}
