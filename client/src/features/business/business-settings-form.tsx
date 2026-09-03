import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ImageUp, Trash2 } from 'lucide-react';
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
import type { BusinessSettings } from './business.api';
import { businessFormSchema } from './business.schema';
import type { BusinessFormValues } from './business.schema';

const FIELDS = [
  'name',
  'address',
  'phone',
  'invoicePrefix',
  'currency',
  'defaultPaymentMethod',
  'lowStockThreshold',
  'defaultCustomerTypeId',
  'timezone',
  'invoiceNote',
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
    phone: settings.phone ?? '',
    invoicePrefix: settings.invoicePrefix,
    currency: settings.currency,
    timezone: settings.timezone,
    defaultPaymentMethod: settings.defaultPaymentMethod,
    lowStockThreshold: Number(settings.lowStockThreshold),
    defaultCustomerTypeId: settings.defaultCustomerTypeId ?? '',
    invoiceNote: settings.invoiceNote ?? '',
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
      phone: '',
      invoicePrefix: '',
      currency: '',
      timezone: '',
      defaultPaymentMethod: '',
      lowStockThreshold: 0,
      defaultCustomerTypeId: '',
      invoiceNote: '',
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
        phone: values.phone.trim() === '' ? null : values.phone,
        invoicePrefix: values.invoicePrefix,
        currency: values.currency,
        timezone: values.timezone,
        defaultCustomerTypeId: values.defaultCustomerTypeId === '' ? null : values.defaultCustomerTypeId,
        defaultPaymentMethod: values.defaultPaymentMethod,
        lowStockThreshold: values.lowStockThreshold,
        invoiceNote: values.invoiceNote.trim() === '' ? null : values.invoiceNote,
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
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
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
          <CardBody className="grid gap-8">
            <FormSection title="Identity" description="How the business names and describes itself on every document.">
              <Field label="Business name" required error={form.formState.errors.name?.message} span="full">
                {(controlProps) => <Input {...controlProps} autoComplete="organization" {...form.register('name')} />}
              </Field>

              <Field label="Address" error={form.formState.errors.address?.message} span="full">
                {(controlProps) => <Textarea {...controlProps} rows={3} {...form.register('address')} />}
              </Field>

              <Field label="Phone" error={form.formState.errors.phone?.message}>
                {(controlProps) => (
                  <Input {...controlProps} type="tel" autoComplete="tel" {...form.register('phone')} />
                )}
              </Field>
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
        <div className="grid h-40 place-items-center rounded-md border border-dashed border-input bg-muted/40">
          {settings.logoPath ? (
            <img src={settings.logoPath} alt={`${settings.name} logo`} className="max-h-32 max-w-full object-contain" />
          ) : (
            <p className="px-4 text-center text-sm text-muted-foreground">No logo uploaded yet</p>
          )}
        </div>

        <input
          ref={inputRef}
          type="file"
          accept={LOGO_TYPES.join(',')}
          className="sr-only"
          onChange={(event) => handleFile(event.target.files?.[0])}
        />

        {error && <FormAlert>{error}</FormAlert>}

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

        <p className="text-xs text-muted-foreground">PNG, JPEG or WebP · maximum 2 MB.</p>
      </CardBody>
    </Card>
  );
}
