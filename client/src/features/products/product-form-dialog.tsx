import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { Button } from '@/components/ui/button';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import {
  blankToNull,
  moneyInput,
  optionalTextInput,
  quantityInput,
  requiredSelect,
  requiredText,
} from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import { createProduct, removeProductImage, updateProduct, uploadProductImage } from './products.api';
import type { Product } from './products.api';

/**
 * Create/edit dialog for a product.
 *
 * There is no stock input. Stock is a projection of recorded movements owned by
 * the stock module, so a product is created at zero and gains quantity only
 * through an entry that leaves a movement behind it.
 */
const productFormSchema = z.object({
  name: requiredText('Product name'),
  sku: z
    .string()
    .trim()
    .min(1, 'SKU is required.')
    .max(64, 'SKU must be 64 characters or fewer.')
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
      'SKU may contain letters, numbers, dots, hyphens, slashes and underscores.',
    ),
  barcode: z
    .string()
    .trim()
    .max(64, 'Barcode must be 64 characters or fewer.')
    .regex(/^[A-Za-z0-9-]*$/, 'Barcode may contain letters, numbers and hyphens only.'),
  categoryId: requiredSelect('category'),
  unit: z.string().trim().min(1, 'Unit is required.').max(20, 'Unit must be 20 characters or fewer.'),
  purchasePrice: moneyInput('Purchase price', { required: true }),
  sellingPrice: moneyInput('Selling price', { required: true }),
  wholesalePrice: moneyInput('Wholesale price'),
  minimumStock: quantityInput('Minimum stock'),
  description: optionalTextInput('Description', 1000),
  active: z.boolean(),
});

type ProductFormValues = z.infer<typeof productFormSchema>;

const FIELDS = [
  'name',
  'sku',
  'barcode',
  'categoryId',
  'unit',
  'purchasePrice',
  'sellingPrice',
  'wholesalePrice',
  'minimumStock',
  'description',
  'active',
] as const;

const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const emptyValues: ProductFormValues = {
  name: '',
  sku: '',
  barcode: '',
  categoryId: '',
  unit: 'pcs',
  purchasePrice: '',
  sellingPrice: '',
  wholesalePrice: '',
  minimumStock: '',
  description: '',
  active: true,
};

export function ProductFormDialog({
  open,
  onClose,
  product,
}: {
  open: boolean;
  onClose: () => void;
  product: Product | null;
}) {
  const isEdit = product !== null;
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: emptyValues,
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      product
        ? {
            name: product.name,
            sku: product.sku,
            barcode: product.barcode ?? '',
            categoryId: product.categoryId,
            unit: product.unit,
            purchasePrice: product.purchasePrice,
            sellingPrice: product.sellingPrice,
            wholesalePrice: product.wholesalePrice ?? '',
            minimumStock: product.minimumStock,
            description: product.description ?? '',
            active: product.active,
          }
        : emptyValues,
    );
  }, [open, product, reset]);

  const applyServerErrors = useServerErrors<ProductFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: ProductFormValues) => {
      const payload = {
        name: values.name,
        sku: values.sku,
        barcode: blankToNull(values.barcode),
        categoryId: values.categoryId,
        unit: values.unit,
        purchasePrice: values.purchasePrice.trim(),
        sellingPrice: values.sellingPrice.trim(),
        wholesalePrice: blankToNull(values.wholesalePrice),
        minimumStock: values.minimumStock.trim() === '' ? '0' : values.minimumStock.trim(),
        description: blankToNull(values.description),
        active: values.active,
      };

      if (!product) return createProduct(payload);

      // The server compares an unchanged SKU against the product's own record,
      // so sending the whole payload on edit is safe and keeps this simple.
      return updateProduct(product.id, payload);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const categoryOptions = categories.data ?? [];
  const noCategoriesAvailable = categories.isSuccess && categoryOptions.length === 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={product ? `Edit ${product.name}` : 'Add product'}
      description={
        product
          ? 'Stock is managed from the Stock screen so every change leaves a movement record.'
          : 'New products start at zero stock. Add stock from the Stock screen once it arrives.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={product ? 'Save changes' : 'Create product'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={(isEdit && !form.formState.isDirty) || noCategoriesAvailable}
      formError={
        noCategoriesAvailable
          ? 'No active categories exist. An administrator must create one in Settings before products can be added.'
          : formError
      }
    >
      <Field label="Product name" required error={form.formState.errors.name?.message} span="full">
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('name')} />}
      </Field>

      <Field
        label="SKU"
        required
        description="Stored in upper case and unique across the catalogue."
        error={form.formState.errors.sku?.message}
      >
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="RICE-5KG" {...form.register('sku')} />
        )}
      </Field>

      <Field label="Barcode" error={form.formState.errors.barcode?.message}>
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('barcode')} />}
      </Field>

      <Field label="Category" required error={form.formState.errors.categoryId?.message}>
        {(controlProps) => (
          <Select {...controlProps} disabled={categories.isPending} {...form.register('categoryId')}>
            <option value="">{categories.isPending ? 'Loading…' : 'Select a category'}</option>
            {categoryOptions.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
            {/* An inactive category stays selectable on a product that already has it. */}
            {product && !categoryOptions.some((category) => category.id === product.categoryId) && (
              <option value={product.categoryId}>{product.category.name} (inactive)</option>
            )}
          </Select>
        )}
      </Field>

      <Field
        label="Unit"
        required
        description="How this product is counted, e.g. pcs, kg, bag."
        error={form.formState.errors.unit?.message}
      >
        {(controlProps) => <Input {...controlProps} {...form.register('unit')} />}
      </Field>

      <Field label="Purchase price" required error={form.formState.errors.purchasePrice?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('purchasePrice')} />
        )}
      </Field>

      <Field label="Selling price" required error={form.formState.errors.sellingPrice?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('sellingPrice')} />
        )}
      </Field>

      <Field label="Wholesale price" error={form.formState.errors.wholesalePrice?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('wholesalePrice')} />
        )}
      </Field>

      <Field
        label="Minimum stock"
        description="Below this level the product is flagged as low stock."
        error={form.formState.errors.minimumStock?.message}
      >
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0" {...form.register('minimumStock')} />
        )}
      </Field>

      <Field label="Description" error={form.formState.errors.description?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('description')} />}
      </Field>

      <ActiveToggle
        register={form.register('active')}
        hint="Inactive products stay in history but cannot be added to new invoices."
      />

      {product && <ProductImagePanel product={product} />}
    </FormDialog>
  );
}

/**
 * Image upload, available once the product exists — the file is attached to a
 * record, so there is nothing to attach it to before creation.
 */
function ProductImagePanel({ product }: { product: Product }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [imagePath, setImagePath] = useState(product.imagePath);

  const onSettled = (updated: Product) => {
    setImagePath(updated.imagePath);
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    if (inputRef.current) inputRef.current.value = '';
  };

  const upload = useMutation({
    mutationFn: (file: File) => uploadProductImage(product.id, file),
    onSuccess: onSettled,
    onError: (uploadError: Error) => setError(uploadError.message),
  });

  const remove = useMutation({
    mutationFn: () => removeProductImage(product.id),
    onSuccess: onSettled,
    onError: (removeError: Error) => setError(removeError.message),
  });

  const busy = upload.isPending || remove.isPending;

  const handleFile = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      setError('The image must be smaller than 3 MB.');
      return;
    }
    upload.mutate(file);
  };

  return (
    <div className="grid gap-3 rounded-md border border-border bg-muted/40 p-4 md:col-span-2">
      <div className="flex items-center gap-4">
        <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-md border border-input bg-card">
          {imagePath ? (
            <img src={imagePath} alt={`${product.name}`} className="h-full w-full object-contain" />
          ) : (
            <span className="px-1 text-center text-[10px] text-muted-foreground">No image</span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Product image</p>
          <p className="mt-0.5 text-xs text-muted-foreground">PNG, JPEG or WebP · maximum 3 MB.</p>

          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={upload.isPending}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <ImageUp aria-hidden className="h-4 w-4" />
              {imagePath ? 'Replace' : 'Upload'}
            </Button>
            {imagePath && (
              <Button
                variant="ghost"
                size="sm"
                loading={remove.isPending}
                disabled={busy}
                onClick={() => remove.mutate()}
              >
                <Trash2 aria-hidden className="h-4 w-4" />
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="sr-only"
        aria-label="Product image file"
        onChange={(event) => handleFile(event.target.files?.[0])}
      />

      {error && <FormAlert>{error}</FormAlert>}
    </div>
  );
}
