import { ImageWithFallback } from '@/components/ui/product-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ImageUp, Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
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
import { activeUnitsQueryKey, fetchActiveUnits } from '@/features/units/units.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  createProduct,
  fetchProduct,
  productQueryKey,
  removeProductImage,
  updateProduct,
  uploadProductImage,
} from './products.api';
import type { Product } from './products.api';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';

/**
 * Add and edit a product, as a page rather than a dialog.
 *
 * A product is the widest form in the application — identity, four prices, a
 * threshold, a description, an image and up to ten selling units, each of which
 * is itself a five-column row. In a dialog that meant a scrolling panel inside a
 * scrolling page and unit rows squeezed into a column too narrow to label, which
 * is what this replaces. On a page the unit rows get the full width they need
 * and the browser owns the only scrollbar.
 *
 * One component serves both routes. Add and edit differ in three ways and no
 * more: where the initial values come from, which mutation runs, and whether the
 * image panel is shown — an image attaches to a record, so there is nothing to
 * attach it to before the product exists.
 *
 * There is no stock input. Stock is a projection of recorded movements owned by
 * the stock module, so a product is created at zero and gains quantity only
 * through an entry that leaves a movement behind it.
 */

const barcodeInput = z
  .string()
  .trim()
  .max(64, 'Barcode must be 64 characters or fewer.')
  .regex(/^[A-Za-z0-9-]*$/, 'Barcode may contain letters, numbers and hyphens only.');

const sellingUnitSchema = z.object({
  unitId: requiredSelect('unit'),
  conversion: quantityInput('Conversion').refine(
    (value) => value.trim() !== '' && Number(value) > 0,
    'Conversion must be greater than zero.',
  ),
  sellingPrice: moneyInput('Selling price', { required: true }),
  wholesalePrice: moneyInput('Wholesale price'),
  barcode: barcodeInput,
});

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
  barcode: barcodeInput,
  categoryId: requiredSelect('category'),
  baseUnitId: requiredSelect('unit'),
  units: z
    .array(sellingUnitSchema)
    .max(10, 'A product may have at most 10 selling units.')
    .refine((units) => new Set(units.map((unit) => unit.unitId)).size === units.length, {
      message: 'Each unit may appear only once on a product.',
    }),
  purchasePrice: moneyInput('Purchase price', { required: true }),
  sellingPrice: moneyInput('Selling price', { required: true }),
  wholesalePrice: moneyInput('Wholesale price'),
  minimumStock: quantityInput('Minimum stock'),
  description: optionalTextInput('Description', 1000),
  active: z.boolean(),
  showOnline: z.boolean(),
  featured: z.boolean(),
});

/**
 * The same form for somebody editing a product without seeing costs: what it
 * cost is neither shown to them nor sent back. Adding a product still asks,
 * since there is nothing stored yet to reveal.
 */
const productFormSchemaWithoutCost = productFormSchema.extend({ purchasePrice: z.string() });

type ProductFormValues = z.infer<typeof productFormSchema>;

const FIELDS = [
  'name',
  'sku',
  'barcode',
  'categoryId',
  'baseUnitId',
  'units',
  'purchasePrice',
  'sellingPrice',
  'wholesalePrice',
  'minimumStock',
  'description',
  'active',
  'showOnline',
  'featured',
] as const;

const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const emptyUnit = { unitId: '', conversion: '', sellingPrice: '', wholesalePrice: '', barcode: '' };

/**
 * The selling-unit row grid.
 *
 * Declared once and used by both the header and the rows, so a column can never
 * drift out of step with its heading.
 */
const UNIT_ROW =
  'grid gap-3 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]';

/** The two-column grid `Field span="full"` and `ActiveToggle` are written against. */
const FORM_GRID = 'grid gap-5 md:grid-cols-2';

const emptyValues: ProductFormValues = {
  name: '',
  sku: '',
  barcode: '',
  categoryId: '',
  baseUnitId: '',
  units: [],
  purchasePrice: '',
  sellingPrice: '',
  wholesalePrice: '',
  minimumStock: '',
  description: '',
  active: true,
  showOnline: false,
  featured: false,
};

function valuesOf(product: Product): ProductFormValues {
  return {
    name: product.name,
    sku: product.sku,
    barcode: product.barcode ?? '',
    categoryId: product.categoryId,
    baseUnitId: product.baseUnitId,
    units: product.units.map((unit) => ({
      unitId: unit.unitId,
      conversion: unit.conversion,
      sellingPrice: unit.sellingPrice,
      wholesalePrice: unit.wholesalePrice ?? '',
      barcode: unit.barcode ?? '',
    })),
    purchasePrice: product.purchasePrice ?? '',
    sellingPrice: product.sellingPrice,
    wholesalePrice: product.wholesalePrice ?? '',
    minimumStock: product.minimumStock,
    description: product.description ?? '',
    active: product.active,
    showOnline: product.showOnline,
    featured: product.featured,
  };
}

/**
 * `/products/new` and `/products/:id/edit` both render this.
 *
 * The edit route loads the product first and only then mounts the form, keyed by
 * id: react-hook-form takes its defaults once, at mount, so handing it a
 * half-loaded product would leave the fields permanently empty.
 */
export function ProductFormPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const product = useQuery({
    queryKey: productQueryKey(id ?? ''),
    queryFn: ({ signal }) => fetchProduct(id as string, signal),
    enabled: id !== undefined,
  });

  if (id === undefined) return <ProductForm product={null} onDone={(saved) => navigate(`/products/${saved.id}`)} />;

  if (product.isPending) return <LoadingState label="Loading product…" />;
  if (product.isError) {
    return <ErrorState message={product.error.message} onRetry={() => void product.refetch()} />;
  }

  return (
    <ProductForm
      key={product.data.id}
      product={product.data}
      onDone={(saved) => navigate(`/products/${saved.id}`)}
    />
  );
}

function ProductForm({ product, onDone }: { product: Product | null; onDone: (saved: Product) => void }) {
  const isEdit = product !== null;
  const { can } = useSession();
  const asksCost = !isEdit || can(PERMISSIONS.COSTS_VIEW);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: 5 * 60_000,
  });

  const units = useQuery({
    queryKey: activeUnitsQueryKey,
    queryFn: ({ signal }) => fetchActiveUnits(signal),
    staleTime: 5 * 60_000,
  });

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(asksCost ? productFormSchema : productFormSchemaWithoutCost),
    defaultValues: product ? valuesOf(product) : emptyValues,
  });
  const { control } = form;
  const sellingUnits = useFieldArray({ control, name: 'units' });
  const baseUnitId = useWatch({ control, name: 'baseUnitId' });

  // Memoised because it is a dependency of the effect below: `units.data ?? []`
  // allocates a fresh array on every render, which would re-run the effect each
  // time rather than only when the units actually arrive.
  const unitOptions = useMemo(() => units.data ?? [], [units.data]);

  /*
   * The selects are uncontrolled: react-hook-form writes each one's value into
   * the DOM once, by ref, when the form mounts. On the edit page that moment
   * usually comes before the category and unit lists have arrived — the product
   * itself is cached from the page the operator came from, the lists are being
   * fetched fresh — so the browser has no option to select and shows the
   * placeholder. Nothing wrote the value again once the options existed, and
   * the form sat there showing no category and no unit for a product that
   * plainly had both. Every text input was fine; they have no options to wait
   * for.
   *
   * Two halves. Each select renders a placeholder option carrying the stored
   * value while its list is loading, so it is never blank at first paint. And
   * each time a list lands — the moment that placeholder gives way to the real
   * option, which is when a browser can drop the selection — the stored values
   * are pushed back into their selects. `setValue` writes straight to the
   * element; with the real option now present the browser selects it. The
   * values themselves never changed, so this marks nothing dirty and validates
   * nothing.
   */
  useEffect(() => {
    if (!units.data && !categories.data) return;
    const values = form.getValues();
    form.setValue('categoryId', values.categoryId);
    form.setValue('baseUnitId', values.baseUnitId);
    values.units.forEach((unit, index) => form.setValue(`units.${index}.unitId`, unit.unitId));
  }, [units.data, categories.data, form]);
  // A new product defaults to pieces (pkt where pcs has been merged into it) once the
  // units arrive, so the common case needs no choice; anything already chosen is left alone.
  useEffect(() => {
    if (product || unitOptions.length === 0) return;
    if (form.getValues('baseUnitId') !== '') return;
    const named = (name: string) => unitOptions.find((unit) => unit.name.toLowerCase() === name);
    const pieces = named('pcs') ?? named('pkt') ?? unitOptions[0];
    if (pieces) form.setValue('baseUnitId', pieces.id);
  }, [product, unitOptions, form]);

  const applyServerErrors = useServerErrors<ProductFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: ProductFormValues) => {
      const payload = {
        name: values.name,
        sku: values.sku,
        barcode: blankToNull(values.barcode),
        categoryId: values.categoryId,
        baseUnitId: values.baseUnitId,
        units: values.units.map((unit) => ({
          unitId: unit.unitId,
          conversion: unit.conversion.trim(),
          sellingPrice: unit.sellingPrice.trim(),
          wholesalePrice: blankToNull(unit.wholesalePrice),
          barcode: blankToNull(unit.barcode),
        })),
        ...(asksCost ? { purchasePrice: values.purchasePrice.trim() } : {}),
        sellingPrice: values.sellingPrice.trim(),
        wholesalePrice: blankToNull(values.wholesalePrice),
        minimumStock: values.minimumStock.trim() === '' ? '0' : values.minimumStock.trim(),
        description: blankToNull(values.description),
        active: values.active,
        showOnline: values.showOnline,
        featured: values.featured,
      };

      if (!product) return createProduct(payload);

      // The server compares an unchanged SKU against the product's own record,
      // so sending the whole payload on edit is safe and keeps this simple.
      return updateProduct(product.id, payload);
    },
    onSuccess: async (saved) => {
      queryClient.setQueryData(productQueryKey(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      onDone(saved);
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const categoryOptions = categories.data ?? [];
  const noCategoriesAvailable = categories.isSuccess && categoryOptions.length === 0;
  const noUnitsAvailable = units.isSuccess && unitOptions.length === 0;
  const baseUnitName = unitOptions.find((unit) => unit.id === baseUnitId)?.name ?? product?.unit ?? 'base unit';

  const blocker = noCategoriesAvailable
    ? 'No active categories exist. An administrator must create one in Settings before products can be added.'
    : noUnitsAvailable
      ? 'No active units exist. An administrator must create one under Settings → Units before products can be added.'
      : null;

  const cancel = () => navigate(product ? `/products/${product.id}` : '/products');

  return (
    <>
      <PageHeading
        title={product ? `Edit ${product.name}` : 'Add product'}
        description={
          product
            ? 'Stock is managed from the Stock screen so every change leaves a movement record.'
            : 'New products start at zero stock. Add stock from the Stock screen once it arrives.'
        }
        actions={
          <Button size="sm" variant="secondary" onClick={cancel}>
            <ArrowLeft aria-hidden className="h-4 w-4" />
            {product ? 'Back to product' : 'All products'}
          </Button>
        }
      />

      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
        className="grid grid-cols-1 gap-6"
      >
        <Card>
          <CardHeader title="Identity" description="How the product is found — on a screen, on a shelf, on a scanner." />
          <CardBody className={FORM_GRID}>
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

            <Field label="Barcode" description="For the base unit." error={form.formState.errors.barcode?.message}>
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
                  {/* The product's own category whenever the list above does not offer it.
                      While the list is still loading that is every category, and the option
                      is what lets the select hold its value from the first paint instead of
                      showing blank until the list lands. Once the list is here and the
                      category is still absent, it has been retired — and it stays
                      selectable on a product that already has it, labelled as such. */}
                  {product && !categoryOptions.some((category) => category.id === product.categoryId) && (
                    <option value={product.categoryId}>
                      {product.category.name}
                      {categories.isSuccess ? ' (inactive)' : ''}
                    </option>
                  )}
                </Select>
              )}
            </Field>

            <Field
              label="Base unit"
              required
              description="What stock is counted in and what the prices below are per."
              error={form.formState.errors.baseUnitId?.message}
            >
              {(controlProps) => (
                <Select {...controlProps} disabled={units.isPending} {...form.register('baseUnitId')}>
                  <option value="">{units.isPending ? 'Loading…' : 'Select a unit'}</option>
                  {unitOptions.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                  {/* Same rule as the category: holds the value while the list loads,
                      names a retired unit once the list is here. */}
                  {product && !unitOptions.some((unit) => unit.id === product.baseUnitId) && (
                    <option value={product.baseUnitId}>
                      {product.unit}
                      {units.isSuccess ? ' (inactive)' : ''}
                    </option>
                  )}
                </Select>
              )}
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Pricing" description={`Per one ${baseUnitName}. Selling units carry their own prices.`} />
          <CardBody className={FORM_GRID}>
            {asksCost && (
              <Field label="Purchase price" required error={form.formState.errors.purchasePrice?.message}>
                {(controlProps) => (
                  <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('purchasePrice')} />
                )}
              </Field>
            )}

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
          </CardBody>
        </Card>

        {/* Selling units get a card of their own because they are the one part
            of this form that genuinely needs the page width: five inputs and a
            remove button per row, up to ten rows. */}
        <Card>
          <CardHeader
            title="Selling units"
            description={`Other ways this product is sold — a carton, a bundle — each with how many ${baseUnitName} it holds and its own price. Optional.`}
            actions={
              <Button
                size="sm"
                variant="secondary"
                type="button"
                disabled={sellingUnits.fields.length >= 10 || unitOptions.length === 0}
                onClick={() => sellingUnits.append({ ...emptyUnit })}
              >
                <Plus aria-hidden className="h-4 w-4" />
                Add selling unit
              </Button>
            }
          />
          <CardBody className="grid grid-cols-1 gap-3">
            {sellingUnits.fields.length === 0 && (
              <p className="text-sm text-muted-foreground">
                This product is sold only in {baseUnitName}. Add a selling unit if it also goes out by the carton or
                bundle.
              </p>
            )}

            {/* Column headings once, not per row. Each row's own labels stay for
                screen readers only — repeating "Unit 2 wholesale price" inside a
                narrow column is what made every label wrap onto three lines. */}
            {sellingUnits.fields.length > 0 && (
              <div className={cn(UNIT_ROW, 'hidden pb-1 sm:grid')} aria-hidden>
                <span className="overline">Unit</span>
                <span className="overline">{baseUnitName} per unit</span>
                <span className="overline">Selling price</span>
                <span className="overline">Wholesale</span>
                <span className="overline">Barcode</span>
                <span />
              </div>
            )}

            {sellingUnits.fields.map((field, index) => {
              const rowErrors = form.formState.errors.units?.[index];
              return (
                <div
                  key={field.id}
                  className={cn(
                    UNIT_ROW,
                    // `items-start`, not `items-end`: a validation message under
                    // one field must push only that field's column, never drag
                    // the whole row out of alignment.
                    'items-start rounded-md border border-line bg-surface-sunken p-3 sm:border-0 sm:bg-transparent sm:p-0',
                  )}
                >
                  <Field label={`Unit ${index + 1}`} labelHidden required error={rowErrors?.unitId?.message}>
                    {(controlProps) => (
                      <Select {...controlProps} {...form.register(`units.${index}.unitId`)}>
                        <option value="">Select</option>
                        {unitOptions
                          .filter((unit) => unit.id !== baseUnitId)
                          .map((unit) => (
                            <option key={unit.id} value={unit.id}>
                              {unit.name}
                            </option>
                          ))}
                        {/* The row's own unit whenever the list above does not offer it —
                            still loading, retired since, or the same as the base unit. Blank
                            would read as "none chosen", which is the one thing it is not.
                            Read from the row, not from the product, so removing a row cannot
                            mislabel the next. The verdict waits for the list. */}
                        {field.unitId !== '' &&
                          !unitOptions.some((unit) => unit.id !== baseUnitId && unit.id === field.unitId) && (
                            <option value={field.unitId}>
                              {unitOptions.find((unit) => unit.id === field.unitId)?.name ??
                                product?.units.find((unit) => unit.unitId === field.unitId)?.unitName ??
                                'Unit'}
                              {!units.isSuccess ? '' : field.unitId === baseUnitId ? ' (base unit)' : ' (inactive)'}
                            </option>
                          )}
                      </Select>
                    )}
                  </Field>
                  <Field
                    label={`Unit ${index + 1} conversion`}
                    labelHidden
                    required
                    error={rowErrors?.conversion?.message}
                  >
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        inputMode="decimal"
                        placeholder="24"
                        {...form.register(`units.${index}.conversion`)}
                      />
                    )}
                  </Field>
                  <Field
                    label={`Unit ${index + 1} selling price`}
                    labelHidden
                    required
                    error={rowErrors?.sellingPrice?.message}
                  >
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        inputMode="decimal"
                        placeholder="0.00"
                        {...form.register(`units.${index}.sellingPrice`)}
                      />
                    )}
                  </Field>
                  <Field label={`Unit ${index + 1} wholesale price`} labelHidden error={rowErrors?.wholesalePrice?.message}>
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        inputMode="decimal"
                        placeholder="0.00"
                        {...form.register(`units.${index}.wholesalePrice`)}
                      />
                    )}
                  </Field>
                  <Field label={`Unit ${index + 1} barcode`} labelHidden error={rowErrors?.barcode?.message}>
                    {(controlProps) => (
                      <Input {...controlProps} autoComplete="off" {...form.register(`units.${index}.barcode`)} />
                    )}
                  </Field>
                  <Button
                    size="sm"
                    variant="ghost"
                    type="button"
                    className="h-11 w-11 shrink-0 p-0"
                    onClick={() => sellingUnits.remove(index)}
                    aria-label={`Remove selling unit ${index + 1}`}
                  >
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}

            {form.formState.errors.units?.root?.message && (
              <FormAlert>{form.formState.errors.units.root.message}</FormAlert>
            )}
            {typeof form.formState.errors.units?.message === 'string' && (
              <FormAlert>{form.formState.errors.units.message}</FormAlert>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Details" />
          <CardBody className={FORM_GRID}>
            <Field label="Description" error={form.formState.errors.description?.message} span="full">
              {(controlProps) => <Textarea {...controlProps} rows={3} {...form.register('description')} />}
            </Field>

            <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input accent-primary"
                {...form.register('active')}
              />
              Active
              <span className="text-xs font-normal text-muted-foreground">
                Inactive products stay in history but cannot be added to new invoices.
              </span>
            </label>

            <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
              <input type="checkbox" className="h-4 w-4 rounded border-input accent-primary" {...form.register('showOnline')} />
              Show in the online shop
              <span className="text-xs font-normal text-muted-foreground">
                Customers see its picture, description, prices and whether it is in stock.
              </span>
            </label>

            <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
              <input type="checkbox" className="h-4 w-4 rounded border-input accent-primary" {...form.register('featured')} />
              Featured
              <span className="text-xs font-normal text-muted-foreground">Shown first in the online shop.</span>
            </label>
          </CardBody>
        </Card>

        {product && <ProductImagePanel product={product} />}

        {(blocker ?? formError) && <FormAlert>{blocker ?? formError}</FormAlert>}

        {/* Pinned to the bottom of the viewport rather than sitting at the end of
            a long form: on a page this tall, "Save" would otherwise be several
            screens below the field the operator is editing. */}
        <div className="sticky bottom-0 -mx-4 flex justify-end gap-3 border-t border-border bg-canvas/90 px-4 py-4 backdrop-blur md:-mx-6 md:px-6">
          <Button type="button" variant="secondary" onClick={cancel} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={mutation.isPending}
            disabled={(isEdit && !form.formState.isDirty) || blocker !== null}
          >
            {mutation.isPending ? 'Saving…' : product ? 'Save changes' : 'Create product'}
          </Button>
        </div>
      </form>
    </>
  );
}

/**
 * Image upload, available once the product exists — the file is attached to a
 * record, so there is nothing to attach it to before creation.
 *
 * Its own mutations rather than part of the form: the upload is a separate
 * request that takes effect immediately, so it must not be held back by, or
 * lost to, a validation failure elsewhere on the page.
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

  // Some deployments cannot keep a file between requests, and there the upload
  // can only fail. The control is withdrawn rather than disabled, for the same
  // reason as on the business logo: an explanation with no button answers the
  // question a disabled button would raise. A product image is decoration —
  // nothing downstream needs one — so its absence costs nothing.
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  // Assume uploads work until told otherwise, so a slow first load shows the
  // control the overwhelming majority of deployments have rather than flashing
  // an explanation and replacing it.
  const uploadsEnabled = business.data?.uploadsEnabled ?? true;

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
    <Card>
      <CardHeader
        title="Product image"
        description={uploadsEnabled ? 'PNG, JPEG or WebP · maximum 3 MB. Optional.' : 'Optional.'}
      />
      <CardBody>
        <div className="flex flex-wrap items-center gap-4">
          <div className="relative grid h-24 w-40 shrink-0 place-items-center overflow-hidden rounded-md border border-input bg-card">
            {imagePath ? (
              <ImageWithFallback
                src={imagePath}
                alt={product.name}
                className="absolute inset-0 h-full w-full object-contain p-1"
                fallback={<span className="px-1 text-center text-[10px] text-muted-foreground">Image not found</span>}
              />
            ) : (
              <span className="px-1 text-center text-[10px] text-muted-foreground">No image</span>
            )}
          </div>

          {uploadsEnabled ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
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
                  type="button"
                  loading={remove.isPending}
                  disabled={busy}
                  onClick={() => remove.mutate()}
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                  Remove
                </Button>
              )}
            </div>
          ) : (
            <p className="text-caption text-ink-subtle">
              This deployment does not store uploaded files, so product images cannot be added here.
            </p>
          )}
        </div>

        {uploadsEnabled && (
          <input
            ref={inputRef}
            type="file"
            accept={IMAGE_TYPES.join(',')}
            className="sr-only"
            aria-label="Product image file"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
        )}

        {error && (
          <div className="mt-3">
            <FormAlert>{error}</FormAlert>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
