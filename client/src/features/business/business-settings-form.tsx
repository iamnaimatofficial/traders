import { useEffect, useRef, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ImageUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, FormSection, Input, Select, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatDateTime } from '@/lib/format';
import { activeCustomerTypesQueryKey, fetchActiveCustomerTypes } from '@/features/customer-types/customer-types.api';
import {
  businessQueryKey,
  fetchBusiness,
  removeBusinessLogo,
  updateBusiness,
  uploadBusinessLogo,
} from './business.api';
// The same artwork the API prints on documents, kept here as well because the
// two are fetched by different things: the browser loads this one, the PDF
// renderer reads its own copy from disk and never touches the web bundle.
import defaultLogo from '../../../assets/naimat-traders-logo.png';
import type { BusinessSettings } from './business.api';
import { PHONE_LIMIT, businessFormSchema } from './business.schema';
import type { BusinessFormValues } from './business.schema';

const FIELDS = [
  'name',
  'address',
  'phones',
  'invoicePrefix',
  'currency',
  'defaultPaymentMethod',
  'lowStockThreshold',
  'openingCashBalance',
  'openingCashDate',
  'defaultCustomerTypeId',
  'timezone',
  'invoiceNote',
  'invoiceShowSku',
] as const;

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * Time zones offered in the picker.
 *
 * Read from the browser's own zone database where it is exposed, so the list
 * cannot drift out of date. Older browsers without `supportedValuesOf` fall back
 * to a short regional list; the server validates whatever is submitted either
 * way, so an unusual zone typed by hand is still checked properly.
 */
const TIME_ZONES: string[] = (() => {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  if (typeof supported === 'function') {
    try {
      return supported('timeZone');
    } catch {
      // Fall through to the short list.
    }
  }
  return ['Asia/Karachi', 'Asia/Dubai', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'UTC'];
})();

function toFormValues(settings: BusinessSettings): BusinessFormValues {
  return {
    name: settings.name,
    address: settings.address ?? '',
    phones: settings.phones.map((phone) => ({ label: phone.label ?? '', number: phone.number })),
    invoicePrefix: settings.invoicePrefix,
    currency: settings.currency,
    timezone: settings.timezone,
    defaultPaymentMethod: settings.defaultPaymentMethod,
    lowStockThreshold: Number(settings.lowStockThreshold),
    openingCashBalance: settings.openingCashBalance,
    // A `date` input takes YYYY-MM-DD, and the column is a date — the time part
    // the server sends is always midnight, so trimming it loses nothing.
    openingCashDate: settings.openingCashDate?.slice(0, 10) ?? '',
    defaultCustomerTypeId: settings.defaultCustomerTypeId ?? '',
    invoiceNote: settings.invoiceNote ?? '',
    invoiceShowSku: settings.invoiceShowSku,
  };
}

export function BusinessSettingsForm() {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const query = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
  });

  // Only active types can be chosen as the default; the server enforces the same
  // rule and refuses to deactivate whichever type is currently selected here.
  const customerTypes = useQuery({
    queryKey: activeCustomerTypesQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerTypes(signal),
    staleTime: 5 * 60_000,
  });

  const form = useForm<BusinessFormValues>({
    resolver: zodResolver(businessFormSchema),
    defaultValues: {
      name: '',
      address: '',
      phones: [],
      invoicePrefix: '',
      currency: '',
      timezone: '',
      defaultPaymentMethod: '',
      lowStockThreshold: 0,
      openingCashBalance: '0',
      openingCashDate: '',
      defaultCustomerTypeId: '',
      invoiceNote: '',
      invoiceShowSku: true,
    },
  });

  const { reset } = form;
  // The form is populated once the settings arrive, and re-synced whenever the
  // server returns a newer record — so the inputs never show a stale value.
  useEffect(() => {
    if (query.data) reset(toFormValues(query.data));
  }, [query.data, reset]);

  const applyServerErrors = useServerErrors<BusinessFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: BusinessFormValues) =>
      updateBusiness({
        name: values.name,
        address: values.address.trim() === '' ? null : values.address,
        // A row the user cleared but did not remove is dropped rather than
        // sent as a blank number.
        phones: values.phones
          .filter((phone) => phone.number.trim() !== '')
          .map((phone) => ({
            label: phone.label.trim() === '' ? null : phone.label.trim(),
            number: phone.number.trim(),
          })),
        invoicePrefix: values.invoicePrefix,
        currency: values.currency,
        timezone: values.timezone,
        defaultCustomerTypeId: values.defaultCustomerTypeId === '' ? null : values.defaultCustomerTypeId,
        defaultPaymentMethod: values.defaultPaymentMethod,
        lowStockThreshold: values.lowStockThreshold,
        // A cleared amount is zero — the field is not optional, it is "nothing
        // was in the drawer". A cleared date is null, which is a different
        // statement: no opening position was declared at all, and cash is then
        // counted from the first movement on record.
        openingCashBalance: values.openingCashBalance.trim() === '' ? '0' : values.openingCashBalance.trim(),
        openingCashDate: values.openingCashDate === '' ? null : values.openingCashDate,
        invoiceNote: values.invoiceNote.trim() === '' ? null : values.invoiceNote,
        invoiceShowSku: values.invoiceShowSku,
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(businessQueryKey, settings);
      reset(toFormValues(settings));
      setSaved(true);
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  if (query.isPending) return <LoadingState label="Loading business settings…" />;
  if (query.isError) {
    return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
      <Card>
        <CardHeader title="Business details" description="Used on invoices, documents and reports across the system." />
        <form
          noValidate
          onSubmit={form.handleSubmit((values) => {
            setFormError(null);
            setSaved(false);
            mutation.mutate(values);
          })}
        >
          <CardBody className="grid grid-cols-1 gap-8">
            <FormSection title="Identity" description="How the business names and describes itself on every document.">
              <Field label="Business name" required error={form.formState.errors.name?.message} span="full">
                {(controlProps) => <Input {...controlProps} autoComplete="organization" {...form.register('name')} />}
              </Field>

              <Field label="Address" error={form.formState.errors.address?.message} span="full">
                {(controlProps) => <Textarea {...controlProps} rows={3} {...form.register('address')} />}
              </Field>

              <PhoneList form={form} />
            </FormSection>

            <FormSection title="Invoicing" description="Applied to invoice numbers, amounts and the printed document.">
              <Field
                label="Invoice prefix"
                required
                description="Prepended to generated invoice numbers, e.g. NT-000001."
                error={form.formState.errors.invoicePrefix?.message}
              >
                {(controlProps) => <Input {...controlProps} placeholder="NT-" {...form.register('invoicePrefix')} />}
              </Field>

              <Field
                label="Currency"
                required
                description="Shown against every amount in the app."
                error={form.formState.errors.currency?.message}
              >
                {(controlProps) => <Input {...controlProps} placeholder="PKR" {...form.register('currency')} />}
              </Field>

              <Field
                label="Invoice note"
                description="Printed beneath the items on every invoice, e.g. “check the stock on the spot”. Leave blank to print none."
                error={form.formState.errors.invoiceNote?.message}
                span="full"
              >
                {(controlProps) => (
                  <Textarea {...controlProps} rows={2} maxLength={300} {...form.register('invoiceNote')} />
                )}
              </Field>

              {/* A plain checkbox rather than a Field: there is no label/control
                  pair to align, and the explanation belongs beside the box. */}
              <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input accent-primary"
                  {...form.register('invoiceShowSku')}
                />
                Print SKUs on invoices
                <span className="text-xs font-normal text-muted-foreground">
                  Shows each line&rsquo;s product code beneath its name. Turning it off changes the printed
                  invoice only &mdash; the code stays on the record.
                </span>
              </label>
            </FormSection>

            <FormSection title="Defaults" description="Starting values and thresholds used across the app.">
              <Field
                label="Time zone"
                required
                description="Decides where a reporting day starts, so today's sales cover the right hours."
                error={form.formState.errors.timezone?.message}
              >
                {(controlProps) => (
                  <Select {...controlProps} {...form.register('timezone')}>
                    {TIME_ZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone.replace('_', ' ')}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field
                label="Default payment method"
                required
                error={form.formState.errors.defaultPaymentMethod?.message}
              >
                {(controlProps) => (
                  <Input {...controlProps} placeholder="Cash" {...form.register('defaultPaymentMethod')} />
                )}
              </Field>

              <Field
                label="Default customer type"
                description="Pre-selected when recording a new customer. Optional."
                error={form.formState.errors.defaultCustomerTypeId?.message}
              >
                {(controlProps) => (
                  <Select
                    {...controlProps}
                    disabled={customerTypes.isPending}
                    {...form.register('defaultCustomerTypeId')}
                  >
                    <option value="">{customerTypes.isPending ? 'Loading…' : 'No default'}</option>
                    {(customerTypes.data ?? []).map((type) => (
                      <option key={type.id} value={type.id}>
                        {type.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field
                label="Low stock threshold"
                required
                description="Fallback used when a product has no minimum stock of its own."
                error={form.formState.errors.lowStockThreshold?.message}
              >
                {(controlProps) => (
                  <Input {...controlProps} type="number" min={0} step="0.001" {...form.register('lowStockThreshold')} />
                )}
              </Field>
            </FormSection>

            <FormSection
              title="Cash in hand"
              description="Where the cash figure starts. Everything after it is added up from the receipts, supplier payments and expenses recorded in the system."
            >
              <Field
                label="Opening cash balance"
                description="Cash counted in the drawer on the day below. Leave it at 0 if the shop started from nothing."
                error={form.formState.errors.openingCashBalance?.message}
              >
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    inputMode="decimal"
                    placeholder="0.00"
                    {...form.register('openingCashBalance')}
                  />
                )}
              </Field>

              <Field
                label="Counted on"
                description="Cash recorded before this day is left out, so the count is not added twice. Blank counts everything on record."
                error={form.formState.errors.openingCashDate?.message}
              >
                {(controlProps) => <Input {...controlProps} type="date" {...form.register('openingCashDate')} />}
              </Field>

              <p className="text-caption text-ink-muted md:col-span-2">
                Which methods reach the drawer is decided per method under Reference data &rarr; Payment methods. A
                bank transfer or a cheque is money received, but not cash in hand.
              </p>
            </FormSection>

            {formError && <FormAlert>{formError}</FormAlert>}
          </CardBody>

          <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-4">
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {saved && !form.formState.isDirty ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-success">
                  <Check aria-hidden className="h-3.5 w-3.5" /> Settings saved
                </span>
              ) : (
                `Last updated ${formatDateTime(query.data.updatedAt)}`
              )}
            </p>
            <Button type="submit" loading={mutation.isPending} disabled={!form.formState.isDirty}>
              {mutation.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
      </Card>

      <LogoPanel settings={query.data} />
    </div>
  );
}

/**
 * Logo upload. The file is validated in the browser for immediate feedback and
 * again on the server, which is what actually decides whether it is stored.
 */
function LogoPanel({ settings }: { settings: BusinessSettings }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const onSettled = (updated: BusinessSettings) => {
    queryClient.setQueryData(businessQueryKey, updated);
    if (inputRef.current) inputRef.current.value = '';
  };

  const upload = useMutation({
    mutationFn: uploadBusinessLogo,
    onSuccess: onSettled,
    onError: (uploadError: Error) => setError(uploadError.message),
  });

  const remove = useMutation({
    mutationFn: removeBusinessLogo,
    onSuccess: onSettled,
    onError: (removeError: Error) => setError(removeError.message),
  });

  const busy = upload.isPending || remove.isPending;

  const handleFile = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setError('The logo must be smaller than 2 MB.');
      return;
    }
    upload.mutate(file);
  };

  return (
    <Card>
      <CardHeader title="Business logo" description="Appears on printed and downloaded invoices." />
      <CardBody className="space-y-4">
        <div className="grid grid-cols-1 h-40 place-items-center gap-2 rounded-md border border-dashed border-input bg-muted/40">
          {/* The preview always shows what will actually print: the uploaded
              logo when there is one, and otherwise the logo that ships with the
              system — which is what the document renderer falls back to. An
              empty box would leave a shopkeeper guessing whether their invoices
              go out blank. */}
          <img
            src={settings.logoPath ?? defaultLogo}
            alt={`${settings.name} logo`}
            className="max-h-28 max-w-full object-contain"
            onError={(event) => {
              // The stored logo is gone from the server: show the shipped one instead.
              if (event.currentTarget.src !== new URL(defaultLogo, window.location.href).href) event.currentTarget.src = defaultLogo;
            }}
          />
          {!settings.logoPath && (
            <p className="px-4 text-center text-caption text-ink-subtle">
              {settings.uploadsEnabled
                ? 'The logo supplied with the system. Upload your own to replace it.'
                : 'The logo supplied with the system.'}
            </p>
          )}
        </div>

        {settings.uploadsEnabled && (
          <input
            ref={inputRef}
            type="file"
            accept={LOGO_TYPES.join(',')}
            className="sr-only"
            onChange={(event) => handleFile(event.target.files?.[0])}
          />
        )}

        {error && <FormAlert>{error}</FormAlert>}

        {/* Hidden rather than disabled when the deployment cannot keep a file.
            A disabled control invites the question "why?"; an explanation with
            no control answers it. Invoices still carry a logo — the one that
            ships with the system — so nothing is missing from the documents. */}
        {!settings.uploadsEnabled ? (
          <p className="text-caption text-ink-subtle">
            This deployment does not store uploaded files, so the logo cannot be changed here. Invoices and
            challans print the logo supplied with the system.
          </p>
        ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={upload.isPending}
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <ImageUp aria-hidden className="h-4 w-4" />
            {settings.logoPath ? 'Replace logo' : 'Upload logo'}
          </Button>
          {settings.logoPath && (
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
        )}

        {settings.uploadsEnabled && (
          <p className="text-xs text-muted-foreground">PNG, JPEG or WebP · maximum 2 MB.</p>
        )}
      </CardBody>
    </Card>
  );
}

/**
 * The letterhead's contact numbers.
 *
 * A shop typically prints more than one line — the shop, the owner's mobile,
 * accounts — so this is a list rather than a single field. Each row carries an
 * optional name, which exists to tell the rows apart *here*; the invoice prints
 * the numbers alone, so a name can never crowd the letterhead.
 *
 * `useFieldArray` owns the row identity: keying rows by array index makes React
 * reuse the wrong input when a row is removed from the middle, which shows up as
 * a number appearing to jump to a different row.
 */
function PhoneList({ form }: { form: UseFormReturn<BusinessFormValues> }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'phones' });
  const atLimit = fields.length >= PHONE_LIMIT;

  return (
    <div className="grid grid-cols-1 gap-2 md:col-span-2">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium text-foreground">Phone numbers</p>
        <p className="text-caption text-ink-muted">
          {fields.length} of {PHONE_LIMIT} · printed on every invoice
        </p>
      </div>

      {fields.length === 0 && (
        <p className="text-caption text-ink-muted">
          No numbers yet. The letterhead prints the address alone until one is added.
        </p>
      )}

      <ul className="grid grid-cols-1 gap-2">
        {fields.map((field, index) => {
          const numberError = form.formState.errors.phones?.[index]?.number?.message;

          return (
            <li key={field.id} className="grid grid-cols-1 gap-1">
              <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
                <Input
                  aria-label={`Phone ${index + 1} name`}
                  placeholder="Name (optional)"
                  className="h-10 w-full sm:h-9 sm:w-40"
                  {...form.register(`phones.${index}.label`)}
                />
                <Input
                  aria-label={`Phone ${index + 1} number`}
                  type="tel"
                  placeholder="+92 300 1234567"
                  aria-invalid={numberError ? true : undefined}
                  className="h-10 min-w-0 flex-1 sm:h-9"
                  {...form.register(`phones.${index}.number`)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove phone ${index + 1}`}
                  className="h-10 w-10 shrink-0 p-0 sm:h-9 sm:w-9"
                  onClick={() => remove(index)}
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </Button>
              </div>
              {numberError && <p className="text-caption text-destructive">{numberError}</p>}
            </li>
          );
        })}
      </ul>

      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={atLimit}
          onClick={() => append({ label: '', number: '' })}
        >
          <Plus aria-hidden className="h-4 w-4" />
          Add number
        </Button>
        {atLimit && (
          <span className="ml-3 text-caption text-ink-muted">
            The letterhead holds {PHONE_LIMIT} numbers. Remove one to add another.
          </span>
        )}
      </div>
    </div>
  );
}
