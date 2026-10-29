import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { FormDialog } from '@/components/ui/form-dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { blankToNull, moneyInput, optionalTextInput, quantityInput, requiredSelect } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney, formatQuantity } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeSupplierOptionsQueryKey, fetchActiveSupplierOptions } from '@/features/suppliers/supplier-options';
import { activeProductOptionsQueryKey, fetchActiveProductOptions, sellingUnitsOf } from './product-options';
import { createMovement } from './stock.api';
import type { ManualMovementType, RecordedPurchase } from './stock.api';

/**
 * Records a stock movement.
 *
 * Only the four manual types are offered: sales and reversals are produced by
 * the invoice service, and the server rejects them here regardless of what the
 * form sends. Direction is implied by the type except for adjustments, where a
 * count can find either a shortfall or a surplus.
 */
const MOVEMENT_OPTIONS: {
  value: ManualMovementType;
  label: string;
  hint: string;
}[] = [
  {
    value: 'ENTRY',
    label: 'Stock entry',
    hint: 'New stock received. Increases the quantity on hand.',
  },
  {
    value: 'OPENING',
    label: 'Opening stock',
    hint: 'Quantity carried in from your previous records. Once only, per product.',
  },
  {
    value: 'RETURN',
    label: 'Customer return',
    hint: 'Goods returned to the shelf. Records the inventory effect only.',
  },
  {
    value: 'ADJUSTMENT',
    label: 'Adjustment',
    hint: 'Correction after a count, damage or loss. Choose a direction.',
  },
];

const movementFormSchema = z
  .object({
    productId: requiredSelect('product'),
    movementType: z.enum(['ENTRY', 'OPENING', 'RETURN', 'ADJUSTMENT']),
    direction: z.union([z.literal('IN'), z.literal('OUT'), z.literal('')]),
    /** Empty means the product's base unit. */
    unitId: z.string(),
    quantity: quantityInput('Quantity').refine((value) => value.trim() !== '', 'Quantity is required.'),
    /** What one unit cost, in the unit the quantity is counted in. Blank for a plain entry. */
    unitCost: moneyInput('Cost'),
    /** Empty means no supplier. */
    supplierId: z.string(),
    notes: optionalTextInput('Notes', 500),
  })
  .refine((value) => value.movementType !== 'ADJUSTMENT' || value.direction !== '', {
    path: ['direction'],
    message: 'Choose whether this adjustment increases or decreases stock.',
  })
  .refine((value) => value.quantity.trim() === '' || Number(value.quantity) > 0, {
    path: ['quantity'],
    message: 'Quantity must be greater than zero.',
  })
  // Only an entry is ever a purchase; the fields are hidden for the other types,
  // so a value left behind in them must not block the save.
  .refine((value) => value.movementType !== 'ENTRY' || value.unitCost.trim() === '' || Number(value.unitCost) > 0, {
    path: ['unitCost'],
    message: 'Cost must be greater than zero. Leave it blank if you do not want to record one.',
  })
  .refine((value) => value.movementType !== 'ENTRY' || value.supplierId === '' || value.unitCost.trim() !== '', {
    path: ['unitCost'],
    message: 'Enter what it cost, so the amount can be added to what you owe this supplier.',
  });

type MovementFormValues = z.infer<typeof movementFormSchema>;

const FIELDS = ['productId', 'movementType', 'direction', 'unitId', 'quantity', 'unitCost', 'supplierId', 'notes'] as const;

const emptyValues: MovementFormValues = {
  productId: '',
  movementType: 'ENTRY',
  direction: '',
  unitId: '',
  quantity: '',
  unitCost: '',
  supplierId: '',
  notes: '',
};

export function StockMovementDialog({
  open,
  onClose,
  /** Pre-selects a product when opened from its row. */
  productId,
  onRecorded,
}: {
  open: boolean;
  onClose: () => void;
  productId?: string;
  /**
   * Reports what the movement actually left on the shelf.
   *
   * The server computes the new balance under the row lock and returns it. The
   * dialog used to discard that, so the one number the user most wanted to see
   * was thrown away and they had to go and look. It is handed up rather than
   * shown here because the dialog closes on success.
   */
  onRecorded?: (result: { productName: string; unit: string; resultingStock: string; purchase?: RecordedPurchase }) => void;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveProductOptions(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const form = useForm<MovementFormValues>({
    resolver: zodResolver(movementFormSchema),
    defaultValues: emptyValues,
  });

  const movementKind = form.watch('movementType');

  // Only fetched once an entry is chosen: the supplier list is for purchases, and
  // a person recording an adjustment should not wait on it or need access to it.
  const suppliers = useQuery({
    queryKey: activeSupplierOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveSupplierOptions(signal),
    staleTime: 5 * 60_000,
    enabled: open && movementKind === 'ENTRY',
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
    enabled: open && movementKind === 'ENTRY',
  });
  const currency = business.data?.currency ?? 'PKR';

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    typedCostFor.current = null;
    reset({ ...emptyValues, productId: productId ?? '' });
  }, [open, productId, reset]);

  const applyServerErrors = useServerErrors<MovementFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: MovementFormValues) =>
      createMovement({
        productId: values.productId,
        movementType: values.movementType,
        // Sent only where it is meaningful; the server derives it otherwise.
        ...(values.movementType === 'ADJUSTMENT' && values.direction !== '' ? { direction: values.direction } : {}),
        // Omitted for the base unit, matching the invoice form. Only the id
        // travels: the server reads the conversion from the product.
        ...(values.unitId === '' ? {} : { unitId: values.unitId }),
        quantity: values.quantity.trim(),
        // A cost is what makes an entry a purchase, so it travels only with an
        // entry and only when one was typed. A supplier is sent only with a cost:
        // the server needs an amount to add to what is owed.
        ...(values.movementType === 'ENTRY' && values.unitCost.trim() !== ''
          ? {
              unitCost: values.unitCost.trim(),
              ...(values.supplierId === '' ? {} : { supplierId: values.supplierId }),
            }
          : {}),
        notes: blankToNull(values.notes),
      }),
    onSuccess: async (result, values) => {
      const product = (products.data ?? []).find((candidate) => candidate.id === values.productId);
      // Reported before the caches are dropped, so the figure shown is the one
      // the server just committed rather than whatever a refetch settles on.
      onRecorded?.({
        productName: product?.name ?? 'The product',
        unit: product?.unit ?? '',
        resultingStock: result.resultingStock,
        ...(result.purchase ? { purchase: result.purchase } : {}),
      });

      // Stock touches several views at once: levels, the summary counts, the
      // movement log and the product catalogue's cached quantity. Invalidating
      // ['products'] also refreshes the picker's cached on-hand figures.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const movementType = form.watch('movementType');
  const selectedId = form.watch('productId');
  const options = products.data ?? [];
  const selected = options.find((product) => product.id === selectedId);
  const hint = MOVEMENT_OPTIONS.find((option) => option.value === movementType)?.hint;
  const noProducts = products.isSuccess && options.length === 0;

  // Every unit this product is handled in, base unit first. The same helper the
  // sale screen uses, so the two offer the same list.
  const units = selected ? sellingUnitsOf(selected) : [];
  const unitId = form.watch('unitId');
  const enteredUnit = units.find((unit) => unit.unitId === unitId) ?? units[0];
  const enteredQuantity = Number(form.watch('quantity'));

  // Shown, never sent: the server converts from the product's own packing. It
  // exists so nobody has to trust a multiplication they cannot see.
  const basePreview =
    selected && enteredUnit && !enteredUnit.isBase && Number.isFinite(enteredQuantity) && enteredQuantity > 0
      ? formatQuantity(String(enteredQuantity * Number(enteredUnit.conversion)))
      : null;

  // The purchase section's figures. Shown, never sent: the server multiplies,
  // rounds, posts to the supplier and averages the cost. This exists so what is
  // about to be committed is visible before it is.
  const unitCostValue = Number(form.watch('unitCost'));
  const chosenSupplierId = form.watch('supplierId');
  const chosenSupplier = (suppliers.data ?? []).find((candidate) => candidate.id === chosenSupplierId);
  const unitLabel = enteredUnit?.unitName ?? selected?.unit ?? 'unit';
  // The cost starts as the product's own purchase price, in the unit being
  // received (a carton costs ten bags' worth), so a routine restock needs no
  // typing. It follows the product and the unit until the person types a cost of
  // their own for this product, which is then left alone. Cleared, it means the
  // stock simply turned up — no purchase is recorded.
  const typedCostFor = useRef<string | null>(null);
  const { setValue } = form;
  const pickedProductId = selected?.id;
  const basePurchasePrice = Number(selected?.purchasePrice);
  const conversion = Number(enteredUnit?.conversion ?? 1);
  useEffect(() => {
    if (!open || movementType !== 'ENTRY' || !pickedProductId || typedCostFor.current === pickedProductId) return;
    const suggested = Number.isFinite(basePurchasePrice) && basePurchasePrice > 0 && conversion > 0 ? basePurchasePrice * conversion : 0;
    setValue('unitCost', suggested > 0 ? (Math.round(suggested * 100) / 100).toFixed(2) : '');
  }, [open, movementType, pickedProductId, basePurchasePrice, conversion, setValue]);

  const previewTotal =
    Number.isFinite(enteredQuantity) && enteredQuantity > 0 && Number.isFinite(unitCostValue) && unitCostValue > 0
      ? Math.round(enteredQuantity * unitCostValue * 100) / 100
      : null;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Record stock movement"
      description="Every movement is recorded permanently, so the quantity on hand can always be explained."
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel="Record movement"
      pendingLabel="Recording…"
      isPending={mutation.isPending}
      submitDisabled={noProducts}
      formError={noProducts ? 'No active products exist. Add a product before recording stock.' : formError}
    >
      <Field label="Product" required error={form.formState.errors.productId?.message} span="full">
        {(controlProps) => (
          <Select {...controlProps} disabled={products.isPending} {...form.register('productId')}>
            <option value="">{products.isPending ? 'Loading…' : 'Select a product'}</option>
            {options.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name} ({product.sku})
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label="Movement type" required description={hint} error={form.formState.errors.movementType?.message}>
        {(controlProps) => (
          <Select {...controlProps} {...form.register('movementType')}>
            {MOVEMENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {movementType === 'ADJUSTMENT' ? (
        <Field label="Direction" required error={form.formState.errors.direction?.message}>
          {(controlProps) => (
            <Select {...controlProps} {...form.register('direction')}>
              <option value="">Select a direction</option>
              <option value="IN">Increase — surplus found</option>
              <option value="OUT">Decrease — shortfall, damage or loss</option>
            </Select>
          )}
        </Field>
      ) : (
        <Field label="Direction" description="Set by the movement type.">
          {(controlProps) => <Input {...controlProps} value="Increase" readOnly disabled />}
        </Field>
      )}

      <Field
        label="Quantity"
        required
        description={
          selected
            ? `${selected.name} currently has ${formatQuantity(selected.currentStock)} ${selected.unit} on hand.`
            : undefined
        }
        error={form.formState.errors.quantity?.message}
      >
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0" {...form.register('quantity')} />
        )}
      </Field>

      {/* Receiving 50 cartons should be entered as 50 cartons. Stock is still
          kept in the base unit; the server does the conversion. */}
      <Field
        label="Unit"
        description={basePreview ? `= ${basePreview} ${selected?.unit ?? ''}` : 'Counted in the base unit.'}
        error={form.formState.errors.unitId?.message}
      >
        {(controlProps) => (
          <Select {...controlProps} disabled={!selected || units.length <= 1} {...form.register('unitId')}>
            {units.map((unit) => (
              <option key={unit.unitId} value={unit.isBase ? '' : unit.unitId}>
                {unit.isBase ? unit.unitName : `${unit.unitName} (${formatQuantity(unit.conversion)} ${selected?.unit ?? ''})`}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {movementType === 'ENTRY' && (
        <fieldset className="grid grid-cols-1 gap-5 rounded-md border border-line p-4 md:col-span-2 md:grid-cols-2">
          <legend className="px-1 text-caption font-medium text-ink-muted">Purchase details (optional)</legend>
          <p className="text-caption text-ink-muted md:col-span-2">
            The cost is filled in from the product’s purchase price. Change it for a different price, or clear it for stock that simply turned up.
          </p>

          <Field
            label={`Cost per ${unitLabel}`}
            description={
              previewTotal === null
                ? 'Filled in from the product’s purchase price. Change it if this lot cost differently, or clear it if the stock simply turned up.'
                : `Total ${formatMoney(String(previewTotal), currency)}. Product cost becomes the average of this and the stock already held.`
            }
            error={form.formState.errors.unitCost?.message}
          >
            {(controlProps) => (
              <Input
                {...controlProps}
                inputMode="decimal"
                placeholder="0.00"
                {...form.register('unitCost', { onChange: () => (typedCostFor.current = selectedId) })}
              />
            )}
          </Field>

          <Field
            label="Supplier"
            description={
              suppliers.isError
                ? 'You do not have access to the supplier list, so this will be recorded without one.'
                : chosenSupplier && previewTotal !== null
                  ? `${formatMoney(String(previewTotal), currency)} will be added to what you owe ${chosenSupplier.companyName}.`
                  : 'Optional. Choosing one adds the total to what you owe them.'
            }
            error={form.formState.errors.supplierId?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} disabled={suppliers.isPending || suppliers.isError} {...form.register('supplierId')}>
                <option value="">{suppliers.isPending ? 'Loading…' : 'No supplier'}</option>
                {(suppliers.data ?? []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.companyName}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </fieldset>
      )}

      <Field
        label="Notes"
        description="Why this movement happened. Shown in the product's history."
        error={form.formState.errors.notes?.message}
        className="md:col-span-2"
      >
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>
    </FormDialog>
  );
}
