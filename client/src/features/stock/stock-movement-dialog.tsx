import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { FormDialog } from '@/components/ui/form-dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { blankToNull, optionalTextInput, quantityInput, requiredSelect } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatQuantity } from '@/lib/format';
import { activeProductOptionsQueryKey, fetchActiveProductOptions, sellingUnitsOf } from './product-options';
import { createMovement } from './stock.api';
import type { ManualMovementType } from './stock.api';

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
    notes: optionalTextInput('Notes', 500),
  })
  .refine((value) => value.movementType !== 'ADJUSTMENT' || value.direction !== '', {
    path: ['direction'],
    message: 'Choose whether this adjustment increases or decreases stock.',
  })
  .refine((value) => value.quantity.trim() === '' || Number(value.quantity) > 0, {
    path: ['quantity'],
    message: 'Quantity must be greater than zero.',
  });

type MovementFormValues = z.infer<typeof movementFormSchema>;

const FIELDS = ['productId', 'movementType', 'direction', 'unitId', 'quantity', 'notes'] as const;

const emptyValues: MovementFormValues = {
  productId: '',
  movementType: 'ENTRY',
  direction: '',
  unitId: '',
  quantity: '',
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
  onRecorded?: (result: { productName: string; unit: string; resultingStock: string }) => void;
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

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    setFormError(null);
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
