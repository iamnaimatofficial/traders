import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Keyboard, Minus, Plus, ScanLine, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import { Combobox } from '@/components/ui/combobox';
import type { ComboboxOption } from '@/components/ui/combobox';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { blankToNull, moneyInput, optionalTextInput, quantityInput, requiredSelect } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney, formatQuantity } from '@/lib/format';
import { cn } from '@/lib/cn';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { SUGGESTED_PAYMENT_METHODS } from '@/features/payments/payments.api';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { fetchUsers, usersQueryKey } from '@/features/users/users.api';
import { UserFormDialog } from '@/features/users/user-form-dialog';
import { fetchRoles, roleBooksOrders, rolesQueryKey } from '@/features/roles/roles.api';
import { CustomerFormDialog } from '@/features/customers/customer-form-dialog';
import {
  activeProductOptionsQueryKey,
  availableIn,
  fetchActiveProductOptions,
  matchProduct,
  sellingUnitOf,
  sellingUnitsOf,
} from '@/features/stock/product-options';
import type { ProductOption, SellingUnit } from '@/features/stock/product-options';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from './customer-options';
import { createInvoice, customerCreditQueryKey, fetchCustomerCredit } from './invoices.api';
import { computeTotals } from './invoice-totals';
import { InvoiceProductPicker } from './invoice-product-picker';

/**
 * New sale.
 *
 * Totals are shown live as the operator types, but they are display only — the
 * server recalculates every figure from the items and its own product data
 * before anything is written, and its numbers are the ones that are stored.
 *
 * Each line is a product *in a unit*: a carton and a piece of the same product
 * are two lines. Changing the unit reloads that unit's configured price; the
 * price stays editable because a counter negotiates. The stock hint under the
 * quantity is expressed in the chosen unit, from the base-unit figure and the
 * conversion, and is advisory — the server checks stock again on save.
 *
 * Three ways in: the per-line dropdowns, the scan box (a barcode scanner is a
 * keyboard that types a code and presses Enter), and the Ctrl+P picker for
 * keyboard-first entry without a scanner.
 */
const lineSchema = z.object({
  productId: requiredSelect('product'),
  unitId: z.string(),
  quantity: quantityInput('Quantity').refine((value) => value.trim() !== '', 'Quantity is required.'),
  unitPrice: moneyInput('Price', { required: true }),
  discountType: z.enum(['AMOUNT', 'PERCENT']),
  discountValue: moneyInput('Discount'),
});

const invoiceFormSchema = z.object({
  customerId: requiredSelect('customer'),
  items: z.array(lineSchema).min(1, 'Add at least one item to the invoice.'),
  discount: moneyInput('Discount'),
  paidAmount: moneyInput('Paid amount'),
  paymentMethod: z.string().trim().max(30, 'Payment method must be 30 characters or fewer.'),
  /** Blank means "let the server decide" — see the picker below. */
  orderBookerId: z.string(),
  notes: optionalTextInput('Notes', 1000),
});

type InvoiceFormValues = z.infer<typeof invoiceFormSchema>;
type LineValues = InvoiceFormValues['items'][number];

const FIELDS = ['customerId', 'items', 'discount', 'paidAmount', 'paymentMethod', 'orderBookerId', 'notes'] as const;

const emptyItem: LineValues = {
  productId: '',
  unitId: '',
  quantity: '1',
  unitPrice: '',
  discountType: 'AMOUNT',
  discountValue: '',
};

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

  // The picker only appears for someone who can look users up in the first
  // place. A booker posting their own sale needs no picker — the server credits
  // them — and a counter user has nobody to choose from.
  const { can } = useSession();
  const canNameBooker = can(PERMISSIONS.USERS_MANAGE);

  const bookers = useQuery({
    queryKey: usersQueryKey({ status: 'active', pageSize: 100 }),
    queryFn: ({ signal }) =>
      fetchUsers({ search: '', status: 'active', roleId: 'all', page: 1, pageSize: 100 }, signal),
    enabled: canNameBooker,
    staleTime: 60_000,
    select: (page) => page.data.filter((user) => user.canBookOrders),
  });

  // Which role a quick-added booker should get. Read rather than assumed: the
  // business may have renamed Order Booker or invented a field role of its own,
  // and `orders.book` is the only thing that actually decides.
  const bookingRoles = useQuery({
    queryKey: rolesQueryKey({ status: 'active', pageSize: 100 }),
    queryFn: ({ signal }) => fetchRoles({ search: '', status: 'active', page: 1, pageSize: 100 }, signal),
    enabled: canNameBooker,
    staleTime: 60_000,
    select: (page) => page.data.filter(roleBooksOrders),
  });

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
    staleTime: 5 * 60_000,
  });

  /**
   * Quick-add dialogs. `null` is closed; a string is open, carrying whatever
   * had been typed into the search so the form opens part-filled rather than
   * asking the user to type the name they just typed.
   */
  const [newCustomerName, setNewCustomerName] = useState<string | null>(null);
  const [newBookerName, setNewBookerName] = useState<string | null>(null);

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
      orderBookerId: '',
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
  const orderBookerId = useWatch({ control, name: 'orderBookerId' });

  /**
   * Both pickers search more than they show.
   *
   * A shopkeeper looks a customer up by whatever they happen to remember —
   * usually the phone number, sometimes the street. Those go into `keywords` so
   * they are matched, and into `description` so the row proves it matched for a
   * reason the reader can see.
   */
  const customerOptions = useMemo<ComboboxOption[]>(
    () =>
      (customers.data ?? []).map((customer) => ({
        value: customer.id,
        label: customer.name,
        description: [customer.phone, customer.address].filter(Boolean).join(' · ') || undefined,
        keywords: `${customer.phone ?? ''} ${customer.address ?? ''}`,
      })),
    [customers.data],
  );

  const bookerOptions = useMemo<ComboboxOption[]>(
    () =>
      (bookers.data ?? []).map((booker) => {
        const routes = booker.routes.map((route) => route.name).join(', ');
        return {
          value: booker.id,
          label: booker.name,
          description: routes || booker.email,
          keywords: `${booker.email} ${routes}`,
        };
      }),
    [bookers.data],
  );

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

  const paymentMethodListId = useId();

  /**
   * Cash tendered. Local, never submitted.
   *
   * `paidAmount` is what gets recorded against the invoice and the server
   * refuses more than the total, so the tender is held apart and only its
   * settled portion is written to the form.
   */
  const [cashReceived, setCashReceived] = useState('');
  const totalNumber = Number(totals.total);
  const receivedNumber = Number(cashReceived || '0');
  const changeDue = Number.isFinite(receivedNumber) ? receivedNumber - totalNumber : 0;

  /** The next round notes above the total — what a customer actually hands over. */
  const quickTenders = useMemo(() => {
    if (!Number.isFinite(totalNumber) || totalNumber <= 0) return [];
    const steps = [100, 500, 1000, 5000];
    const rounded = steps.map((step) => Math.ceil(totalNumber / step) * step).filter((value) => value > totalNumber);
    return [...new Set(rounded)].slice(0, 3);
  }, [totalNumber]);

  const tender = (amount: string) => {
    setCashReceived(amount);
    const received = Number(amount || '0');
    if (!Number.isFinite(received) || received <= 0) {
      setValue('paidAmount', '', { shouldDirty: true });
      return;
    }
    // Whichever is smaller: an overpayment is change, not a larger payment.
    const settled = Math.min(received, Number.isFinite(totalNumber) ? totalNumber : received);
    setValue('paidAmount', settled.toFixed(2), { shouldDirty: true, shouldValidate: true });
  };

  /**
   * Puts a product, in a unit, onto the invoice.
   *
   * A line for the same product *and* unit has its quantity incremented rather
   * than being added twice — scanning three of the same item is one line of
   * three, which is what the printed document should say. The same product in
   * a different unit is a different line: a carton is not a piece.
   */
  const addLine = (product: ProductOption, unit: SellingUnit, quantity = 1) => {
    const current = form.getValues('items');
    const existing = current.findIndex(
      (item) => item.productId === product.id && (item.unitId || product.baseUnitId) === unit.unitId,
    );

    if (existing !== -1) {
      const previous = Number(current[existing]?.quantity ?? '0');
      setValue(`items.${existing}.quantity`, String((Number.isFinite(previous) ? previous : 0) + quantity), {
        shouldDirty: true,
        shouldValidate: true,
      });
      return;
    }

    // Reuse the trailing blank line rather than leaving an empty row behind.
    const blank = current.findIndex((item) => item.productId === '');
    const line: LineValues = {
      productId: product.id,
      unitId: unit.unitId,
      quantity: String(quantity),
      unitPrice: unit.sellingPrice,
      discountType: 'AMOUNT',
      discountValue: '',
    };
    if (blank === -1) {
      // Focus stays where the operator is — the scan box or the picker — so
      // the next item can go straight in.
      append(line, { shouldFocus: false });
    } else {
      for (const key of Object.keys(line) as (keyof LineValues)[]) {
        setValue(`items.${blank}.${key}`, line[key], { shouldDirty: true, shouldValidate: key === 'productId' });
      }
    }
  };

  const scanRef = useRef<HTMLInputElement>(null);
  /** Scopes the focus move after Add line to this table. */
  const itemsRef = useRef<HTMLDivElement>(null);
  const [scanTerm, setScanTerm] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);

  /** The scan box: match on a unit barcode, then product barcode, SKU, unique name. */
  const addByScan = () => {
    const term = scanTerm.trim();
    if (!term) return;

    const match = matchProduct(products.data ?? [], term);
    if (!match) {
      setScanError(`Nothing matched “${term}”. Try the barcode, the SKU, or press Ctrl+P to search.`);
      return;
    }

    addLine(match.product, sellingUnitOf(match.product, match.unitId));
    setScanTerm('');
    setScanError(null);
    // Focus returns to the scanner so the next item can go straight in.
    scanRef.current?.focus();
  };

  // Ctrl+P (⌘P on a Mac) opens the picker while this screen is mounted. The
  // browser's print shortcut is suppressed only here, on a page that has
  // nothing to print, never anywhere else in the app.

  /**
   * Appends an empty line and puts the cursor in its product select.
   *
   * A counter adding a line always wants to type into it next, so the focus
   * move is part of the action rather than a second step. The append has to
   * commit before the new row exists in the DOM, hence the frame wait.
   */
  const appendBlankLine = useCallback(() => {
    append({ ...emptyItem });
    requestAnimationFrame(() => {
      const rows = itemsRef.current?.querySelectorAll<HTMLSelectElement>('select[aria-label$="product"]');
      rows?.[rows.length - 1]?.focus();
    });
  }, [append]);

  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setPickerOpen(true);
      }
      // Alt rather than Ctrl: Ctrl+A is select-all, and a till operator uses
      // that in the very fields this screen is made of.
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        appendBlankLine();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [appendBlankLine]);

  useEffect(() => {
    if (business.data?.defaultPaymentMethod && form.getValues('paymentMethod') === '') {
      setValue('paymentMethod', business.data.defaultPaymentMethod);
    }
  }, [business.data?.defaultPaymentMethod, form, setValue]);

  const applyServerErrors = useServerErrors<InvoiceFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    // The draft flag rides along with the values so one mutation covers both
    // buttons: the payload is identical and only the server’s treatment of it
    // differs. `mutation.variables` is then what tells the two buttons apart
    // while a save is in flight.
    mutationFn: ({ values, draft }: { values: InvoiceFormValues; draft: boolean }) =>
      createInvoice({
        draft,
        customerId: values.customerId,
        items: values.items.map((item) => {
          const product = productById.get(item.productId);
          const isBase = !item.unitId || item.unitId === product?.baseUnitId;
          const discountValue = item.discountValue.trim();
          return {
            productId: item.productId,
            ...(isBase ? {} : { unitId: item.unitId }),
            quantity: item.quantity.trim(),
            unitPrice: item.unitPrice.trim(),
            ...(discountValue === '' || discountValue === '0'
              ? {}
              : { discountType: item.discountType, discountValue }),
          };
        }),
        discount: values.discount.trim() === '' ? '0' : values.discount.trim(),
        paidAmount: values.paidAmount.trim() === '' ? '0' : values.paidAmount.trim(),
        ...(values.paymentMethod.trim() === '' ? {} : { paymentMethod: values.paymentMethod.trim() }),
        // Omitted rather than sent as null: the server credits the person
        // posting when they work a round, and an empty string would override
        // that with nothing.
        ...(values.orderBookerId === '' ? {} : { orderBookerId: values.orderBookerId }),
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

  /** A new product on a line starts in its base unit at the catalogue price. */
  const handleProductChange = (index: number, productId: string) => {
    const product = productById.get(productId);
    if (!product) return;
    const base = sellingUnitOf(product, undefined);
    setValue(`items.${index}.unitId`, base.unitId, { shouldDirty: true });
    setValue(`items.${index}.unitPrice`, base.sellingPrice, { shouldDirty: true, shouldValidate: true });
  };

  /** The price follows the unit: a carton has its own configured price. */
  const handleUnitChange = (index: number, unitId: string) => {
    const product = productById.get(form.getValues(`items.${index}.productId`));
    if (!product) return;
    setValue(`items.${index}.unitPrice`, sellingUnitOf(product, unitId).sellingPrice, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const stepQuantity = (index: number, delta: number) => {
    const current = Number(form.getValues(`items.${index}.quantity`) || '0');
    const next = Math.max((Number.isFinite(current) ? current : 0) + delta, 0);
    setValue(`items.${index}.quantity`, formatQuantity(String(next)), { shouldDirty: true, shouldValidate: true });
  };
  /**
   * Arrow keys step the quantity in the field itself.
   *
   * The +/- buttons are reachable by Tab, but a till operator with a hand on the
   * number pad should not have to leave it to change a quantity by one. Up and
   * down mirror what the buttons do; the default caret movement in a text input
   * has nothing to do here.
   */
  const quantityKeys = (index: number) => (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      stepQuantity(index, 1);
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      stepQuantity(index, -1);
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

  // A shade smaller than body text: eight columns of entry have to fit on one
  // line, and a price that wraps is a price that gets misread.
  const cellInput = 'h-9 px-2 text-body-sm';

  return (
    <>
      <PageHeading
        title="New sale"
        description="Totals shown here are recalculated by the server before the invoice is saved."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setPickerOpen(true)}>
            <Keyboard aria-hidden className="h-4 w-4" />
            Find product
            <kbd className="ml-1 rounded border border-line px-1 text-[10px] text-ink-muted">Ctrl+P</kbd>
          </Button>
        }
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
          mutation.mutate({ values, draft: false });
        })}
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start"
      >
        <div className="grid gap-6">
          <Card>
            {/* <CardHeader title="Customer" /> */}
            <CardBody className="grid gap-5 sm:grid-cols-2">
              <Field
                label="Customer"
                required
                description="Search by name, phone or address."
                error={form.formState.errors.customerId?.message}
              >
                {(controlProps) => (
                  <Combobox
                    {...controlProps}
                    value={customerId}
                    onChange={(next) => form.setValue('customerId', next, { shouldValidate: true })}
                    options={customerOptions}
                    loading={customers.isPending}
                    placeholder="Search customers…"
                    emptyMessage="No customer matches “{term}”."
                    quickAdd={{
                      label: 'Add a new customer',
                      onSelect: (term) => setNewCustomerName(term),
                    }}
                  />
                )}
              </Field>

              {canNameBooker && (
                <Field
                  label="Order Booker"
                  description="Who took this order in the field. Leave blank for a counter sale."
                  error={form.formState.errors.orderBookerId?.message}
                >
                  {(controlProps) => (
                    <Combobox
                      {...controlProps}
                      value={orderBookerId}
                      onChange={(next) => form.setValue('orderBookerId', next)}
                      options={bookerOptions}
                      loading={bookers.isPending}
                      allowClear
                      placeholder="Search order bookers…"
                      emptyMessage="No order booker matches “{term}”."
                      quickAdd={{
                        label: 'Add a new order booker',
                        onSelect: (term) => setNewBookerName(term),
                      }}
                    />
                  )}
                </Field>
              )}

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
              description="Prices follow the unit chosen and can be adjusted per line."
            />
            <CardBody className="grid gap-4">
              {/* <div className="flex flex-wrap items-end gap-2 rounded-md border border-line bg-surface-sunken p-3">
                <Field label="Scan barcode or SKU" className="min-w-56 flex-1">
                  {(controlProps) => (
                    <Input
                      {...controlProps}
                      ref={scanRef}
                      value={scanTerm}
                      placeholder="Scan, or type a code and press Enter"
                      onChange={(event) => {
                        setScanTerm(event.target.value);
                        if (scanError) setScanError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        // Without this the Enter a scanner sends would submit the
                        // whole invoice, because a form with a submit button
                        // submits implicitly.
                        event.preventDefault();
                        addByScan();
                      }}
                    />
                  )}
                </Field>
                <Button size="sm" variant="secondary" onClick={addByScan} disabled={scanTerm.trim() === ''}>
                  <ScanLine aria-hidden className="h-4 w-4" />
                  Add
                </Button>
              </div> */}

              {scanError && <Callout tone="warning">{scanError}</Callout>}

              <div ref={itemsRef} className="overflow-x-auto">
                <table className="w-full min-w-[46rem] border-separate border-spacing-0 text-body-sm">
                  <thead>
                    <tr className="text-left text-caption text-ink-muted">
                      <th className="pb-2 pr-2 font-medium">Product</th>
                      <th className="pb-2 pr-2 font-medium">Unit</th>
                      <th className="pb-2 pr-2 font-medium">Qty</th>
                      <th className="pb-2 pr-2 text-right font-medium">Unit price</th>
                      <th className="pb-2 pr-2 text-right font-medium">Subtotal</th>
                      <th className="pb-2 pr-2 font-medium">Discount</th>
                      <th className="pb-2 pr-2 text-right font-medium">Total</th>
                      <th className="pb-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((field, index) => {
                      const values = watchedItems?.[index];
                      const product = productById.get(values?.productId ?? '');
                      const unit = product ? sellingUnitOf(product, values?.unitId) : undefined;
                      const line = totals.lines[index];
                      const errors = form.formState.errors.items?.[index];
                      const quantity = Number(values?.quantity ?? '0');
                      const available = product && unit ? availableIn(product, unit) : undefined;
                      const overStock =
                        product && unit && Number.isFinite(quantity) && quantity * Number(unit.conversion) > Number(product.currentStock);

                      return (
                        <tr key={field.id} className="align-top">
                          <td className="border-t border-line py-2 pr-2">
                            <Select
                              aria-label={`Line ${index + 1} product`}
                              className={cn(cellInput, 'min-w-48')}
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
                            {product && (
                              <span className="mt-1 block font-mono text-[11px] text-ink-muted">{product.sku}</span>
                            )}
                            {errors?.productId?.message && (
                              <span className="mt-1 block text-caption text-danger">{errors.productId.message}</span>
                            )}
                          </td>

                          <td className="border-t border-line py-2 pr-2">
                            {/* Keyed by product so the select remounts once the
                                product's units are its options, and the unit set
                                by a scan or the picker is applied to the DOM. */}
                            <Select
                              key={product?.id ?? 'none'}
                              aria-label={`Line ${index + 1} unit`}
                              className={cn(cellInput, 'min-w-24')}
                              disabled={!product}
                              {...form.register(`items.${index}.unitId`, {
                                onChange: (event) => handleUnitChange(index, event.target.value),
                              })}
                            >
                              {product ? (
                                sellingUnitsOf(product).map((candidate) => (
                                  <option key={candidate.unitId} value={candidate.unitId}>
                                    {candidate.unitName}
                                    {candidate.isBase ? '' : ` (${candidate.conversion} ${product.unit})`}
                                  </option>
                                ))
                              ) : (
                                <option value="">—</option>
                              )}
                            </Select>
                            {errors?.unitId?.message && (
                              <span className="mt-1 block text-caption text-danger">{errors.unitId.message}</span>
                            )}
                          </td>

                          <td className="border-t border-line py-2 pr-2">
                            <div className="flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-9 w-8 px-0"
                                aria-label={`Decrease line ${index + 1} quantity`}
                                onClick={() => stepQuantity(index, -1)}
                              >
                                <Minus aria-hidden className="h-3.5 w-3.5" />
                              </Button>
                              <Input
                                aria-label="Quantity"
                                inputMode="decimal"
                                onKeyDown={quantityKeys(index)}
                                className={cn(cellInput, 'w-16 text-right')}
                                {...form.register(`items.${index}.quantity`)}
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-9 w-8 px-0"
                                aria-label={`Increase line ${index + 1} quantity`}
                                onClick={() => stepQuantity(index, 1)}
                              >
                                <Plus aria-hidden className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                            {available && (
                              <span className={cn('mt-1 block text-caption', overStock ? 'text-danger' : 'text-ink-muted')}>
                                {overStock ? `Only ${available.label}.` : available.label}
                              </span>
                            )}
                            {errors?.quantity?.message && (
                              <span className="mt-1 block text-caption text-danger">{errors.quantity.message}</span>
                            )}
                          </td>

                          <td className="border-t border-line py-2 pr-2">
                            <Input
                              aria-label="Price"
                              inputMode="decimal"
                              placeholder="0.00"
                              className={cn(cellInput, 'w-20 text-right')}
                              {...form.register(`items.${index}.unitPrice`)}
                            />
                            {errors?.unitPrice?.message && (
                              <span className="mt-1 block text-caption text-danger">{errors.unitPrice.message}</span>
                            )}
                          </td>

                          <td className="tabular border-t border-line py-2 pr-2 pt-4 text-right text-ink-muted">
                            <span aria-label={`Line ${index + 1} subtotal`}>{formatMoney(line?.subtotal ?? '0', currency)}</span>
                          </td>

                          <td className="border-t border-line py-2 pr-2">
                            <div className="flex items-center gap-1">
                              <Input
                                aria-label={`Line ${index + 1} discount`}
                                inputMode="decimal"
                                placeholder="0"
                                className={cn(cellInput, 'w-20 text-right')}
                                {...form.register(`items.${index}.discountValue`)}
                              />
                              <Select
                                aria-label={`Line ${index + 1} discount type`}
                                className={cn(cellInput, 'w-16')}
                                {...form.register(`items.${index}.discountType`)}
                              >
                                <option value="AMOUNT">{currency}</option>
                                <option value="PERCENT">%</option>
                              </Select>
                            </div>
                            {errors?.discountValue?.message && (
                              <span className="mt-1 block text-caption text-danger">{errors.discountValue.message}</span>
                            )}
                          </td>

                          <td className="tabular border-t border-line py-2 pr-2 pt-4 text-right font-semibold">
                            <span aria-label={`Line ${index + 1} total`}>{formatMoney(line?.total ?? '0', currency)}</span>
                          </td>

                          <td className="border-t border-line py-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-9 w-8 px-0"
                              disabled={fields.length === 1}
                              onClick={() => remove(index)}
                              aria-label={`Remove line ${index + 1}`}
                            >
                              <Trash2 aria-hidden className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  {/* The control sits where the next line will appear rather
                      than in the card header: filling a list downwards, the
                      button stays under the cursor and under the eye. */}
                  <tfoot>
                    <tr>
                      <td colSpan={8} className="border-t border-line pt-3">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={appendBlankLine}
                          className="w-full justify-center border-dashed sm:w-auto sm:justify-start"
                        >
                          <Plus aria-hidden className="h-4 w-4" />
                          Add line
                          <kbd className="ml-1 rounded border border-line px-1 text-[10px] text-ink-muted">Alt+A</kbd>
                        </Button>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {form.formState.errors.items?.message && <FormAlert>{form.formState.errors.items.message}</FormAlert>}
              {form.formState.errors.items?.root?.message && (
                <FormAlert>{form.formState.errors.items.root.message}</FormAlert>
              )}
            </CardBody>
          </Card>

          <Card>
            {/* <CardHeader title="Notes" /> */}
            <CardBody>
              <Field label="Notes" error={form.formState.errors.notes?.message}>
                {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
              </Field>
            </CardBody>
          </Card>
        </div>

        {/*
          Below `lg` the panel follows the items instead of sitting beside them,
          so it is pinned to the bottom of the viewport rather than left at the
          end of a long scroll. Repositioned, never duplicated: there is exactly
          one Create invoice button on the page.
        */}
        <Card className="lg:sticky lg:top-20 max-lg:sticky max-lg:bottom-0 max-lg:z-sticky">
          <CardHeader title="Invoice summary" description="Recalculated by the server on save." />
          <CardBody className="grid gap-4">
            <dl className="grid gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tabular font-medium">{formatMoney(totals.subtotal, currency)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Product discounts</dt>
                <dd className="tabular font-medium" aria-label="Product discounts">
                  − {formatMoney(totals.itemDiscount, currency)}
                </dd>
              </div>
            </dl>

            <Field label="Invoice discount" error={form.formState.errors.discount?.message}>
              {(controlProps) => (
                <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('discount')} />
              )}
            </Field>

            <div className="flex justify-between gap-4 border-t border-border pt-3 text-base">
              <span className="font-semibold">Total amount</span>
              <span className="tabular font-semibold" aria-label="Total amount">
                {formatMoney(totals.total, currency)}
              </span>
            </div>

            {/*
              Tendering, kept separate from what is recorded against the invoice.

              The server refuses a payment larger than the document total, so a
              "customer handed over 500" chip must not be written into
              `paidAmount`. Cash received is a local aid: it computes the change
              to hand back, and settles `paidAmount` at whichever is smaller —
              the tender or the total.
            */}
            <div className="grid gap-2 border-t border-border pt-3">
              <span className="overline">Payment</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" disabled={totalNumber <= 0} onClick={() => tender(totals.total)}>
                  Pay in full
                </Button>
                {quickTenders.map((amount) => (
                  <Button key={amount} size="sm" variant="secondary" onClick={() => tender(String(amount))}>
                    {formatMoney(String(amount), currency)}
                  </Button>
                ))}
              </div>

              <Field label="Cash received" description="Optional. Works out the change and what to record.">
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={cashReceived}
                    onChange={(event) => tender(event.target.value)}
                  />
                )}
              </Field>

              {changeDue > 0 && (
                <Callout tone="success">Change due {formatMoney(changeDue.toFixed(2), currency)}</Callout>
              )}
            </div>

            {/* <Field
              label="Paid now"
              description="Leave blank for a full credit sale."
              error={form.formState.errors.paidAmount?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('paidAmount')} />
              )}
            </Field> */}

            <Field label="Payment method" error={form.formState.errors.paymentMethod?.message}>
              {(controlProps) => (
                <>
                  <Input {...controlProps} list={paymentMethodListId} {...form.register('paymentMethod')} />
                  {/* A datalist rather than a select: the field is free text on
                      the server, and a select would silently drop a business
                      default that is not one of the suggestions. */}
                  <datalist id={paymentMethodListId}>
                    {SUGGESTED_PAYMENT_METHODS.map((method) => (
                      <option key={method} value={method} />
                    ))}
                  </datalist>
                </>
              )}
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

            <Button
              type="submit"
              className="w-full"
              loading={mutation.isPending && mutation.variables?.draft === false}
              disabled={blockers.length > 0 || mutation.isPending}
            >
              {mutation.isPending && mutation.variables?.draft === false ? 'Saving the sale…' : 'Create invoice'}
            </Button>

            {/* Saves the bill without committing it: no stock leaves the shelf
                and the customer’s balance is untouched until it is posted. It
                runs the same validation a real sale runs, so a draft can never
                hold figures the sale would later refuse. */}
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              loading={mutation.isPending && mutation.variables?.draft === true}
              disabled={blockers.length > 0 || mutation.isPending}
              onClick={() => {
                setFormError(null);
                void form.handleSubmit((values) => mutation.mutate({ values, draft: true }))();
              }}
            >
              {mutation.isPending && mutation.variables?.draft === true ? 'Saving the draft…' : 'Save as draft'}
            </Button>
            <Button type="button" variant="secondary" className="w-full" onClick={() => navigate('/sales-invoices')}>
              Cancel
            </Button>
          </CardBody>
        </Card>
      </form>

      <InvoiceProductPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        products={products.data}
        currency={currency}
        onPick={(product, unit) => addLine(product, unit)}
      />

      {/* Quick add, without leaving the sale.
          A customer who walks in and is not on file yet used to mean abandoning
          a half-entered invoice, creating them on another screen and starting
          again. Both dialogs are the real ones from Customers and Users — the
          same validation, the same rules — and on success the record they
          create is selected here, so the sale carries on where it left off.

          Mounted only while open so each one starts from clean state. */}
      {newCustomerName !== null && (
        <CustomerFormDialog
          open
          customer={null}
          defaultName={newCustomerName}
          onClose={() => setNewCustomerName(null)}
          onCreated={(created) => form.setValue('customerId', created.id, { shouldValidate: true })}
        />
      )}

      {newBookerName !== null && (
        <UserFormDialog
          open
          user={null}
          isSelf={false}
          defaultName={newBookerName}
          defaultRoleId={bookingRoles.data?.[0]?.id}
          onClose={() => setNewBookerName(null)}
          onCreated={(created) => form.setValue('orderBookerId', created.id)}
        />
      )}
    </>
  );
}
