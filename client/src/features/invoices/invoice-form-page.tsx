import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { blankToNull, moneyInput, optionalTextInput, quantityInput, requiredSelect } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney, formatQuantity } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from './customer-options';
import { createInvoice, customerCreditQueryKey, fetchCustomerCredit } from './invoices.api';
import { computeTotals } from './invoice-totals';

/**
 * New sale.
 *
 * Totals are shown live as the operator types, but they are display only — the
 * server recalculates every figure from the items and its own product data
 * before anything is written, and its numbers are the ones that are stored.
 */
const invoiceFormSchema = z.object({
  customerId: requiredSelect('customer'),
  items: z
    .array(
      z.object({
        productId: requiredSelect('product'),
        quantity: quantityInput('Quantity').refine((value) => value.trim() !== '', 'Quantity is required.'),
        unitPrice: moneyInput('Price', { required: true }),
      }),
    )
    .min(1, 'Add at least one item to the invoice.'),
  discount: moneyInput('Discount'),
  paidAmount: moneyInput('Paid amount'),
  paymentMethod: z.string().trim().max(30, 'Payment method must be 30 characters or fewer.'),
  notes: optionalTextInput('Notes', 1000),
});

type InvoiceFormValues = z.infer<typeof invoiceFormSchema>;

const FIELDS = ['customerId', 'items', 'discount', 'paidAmount', 'paymentMethod', 'notes'] as const;

const emptyItem = { productId: '', quantity: '1', unitPrice: '' };

export function InvoiceFormPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  /**
   * Idempotency key for this draft. Generated once per visit to the form, so a
   * double submit or a retry after a dropped connection returns the invoice
   * already posted instead of selling the stock twice.
   */
  const [clientRequestId] = useState(() => crypto.randomUUID());

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
    staleTime: 5 * 60_000,
  });

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveProductOptions(signal),
    staleTime: 60_000,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const form = useForm<InvoiceFormValues>({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues: {
      customerId: '',
      items: [{ ...emptyItem }],
      discount: '',
      paidAmount: '',
      paymentMethod: '',
      notes: '',
    },
  });

  const { control, setValue } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });

  // Watched rather than read on submit, so the totals panel tracks every keystroke.
  const watchedItems = useWatch({ control, name: 'items' });
  const watchedDiscount = useWatch({ control, name: 'discount' });
  const watchedPaid = useWatch({ control, name: 'paidAmount' });
  const customerId = useWatch({ control, name: 'customerId' });

  const totals = useMemo(
    () => computeTotals(watchedItems ?? [], watchedDiscount ?? '', watchedPaid ?? ''),
    [watchedItems, watchedDiscount, watchedPaid],
  );

  // What the customer already owes, so the operator can see the effect of a
  // credit sale before committing to it.
  const credit = useQuery({
    queryKey: customerCreditQueryKey(customerId),
    queryFn: ({ signal }) => fetchCustomerCredit(customerId, signal),
    enabled: customerId !== '',
  });

  const productById = useMemo(
    () => new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data],
  );

  useEffect(() => {
    if (business.data?.defaultPaymentMethod && form.getValues('paymentMethod') === '') {
      setValue('paymentMethod', business.data.defaultPaymentMethod);
    }
  }, [business.data?.defaultPaymentMethod, form, setValue]);

  const applyServerErrors = useServerErrors<InvoiceFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: InvoiceFormValues) =>
      createInvoice({
        customerId: values.customerId,
        items: values.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity.trim(),
          unitPrice: item.unitPrice.trim(),
        })),
        discount: values.discount.trim() === '' ? '0' : values.discount.trim(),
        paidAmount: values.paidAmount.trim() === '' ? '0' : values.paidAmount.trim(),
        ...(values.paymentMethod.trim() === '' ? {} : { paymentMethod: values.paymentMethod.trim() }),
        notes: blankToNull(values.notes),
        clientRequestId,
      }),
    onSuccess: async (result) => {
      // A sale moves stock and the customer ledger, so everything downstream of
      // it is refetched rather than left showing pre-sale figures.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
      navigate(`/sales-invoices/${result.invoice.id}`, { replace: true });
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  /** Pre-fills the price from the catalogue; the operator may still override it. */
  const handleProductChange = (index: number, productId: string) => {
    const product = productById.get(productId);
    if (product && form.getValues(`items.${index}.unitPrice`).trim() === '') {
      setValue(`items.${index}.unitPrice`, product.sellingPrice ?? '');
    }
  };

  if (customers.isPending || products.isPending) {
    return <LoadingState label="Preparing the invoice form…" />;
  }

  if (customers.isError || products.isError) {
    return (
      <ErrorState
        message={(customers.error ?? products.error)?.message ?? 'The invoice form could not be loaded.'}
        onRetry={() => {
          void customers.refetch();
          void products.refetch();
        }}
      />
    );
  }

  const blockers: string[] = [];
  if (customers.data.length === 0) blockers.push('no active customers');
  if (products.data.length === 0) blockers.push('no active products');

  return (
    <>
      <PageHeading
        title="New sale"
        description="Totals shown here are recalculated by the server before the invoice is saved."
      />

      {blockers.length > 0 && (
        <div className="mb-6">
          <FormAlert>
            An invoice needs a customer and a product. There are currently {blockers.join(' and ')}.
          </FormAlert>
        </div>
      )}

      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start"
      >
        <div className="grid gap-6">
          <Card>
            <CardHeader title="Customer" />
            <CardBody className="grid gap-5 sm:grid-cols-2">
              <Field label="Customer" required error={form.formState.errors.customerId?.message}>
                {(controlProps) => (
                  <Select {...controlProps} {...form.register('customerId')}>
                    <option value="">Select a customer</option>
                    {customers.data.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                        {customer.phone ? ` — ${customer.phone}` : ''}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <div className="grid content-end gap-1 text-sm">
                {credit.data && (
                  <>
                    <span className="text-muted-foreground">Currently outstanding</span>
                    <span className="tabular font-semibold">{formatMoney(credit.data.currentBalance, currency)}</span>
                    {credit.data.creditLimit && (
                      <span className="text-xs text-muted-foreground">
                        Credit limit {formatMoney(credit.data.creditLimit, currency)}
                      </span>
                    )}
                  </>
                )}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Items"
              description="Prices are pre-filled from the catalogue and can be adjusted per line."
              actions={
                <Button size="sm" variant="secondary" onClick={() => append({ ...emptyItem })}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add line
                </Button>
              }
            />
            <CardBody className="grid gap-4">
              {fields.map((field, index) => {
                const product = productById.get(watchedItems?.[index]?.productId ?? '');
                const line = totals.lines[index];

                return (
                  <div
                    key={field.id}
                    className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-[minmax(0,2fr)_7rem_9rem_auto]"
                  >
                    <Field
                      label={`Line ${index + 1} product`}
                      required
                      error={form.formState.errors.items?.[index]?.productId?.message}
                    >
                      {(controlProps) => (
                        <Select
                          {...controlProps}
                          {...form.register(`items.${index}.productId`, {
                            onChange: (event) => handleProductChange(index, event.target.value),
                          })}
                        >
                          <option value="">Select a product</option>
                          {products.data.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.name} ({option.sku})
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>

                    <Field
                      label="Quantity"
                      required
                      description={product ? `${formatQuantity(product.currentStock)} ${product.unit}` : undefined}
                      error={form.formState.errors.items?.[index]?.quantity?.message}
                    >
                      {(controlProps) => (
                        <Input {...controlProps} inputMode="decimal" {...form.register(`items.${index}.quantity`)} />
                      )}
                    </Field>

                    <Field label="Price" required error={form.formState.errors.items?.[index]?.unitPrice?.message}>
                      {(controlProps) => (
                        <Input
                          {...controlProps}
                          inputMode="decimal"
                          placeholder="0.00"
                          {...form.register(`items.${index}.unitPrice`)}
                        />
                      )}
                    </Field>

                    <div className="flex items-end justify-between gap-3 sm:flex-col sm:items-end">
                      <span className="tabular text-sm font-semibold" aria-label={`Line ${index + 1} total`}>
                        {formatMoney(line ?? '0', currency)}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={fields.length === 1}
                        onClick={() => remove(index)}
                        aria-label={`Remove line ${index + 1}`}
                      >
                        <Trash2 aria-hidden className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}

              {form.formState.errors.items?.message && <FormAlert>{form.formState.errors.items.message}</FormAlert>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Notes" />
            <CardBody>
              <Field label="Notes" error={form.formState.errors.notes?.message}>
                {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
              </Field>
            </CardBody>
          </Card>
        </div>

        <Card className="lg:sticky lg:top-20">
          <CardHeader title="Totals" description="Recalculated by the server on save." />
          <CardBody className="grid gap-4">
            <dl className="grid gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tabular font-medium">{formatMoney(totals.subtotal, currency)}</dd>
              </div>
            </dl>

            <Field label="Discount" error={form.formState.errors.discount?.message}>
              {(controlProps) => (
                <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('discount')} />
              )}
            </Field>

            <div className="flex justify-between gap-4 border-t border-border pt-3 text-base">
              <span className="font-semibold">Total</span>
              <span className="tabular font-semibold">{formatMoney(totals.total, currency)}</span>
            </div>

            <Field
              label="Paid now"
              description="Leave blank for a full credit sale."
              error={form.formState.errors.paidAmount?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('paidAmount')} />
              )}
            </Field>

            <Field label="Payment method" error={form.formState.errors.paymentMethod?.message}>
              {(controlProps) => <Input {...controlProps} {...form.register('paymentMethod')} />}
            </Field>

            <div className="flex justify-between gap-4 border-t border-border pt-3">
              <span className="font-semibold">On credit</span>
              <span className="tabular font-semibold">{formatMoney(totals.creditAmount, currency)}</span>
            </div>

            {/* Advisory only: the plan does not define a blocking credit policy,
                so the sale is allowed and the operator is told. */}
            {credit.data?.creditLimit &&
              Number(credit.data.currentBalance) + Number(totals.creditAmount) > Number(credit.data.creditLimit) && (
                <Callout tone="warning">
                  This sale takes the customer past their credit limit of{' '}
                  {formatMoney(credit.data.creditLimit, currency)}.
                </Callout>
              )}

            {formError && <FormAlert>{formError}</FormAlert>}

            <Button type="submit" className="w-full" loading={mutation.isPending} disabled={blockers.length > 0}>
              {mutation.isPending ? 'Saving the sale…' : 'Create invoice'}
            </Button>
            <Button type="button" variant="secondary" className="w-full" onClick={() => navigate('/sales-invoices')}>
              Cancel
            </Button>
          </CardBody>
        </Card>
      </form>
    </>
  );
}
