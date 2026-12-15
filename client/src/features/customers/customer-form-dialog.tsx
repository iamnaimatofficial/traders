import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { blankToNull, moneyInput, optionalTextInput, requiredSelect, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { activeCustomerTypesQueryKey, fetchActiveCustomerTypes } from '@/features/customer-types/customer-types.api';
import {
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
} from '@/features/recovery/recovery.api';
import { useWhatsAppAvailable } from '@/features/whatsapp/use-whatsapp-available';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { createCustomer, updateCustomer } from './customers.api';
import type { Customer } from './customers.api';

/**
 * Create/edit dialog for a customer.
 *
 * The opening balance appears only when creating. It is written as a ledger
 * transaction at that moment, so editing it afterwards would leave the record
 * and its history disagreeing; a correction belongs in an adjustment entry once
 * payments exist.
 */
const customerFormSchema = z.object({
  name: requiredText('Customer name'),
  phone: optionalTextInput('Phone number', 50),
  address: optionalTextInput('Address', 500),
  typeId: requiredSelect('customer type'),
  /** Empty means "no round covers this customer"; the server stores null. */
  areaId: z.string(),
  openingBalance: moneyInput('Opening balance'),
  creditLimit: moneyInput('Credit limit'),
  notes: optionalTextInput('Notes', 1000),
  /** How messages address them, "Ahmed bhai"; blank means their name. */
  addressAs: optionalTextInput('Bulane ka naam', 60),
  active: z.boolean(),
  whatsappOptOut: z.boolean(),
});

type CustomerFormValues = z.infer<typeof customerFormSchema>;

const FIELDS = [
  'name',
  'phone',
  'address',
  'typeId',
  'areaId',
  'openingBalance',
  'creditLimit',
  'notes',
  'addressAs',
  'active',
  'whatsappOptOut',
] as const;

const emptyValues: CustomerFormValues = {
  name: '',
  phone: '',
  address: '',
  typeId: '',
  areaId: '',
  openingBalance: '',
  creditLimit: '',
  notes: '',
  addressAs: '',
  active: true,
  whatsappOptOut: false,
};

export function CustomerFormDialog({
  open,
  onClose,
  customer,
  defaultName,
  defaults,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  customer: Customer | null;
  /** Prefills the name when opened from a search that found nothing. */
  defaultName?: string;
  /** Prefills a new customer from details already taken, such as those on a booked order. */
  defaults?: { phone?: string | null; address?: string | null; areaId?: string | null };
  /**
   * Called with the newly created customer, for a caller that opened this to
   * fill a field it is in the middle of — the sale screen selects it rather
   * than making the user find it again in a list they just failed to find it in.
   */
  onCreated?: (created: Customer) => void;
}) {
  const isEdit = customer !== null;
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const customerTypes = useQuery({
    queryKey: activeCustomerTypesQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerTypes(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const whatsappAvailable = useWhatsAppAvailable();

  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: emptyValues,
  });

  const { reset } = form;
  // Taken apart so a caller passing a fresh object each render does not wipe what is being typed.
  const defaultPhone = defaults?.phone ?? '';
  const defaultAddress = defaults?.address ?? '';
  const defaultAreaId = defaults?.areaId ?? '';
  useEffect(() => {
    if (!open) return;
    reset(
      customer
        ? {
            name: customer.name,
            phone: customer.phone ?? '',
            address: customer.address ?? '',
            typeId: customer.typeId,
            areaId: customer.areaId ?? '',
            openingBalance: customer.openingBalance,
            creditLimit: customer.creditLimit ?? '',
            notes: customer.notes ?? '',
            addressAs: customer.addressAs ?? '',
            active: customer.active,
            whatsappOptOut: customer.whatsappOptOut ?? false,
          }
        : {
            ...emptyValues,
            name: defaultName ?? '',
            phone: defaultPhone,
            address: defaultAddress,
            areaId: defaultAreaId,
          },
    );
  }, [open, customer, defaultName, defaultPhone, defaultAddress, defaultAreaId, reset]);

  // A new customer starts on the type the business has chosen as its usual one
  // (Settings → Business), or the first active type when none is set, so the most
  // common case needs no click. Applied once the types have loaded, and only to a
  // blank field: a type the person already chose is never overwritten.
  const activeTypes = customerTypes.data;
  const defaultTypeId = business.data?.defaultCustomerTypeId;
  const { getValues, setValue } = form;
  useEffect(() => {
    if (!open || customer || !activeTypes || activeTypes.length === 0) return;
    if (getValues('typeId') !== '') return;
    const preferred = activeTypes.find((type) => type.id === defaultTypeId) ?? activeTypes[0];
    if (preferred) setValue('typeId', preferred.id);
  }, [open, customer, activeTypes, defaultTypeId, getValues, setValue]);

  // A prefilled area cannot show until its option exists; put it back once the areas arrive.
  const areaList = areas.data;
  useEffect(() => {
    if (!open || customer || !defaultAreaId || !areaList) return;
    setValue('areaId', getValues('areaId'));
  }, [open, customer, defaultAreaId, areaList, getValues, setValue]);

  const applyServerErrors = useServerErrors<CustomerFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: CustomerFormValues) => {
      if (!customer) {
        return createCustomer({
          name: values.name,
          phone: blankToNull(values.phone),
          address: blankToNull(values.address),
          typeId: values.typeId,
          areaId: values.areaId === '' ? null : values.areaId,
          openingBalance: values.openingBalance.trim() === '' ? '0' : values.openingBalance.trim(),
          creditLimit: blankToNull(values.creditLimit),
          notes: blankToNull(values.notes),
          addressAs: blankToNull(values.addressAs),
          active: values.active,
          // Only said when it is true, so a customer saved without the option looks
          // exactly as it always did.
          ...(values.whatsappOptOut ? { whatsappOptOut: true } : {}),
        });
      }

      // Only changed fields are sent, so an untouched value is never rewritten.
      return updateCustomer(customer.id, {
        ...(values.name === customer.name ? {} : { name: values.name }),
        ...(blankToNull(values.phone) === customer.phone ? {} : { phone: blankToNull(values.phone) }),
        ...(blankToNull(values.address) === customer.address ? {} : { address: blankToNull(values.address) }),
        ...(values.typeId === customer.typeId ? {} : { typeId: values.typeId }),
        // `?? null` so a record without the field behaves like one with no
        // area, rather than diffing `null` against `undefined` and sending a
        // change the user never made.
        ...((values.areaId === '' ? null : values.areaId) === (customer.areaId ?? null)
          ? {}
          : { areaId: values.areaId === '' ? null : values.areaId }),
        ...(blankToNull(values.creditLimit) === customer.creditLimit
          ? {}
          : { creditLimit: blankToNull(values.creditLimit) }),
        ...(blankToNull(values.notes) === customer.notes ? {} : { notes: blankToNull(values.notes) }),
        // `?? null` for a record that predates the field.
        ...(blankToNull(values.addressAs) === (customer.addressAs ?? null)
          ? {}
          : { addressAs: blankToNull(values.addressAs) }),
        ...(values.active === customer.active ? {} : { active: values.active }),
        ...(values.whatsappOptOut === (customer.whatsappOptOut ?? false) ? {} : { whatsappOptOut: values.whatsappOptOut }),
      });
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['customers'] });
      // Only on create: an edit hands back a record the caller already had.
      if (!customer) onCreated?.(saved);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const types = customerTypes.data ?? [];
  const noTypesAvailable = customerTypes.isSuccess && types.length === 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={customer ? `Edit ${customer.name}` : 'Add customer'}
      description={
        customer
          ? 'The opening balance was recorded when this customer was created and cannot be changed here.'
          : 'The opening balance is recorded as a ledger entry, so enter it carefully — it cannot be edited afterwards.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={customer ? 'Save changes' : 'Create customer'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={(isEdit && !form.formState.isDirty) || noTypesAvailable}
      formError={
        noTypesAvailable
          ? 'No active customer types exist. An administrator must create one in Settings before customers can be added.'
          : formError
      }
    >
      <Field label="Customer name" required error={form.formState.errors.name?.message}>
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('name')} />}
      </Field>

      <Field label="Customer type" required error={form.formState.errors.typeId?.message}>
        {(controlProps) => (
          <Select {...controlProps} disabled={customerTypes.isPending} {...form.register('typeId')}>
            <option value="">{customerTypes.isPending ? 'Loading…' : 'Select a type'}</option>
            {types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
            {/* An inactive type stays selectable on a customer that already has it. */}
            {customer && !types.some((type) => type.id === customer.typeId) && (
              <option value={customer.typeId}>{customer.type.name} (inactive)</option>
            )}
          </Select>
        )}
      </Field>

      <Field label="Phone" error={form.formState.errors.phone?.message}>
        {(controlProps) => <Input {...controlProps} type="tel" autoComplete="off" {...form.register('phone')} />}
      </Field>

      <Field
        label="Bulane ka naam (messages mein)"
        description="e.g. Ahmed bhai. Reminders and thank-you messages call them this. Optional."
        error={form.formState.errors.addressAs?.message}
      >
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('addressAs')} />}
      </Field>

      <Field
        label="Recovery area"
        description="The round a collector walks to reach this customer. Optional."
        error={form.formState.errors.areaId?.message}
      >
        {(controlProps) => (
          <Select {...controlProps} disabled={areas.isPending} {...form.register('areaId')}>
            <option value="">{areas.isPending ? 'Loading…' : 'No area'}</option>
            {(areas.data ?? []).map((area) => (
              <option key={area.id} value={area.id}>
                {area.name} · {ROUTE_DAY_LABELS[area.routeDay]}
              </option>
            ))}
            {/* An inactive area stays selectable on a customer that already has it. */}
            {customer?.area && !(areas.data ?? []).some((area) => area.id === customer.area?.id) && (
              <option value={customer.area.id}>{customer.area.name} (inactive)</option>
            )}
          </Select>
        )}
      </Field>

      <Field
        label="Credit limit"
        description="Recorded for reference. It does not block a sale in this release."
        error={form.formState.errors.creditLimit?.message}
      >
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('creditLimit')} />
        )}
      </Field>

      {!customer && (
        <Field
          label="Opening balance"
          description="Amount this customer already owes. Leave blank for none."
          error={form.formState.errors.openingBalance?.message}
          className="md:col-span-2"
        >
          {(controlProps) => (
            <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('openingBalance')} />
          )}
        </Field>
      )}

      <Field label="Address" error={form.formState.errors.address?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('address')} />}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>

      <ActiveToggle
        register={form.register('active')}
        hint="Inactive customers stay in reports and history but cannot be selected for new sales."
      />

      {/* Shown only where WhatsApp is switched on: on every other copy of the system the
          option would be a promise about something that does not exist. */}
      {whatsappAvailable && (
        <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-input accent-primary"
            {...form.register('whatsappOptOut')}
          />
          Don’t message
          <span className="text-xs font-normal text-muted-foreground">
            No automatic WhatsApp invoices or reminders. Messages sent by hand still go.
          </span>
        </label>
      )}
    </FormDialog>
  );
}
