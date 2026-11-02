import { useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Combobox } from '@/components/ui/combobox';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { toast } from '@/lib/toast';
import { ApiError } from '@/lib/api';
import { blankToNull, moneyInput, optionalTextInput, quantityInput } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney, formatQuantity } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeSupplierOptionsQueryKey, fetchActiveSupplierOptions } from '@/features/suppliers/supplier-options';
import { activeProductOptionsQueryKey, fetchActiveProductOptions, sellingUnitsOf } from './product-options';
import type { ProductOption, SellingUnit } from './product-options';
import { BULK_ENTRY_MAX_LINES, createBulkEntry } from './stock.api';
import type { BulkEntryResult } from './stock.api';

/**
 * Bulk stock entry: receive many products at once.
 *
 * A delivery, a supplier's invoice, a pile of new stock — one row for each product,
 * recorded together. Adding is by search or by scanning a barcode, and each choice
 * is a product *in a unit*: a carton's barcode adds the carton row, a piece's adds
 * the piece row. Scanning the same thing again adds one to its quantity, as on the
 * sale screen.
 *
 * Each row's cost starts as the product's own purchase price (times the pack size,
 * for a carton) so a routine restock needs only quantities. A cost typed by hand is
 * never overwritten, and a cleared one means the stock simply turned up — no
 * purchase is recorded for that row.
 *
 * Nothing here works out stock or cost: the totals shown are for the person's
 * reassurance, and the server's own arithmetic is what is recorded and reported
 * back. The delivery is all or nothing, and carries a batch id made when the form
 * opened, so pressing the button twice receives it once.
 */

const lineSchema = z.object({
  productId: z.string().min(1, 'Choose a product.'),
  /** Empty means the product's base unit. */
  unitId: z.string(),
  quantity: quantityInput('Quantity')
    .refine((value) => value.trim() !== '', 'Quantity is required.')
    .refine((value) => value.trim() === '' || Number(value) > 0, 'Quantity must be greater than zero.'),
  unitCost: moneyInput('Cost').refine((value) => value === '' || Number(value) > 0, 'Cost must be greater than zero. Leave it blank for no cost.'),
  /** Whether the person has typed this cost, so a unit change must not replace it. Never sent. */
  costTyped: z.boolean(),
});

const formSchema = z
  .object({
    supplierId: z.string(),
    notes: optionalTextInput('Notes', 500),
    lines: z
      .array(lineSchema)
      .min(1, 'Add at least one product.')
      .max(BULK_ENTRY_MAX_LINES, `A delivery may hold at most ${BULK_ENTRY_MAX_LINES} lines.`),
  })
  // A supplier is owed the cost of what they supplied, so each line needs one.
  .superRefine((value, context) => {
    if (value.supplierId === '') return;
    value.lines.forEach((line, index) => {
      if (line.unitCost.trim() === '') {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lines', index, 'unitCost'],
          message: 'Enter what it cost, so it can be added to what you owe this supplier.',
        });
      }
    });
  });

type FormValues = z.infer<typeof formSchema>;
type LineValues = FormValues['lines'][number];

const FIELDS = ['supplierId', 'notes', 'lines'] as const;

/** What one unit of this line costs by default: the product's cost, times the pack size. */
function suggestedCost(product: ProductOption | undefined, unit: SellingUnit | undefined): string {
  const base = Number(product?.purchasePrice);
  const conversion = Number(unit?.conversion ?? 1);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(conversion) || conversion <= 0) return '';
  return (Math.round(base * conversion * 100) / 100).toFixed(2);
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function BulkStockEntryPage() {
  const queryClient = useQueryClient();
  const [batchId, setBatchId] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkEntryResult | null>(null);

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveProductOptions(signal),
    staleTime: 60_000,
  });
  const suppliers = useQuery({
    queryKey: activeSupplierOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveSupplierOptions(signal),
    staleTime: 5 * 60_000,
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { supplierId: '', notes: '', lines: [] },
  });
  const { control, setValue, getValues } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const supplierId = useWatch({ control, name: 'supplierId' });

  const productById = useMemo(() => new Map((products.data ?? []).map((product) => [product.id, product])), [products.data]);

  /**
   * One choice for each way a product can be received: "Rice 5kg · bag" and
   * "Rice 5kg · ctn" are separate rows in the list, each findable by its own code,
   * so scanning a carton's barcode picks the carton and nothing else needs asking.
   */
  const addOptions = useMemo<ComboboxOption[]>(
    () =>
      (products.data ?? []).flatMap((product) =>
        sellingUnitsOf(product).map((unit) => ({
          value: `${product.id}|${unit.unitId}`,
          label: product.name,
          description: [unit.isBase ? unit.unitName : `${unit.unitName} (${formatQuantity(unit.conversion)} ${product.unit})`, product.sku].join(' · '),
          meta: `${formatQuantity(product.currentStock)} ${product.unit} on hand`,
          keywords: [product.sku, unit.barcode ?? ''].join(' '),
        })),
      ),
    [products.data],
  );

  /** A line for the same product and unit is added to; another unit is another line. */
  const addProduct = (optionValue: string) => {
    const [productId, unitId] = optionValue.split('|');
    const product = productById.get(productId ?? '');
    if (!product) return;
    const unit = sellingUnitsOf(product).find((candidate) => candidate.unitId === unitId) ?? sellingUnitsOf(product)[0];
    if (!unit) return;
    const stored = unit.isBase ? '' : unit.unitId;

    const current = getValues('lines');
    const existing = current.findIndex((line) => line.productId === product.id && line.unitId === stored);
    if (existing !== -1) {
      const previous = Number(current[existing]?.quantity ?? '0');
      setValue(`lines.${existing}.quantity`, String((Number.isFinite(previous) ? previous : 0) + 1), { shouldDirty: true, shouldValidate: true });
      return;
    }
    if (current.length >= BULK_ENTRY_MAX_LINES) {
      setFormError(`A delivery may hold at most ${BULK_ENTRY_MAX_LINES} lines. Record the rest as a second delivery.`);
      return;
    }
    setFormError(null);
    append(
      { productId: product.id, unitId: stored, quantity: '1', unitCost: suggestedCost(product, unit), costTyped: false },
      { shouldFocus: false },
    );
  };

  const changeUnit = (index: number, stored: string) => {
    setValue(`lines.${index}.unitId`, stored, { shouldDirty: true });
    const line = getValues(`lines.${index}`);
    if (line.costTyped) return;
    const product = productById.get(line.productId);
    const unit = product ? sellingUnitsOf(product).find((candidate) => (candidate.isBase ? '' : candidate.unitId) === stored) : undefined;
    setValue(`lines.${index}.unitCost`, suggestedCost(product, unit), { shouldDirty: true, shouldValidate: true });
  };

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      createBulkEntry({
        batchId,
        ...(values.supplierId === '' ? {} : { supplierId: values.supplierId }),
        notes: blankToNull(values.notes),
        lines: values.lines.map((line) => ({
          productId: line.productId,
          ...(line.unitId === '' ? {} : { unitId: line.unitId }),
          quantity: line.quantity.trim(),
          ...(line.unitCost.trim() === '' ? {} : { unitCost: line.unitCost.trim() }),
        })),
      }),
    onSuccess: async (outcome) => {
      setResult(outcome);
      setFormError(null);
      toast({
        tone: 'success',
        title: outcome.replayed ? 'Already recorded' : `Stock recorded for ${plural(outcome.lines.length, 'line')}`,
        description: outcome.replayed ? 'This delivery was recorded before, so nothing was added again.' : undefined,
      });
      // Quantities, costs and what a supplier is owed all moved.
      await Promise.all(
        ['stock', 'products', 'suppliers', 'credits', 'reports', 'dashboard'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
      );
    },
    // The server names every line that is wrong; the banner says how many, the
    // inputs say which.
    onError: (error) => setFormError(applyServerErrors(error) ?? (error instanceof ApiError ? error.message : null)),
  });

  const startAgain = () => {
    form.reset({ supplierId: '', notes: '', lines: [] });
    setResult(null);
    setFormError(null);
    setBatchId(crypto.randomUUID());
  };

  /** What each product will hold after the whole delivery, for the on-hand hint. */
  const received = useMemo(() => {
    const totals = new Map<string, number>();
    for (const line of lines ?? []) {
      const product = productById.get(line.productId);
      const quantity = Number(line.quantity);
      if (!product || !Number.isFinite(quantity) || quantity <= 0) continue;
      const unit = sellingUnitsOf(product).find((candidate) => (candidate.isBase ? '' : candidate.unitId) === line.unitId);
      totals.set(product.id, (totals.get(product.id) ?? 0) + quantity * Number(unit?.conversion ?? 1));
    }
    return totals;
  }, [lines, productById]);

  const grandTotal = (lines ?? []).reduce((sum, line) => {
    const quantity = Number(line.quantity);
    const cost = Number(line.unitCost);
    return Number.isFinite(quantity) && Number.isFinite(cost) && quantity > 0 && cost > 0 ? sum + quantity * cost : sum;
  }, 0);
  const costedLines = (lines ?? []).filter((line) => Number(line.unitCost) > 0).length;
  const supplier = (suppliers.data ?? []).find((candidate) => candidate.id === supplierId);

  if (products.isPending) return <LoadingState label="Loading products…" />;
  if (products.isError) return <ErrorState message={products.error.message} onRetry={() => void products.refetch()} />;

  if (result) {
    return (
      <>
        <PageHeading title="Bulk stock entry" description="The delivery has been recorded." />
        <ResultView result={result} currency={currency} onAgain={startAgain} />
      </>
    );
  }

  const noProducts = products.data.length === 0;

  return (
    <>
      <PageHeading
        title="Bulk stock entry"
        description="Receive many products at once — a delivery, a supplier’s invoice. Every line is recorded together, or none are."
        actions={
          <ButtonLink to="/stock" variant="secondary" size="sm">
            Back to stock
          </ButtonLink>
        }
      />

      {noProducts && (
        <div className="mb-6">
          <FormAlert>There are no active products. Add products first, then receive stock for them.</FormAlert>
        </div>
      )}

      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:items-start"
      >
        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardBody className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field
                label="Supplier"
                description="Optional. Naming one adds the cost of every line to what you owe them."
                error={form.formState.errors.supplierId?.message}
              >
                {(controlProps) => (
                  <Select {...controlProps} disabled={suppliers.isPending} {...form.register('supplierId')}>
                    <option value="">{suppliers.isPending ? 'Loading…' : 'No supplier'}</option>
                    {(suppliers.data ?? []).map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.companyName}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Notes" description="Written on every movement — an invoice number, for instance." error={form.formState.errors.notes?.message}>
                {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('notes')} />}
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Products received" description={`${plural(fields.length, 'line')}. Search by name or SKU, or scan a barcode.`} />
            <CardBody className="grid grid-cols-1 gap-4">
              <Field label="Add a product" labelHidden>
                {(controlProps) => (
                  <Combobox
                    {...controlProps}
                    value=""
                    onChange={addProduct}
                    options={addOptions}
                    disabled={noProducts}
                    placeholder="Add a product — search, or scan a barcode…"
                    emptyMessage="No product matches “{term}”."
                  />
                )}
              </Field>

              {typeof form.formState.errors.lines?.message === 'string' && (
                <p role="alert" className="text-body-sm text-destructive">
                  {form.formState.errors.lines.message}
                </p>
              )}

              {fields.length === 0 ? (
                <p className="rounded-md border border-dashed border-line px-4 py-8 text-center text-body-sm text-ink-muted">
                  Nothing added yet. Search above, or scan the first barcode.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-line">
                  <table className="w-full min-w-[44rem] border-collapse text-left text-body-sm">
                    <caption className="sr-only">Products being received</caption>
                    <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Product
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Unit
                        </th>
                        <th scope="col" className="w-28 px-3 py-2 font-medium">
                          Quantity
                        </th>
                        <th scope="col" className="w-36 px-3 py-2 font-medium">
                          Cost per unit
                        </th>
                        <th scope="col" className="w-32 px-3 py-2 text-right font-medium">
                          Total
                        </th>
                        <th scope="col" className="w-12 px-3 py-2">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((field, index) => {
                        const line: LineValues | undefined = lines?.[index];
                        const product = productById.get(line?.productId ?? field.productId);
                        const units = product ? sellingUnitsOf(product) : [];
                        const errors = form.formState.errors.lines?.[index];
                        const quantity = Number(line?.quantity);
                        const cost = Number(line?.unitCost);
                        const total = Number.isFinite(quantity) && Number.isFinite(cost) && quantity > 0 && cost > 0 ? quantity * cost : null;
                        const after = product ? Number(product.currentStock) + (received.get(product.id) ?? 0) : null;

                        return (
                          <tr key={field.id} className="border-t border-line align-top">
                            <td className="px-3 py-2">
                              <span className="block font-medium">{product?.name ?? 'Unknown product'}</span>
                              <span className="block text-caption text-ink-muted">
                                {product?.sku}
                                {product && (
                                  <>
                                    {' · '}
                                    <span aria-label={`On hand ${formatQuantity(product.currentStock)} ${product.unit}`}>
                                      {formatQuantity(product.currentStock)} {product.unit} on hand
                                      {after !== null && (received.get(product.id) ?? 0) > 0 && ` → ${formatQuantity(String(Math.round(after * 1000) / 1000))}`}
                                    </span>
                                  </>
                                )}
                              </span>
                              {errors?.productId?.message && <span className="mt-1 block text-caption text-destructive">{errors.productId.message}</span>}
                            </td>
                            <td className="px-3 py-2">
                              {units.length > 1 ? (
                                <Select
                                  aria-label={`Line ${index + 1} unit`}
                                  className="h-9 px-2 text-body-sm"
                                  value={line?.unitId ?? ''}
                                  onChange={(event) => changeUnit(index, event.target.value)}
                                >
                                  {units.map((unit) => (
                                    <option key={unit.unitId} value={unit.isBase ? '' : unit.unitId}>
                                      {unit.isBase ? unit.unitName : `${unit.unitName} (${formatQuantity(unit.conversion)} ${product?.unit ?? ''})`}
                                    </option>
                                  ))}
                                </Select>
                              ) : (
                                <span className="inline-block py-2">{units[0]?.unitName ?? product?.unit}</span>
                              )}
                              {errors?.unitId?.message && <span className="mt-1 block text-caption text-destructive">{errors.unitId.message}</span>}
                            </td>
                            <td className="px-3 py-2">
                              <Input
                                aria-label={`Line ${index + 1} quantity`}
                                aria-invalid={errors?.quantity ? true : undefined}
                                inputMode="decimal"
                                className="h-9 px-2 text-right text-body-sm"
                                {...form.register(`lines.${index}.quantity`)}
                              />
                              {errors?.quantity?.message && <span className="mt-1 block text-caption text-destructive">{errors.quantity.message}</span>}
                            </td>
                            <td className="px-3 py-2">
                              <Input
                                aria-label={`Line ${index + 1} cost per unit`}
                                aria-invalid={errors?.unitCost ? true : undefined}
                                inputMode="decimal"
                                placeholder="0.00"
                                className="h-9 px-2 text-right text-body-sm"
                                {...form.register(`lines.${index}.unitCost`, {
                                  onChange: () => setValue(`lines.${index}.costTyped`, true),
                                })}
                              />
                              {errors?.unitCost?.message && <span className="mt-1 block text-caption text-destructive">{errors.unitCost.message}</span>}
                            </td>
                            <td className="tabular px-3 py-2 text-right">
                              <span className="inline-block py-2">{total === null ? '—' : formatMoney(String(Math.round(total * 100) / 100), currency)}</span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-9 w-9 px-0"
                                aria-label={`Remove line ${index + 1}, ${product?.name ?? 'product'}`}
                                onClick={() => remove(index)}
                              >
                                <Trash2 aria-hidden className="h-4 w-4" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>

        <Card className="lg:sticky lg:top-24">
          <CardHeader title="Delivery summary" description="Recalculated by the server before it is recorded." />
          <CardBody className="grid grid-cols-1 gap-3 text-body-sm">
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">Products</span>
              <span className="tabular font-medium">{fields.length}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">Lines with a cost</span>
              <span className="tabular font-medium">{costedLines}</span>
            </div>
            <div className="flex justify-between gap-4 border-t border-line pt-3">
              <span className="font-semibold">Total cost</span>
              <span className="tabular font-semibold">{formatMoney(String(Math.round(grandTotal * 100) / 100), currency)}</span>
            </div>

            {supplier && grandTotal > 0 && (
              <Callout tone="info">
                {formatMoney(String(Math.round(grandTotal * 100) / 100), currency)} will be added to what you owe {supplier.companyName}.
              </Callout>
            )}
            {!supplier && costedLines > 0 && (
              <p className="text-caption text-ink-muted">No supplier is named, so the cost updates each product’s cost price but nobody is owed it.</p>
            )}

            {formError && <FormAlert>{formError}</FormAlert>}

            <Button type="submit" className="w-full" loading={mutation.isPending} disabled={noProducts || fields.length === 0 || mutation.isPending}>
              {mutation.isPending ? 'Recording…' : fields.length === 0 ? 'Record stock' : `Record stock for ${plural(fields.length, 'product')}`}
            </Button>
            <ButtonLink to="/stock" variant="secondary" className="w-full">
              Cancel
            </ButtonLink>
          </CardBody>
        </Card>
      </form>
    </>
  );
}

function ResultView({ result, currency, onAgain }: { result: BulkEntryResult; currency: string; onAgain: () => void }) {
  const costed = Number(result.totalCost) > 0;
  return (
    <div className="grid grid-cols-1 gap-6">
      <Card>
        <CardBody className="grid grid-cols-1 gap-3 text-center">
          <CheckCircle2 aria-hidden className="mx-auto h-10 w-10 text-success" />
          <h2 className="text-heading-sm font-semibold">
            {result.replayed ? 'This delivery was already recorded' : `Stock recorded for ${plural(result.lines.length, 'line')}`}
          </h2>
          <p className="text-body text-ink-muted">
            {result.replayed
              ? 'Nothing was added again. These are the figures from when it was recorded.'
              : costed
                ? `Total cost ${formatMoney(result.totalCost, currency)}${result.supplierName ? `, added to what you owe ${result.supplierName}` : ''}.`
                : 'No cost was recorded.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onAgain}>
              Enter another delivery
            </Button>
            <ButtonLink to="/stock" size="sm">
              Back to stock
            </ButtonLink>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="What was recorded" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] border-collapse text-left text-body-sm">
            <caption className="sr-only">Stock recorded, by product</caption>
            <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Product
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Received
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Now on hand
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Cost
                </th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={`${line.index}-${line.productId}`} className="border-t border-line">
                  <th scope="row" className="px-4 py-2 font-medium">
                    {line.productName}
                  </th>
                  <td className="tabular px-4 py-2 text-right">
                    {formatQuantity(line.quantity)} {line.unitName}
                    {line.unitName !== line.baseUnitName && (
                      <span className="block text-caption text-ink-muted">
                        = {formatQuantity(line.baseQuantity)} {line.baseUnitName}
                      </span>
                    )}
                  </td>
                  <td className="tabular px-4 py-2 text-right">
                    {formatQuantity(line.resultingStock)} {line.baseUnitName}
                  </td>
                  <td className="tabular px-4 py-2 text-right">{line.totalCost ? formatMoney(line.totalCost, currency) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {result.costChanges.length > 0 && (
        <Card>
          <CardHeader title="Cost prices" description="Each product’s cost is now the average of what it held and what this delivery cost." />
          <ul className="divide-y divide-line">
            {result.costChanges.map((change) => (
              <li key={change.productId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-body-sm">
                <span className="font-medium">{change.productName}</span>
                <span className="tabular text-ink-muted">
                  {formatMoney(change.previous, currency)} → <Badge tone={Number(change.current) === Number(change.previous) ? 'neutral' : 'accent'}>{formatMoney(change.current, currency)}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
