import { Controller } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banknote } from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { SaveBar } from '@/components/ui/save-bar';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { activeCustomerTypesQueryKey, fetchActiveCustomerTypes } from '@/features/customer-types/customer-types.api';
import { DAY_AND_CASH_FIELDS } from './business-form-values';
import { useBusinessSection } from './use-business-section';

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

/** Day, stock and cash: where a business day starts, the starting choices, and where cash in hand starts. */
export function DayAndCashSection() {
  const { query, form, saveState, formError, submit, discard } = useBusinessSection(DAY_AND_CASH_FIELDS);

  // Only active types can be chosen as the default; the server enforces the same
  // rule and refuses to deactivate whichever type is currently selected here.
  const customerTypes = useQuery({
    queryKey: activeCustomerTypesQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerTypes(signal),
    staleTime: 5 * 60_000,
  });

  if (query.isPending) return <LoadingState label="Loading business settings…" />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;

  const { errors } = form.formState;

  return (
    <Card>
      <CardHeader
        icon={Banknote}
        tint="emerald"
        title="Day, stock and cash"
        description="When the business day starts, when stock counts as low, and where the cash figure starts."
      />
      <form noValidate onSubmit={submit}>
        <CardBody className="grid gap-6">
          <Field
            layout="row"
            label="Time zone"
            required
            description="Decides where a reporting day starts, so today's sales cover the right hours."
            error={errors.timezone?.message}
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
            layout="row"
            label="Default payment method"
            required
            error={errors.defaultPaymentMethod?.message}
          >
            {(controlProps) => <Input {...controlProps} placeholder="Cash" {...form.register('defaultPaymentMethod')} />}
          </Field>

          <Field
            layout="row"
            label="Default customer type"
            description="Pre-selected when recording a new customer. Optional."
            error={errors.defaultCustomerTypeId?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} disabled={customerTypes.isPending} {...form.register('defaultCustomerTypeId')}>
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
            layout="row"
            label="Low stock threshold"
            required
            description="Fallback used when a product has no minimum stock of its own."
            error={errors.lowStockThreshold?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="number" min={0} step="0.001" {...form.register('lowStockThreshold')} />
            )}
          </Field>

          <div className="grid gap-1 border-t border-line-subtle pt-6">
            <h3 className="text-sm font-semibold text-ink">Cash in hand</h3>
            <p className="text-caption text-ink-muted">
              Where the cash figure starts. Everything after it is added up from the receipts, supplier payments and
              expenses recorded in the system.
            </p>
          </div>

          <Field
            layout="row"
            label="Opening cash balance"
            description="Cash counted in the drawer on the day below. Leave it at 0 if the shop started from nothing."
            error={errors.openingCashBalance?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('openingCashBalance')} />
            )}
          </Field>

          <Field
            layout="row"
            label="Counted on"
            description="Cash recorded before this day is left out, so the count is not added twice. Blank counts everything on record."
            error={errors.openingCashDate?.message}
          >
            {(controlProps) => (
              <Controller
                control={form.control}
                name="openingCashDate"
                render={({ field }) => (
                  <DatePicker
                    {...controlProps}
                    ref={field.ref}
                    name={field.name}
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    clearable
                  />
                )}
              />
            )}
          </Field>

          <p className="text-caption text-ink-muted">
            Which methods reach the drawer is decided per method in{' '}
            <Link to="/settings/payment-methods" className="font-semibold text-accent hover:underline">
              Payment methods
            </Link>
            . A bank transfer or a cheque is money received, but not cash in hand.
          </p>

          {formError && <FormAlert>{formError}</FormAlert>}
        </CardBody>
        <SaveBar state={saveState} onDiscard={discard} />
      </form>
    </Card>
  );
}
