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
  openingBalance: moneyInput('Opening balance'),
  creditLimit: moneyInput('Credit limit'),
  notes: optionalTextInput('Notes', 1000),
  active: z.boolean(),
});

type CustomerFormValues = z.infer<typeof customerFormSchema>;

const FIELDS = ['name', 'phone', 'address', 'typeId', 'openingBalance', 'creditLimit', 'notes', 'active'] as const;

const emptyValues: CustomerFormValues = {
  name: '',
  phone: '',
  address: '',
  typeId: '',
  openingBalance: '',
  creditLimit: '',
  notes: '',
  active: true,
};

export function CustomerFormDialog({
  open,
  onClose,
  customer,
}: {
  open: boolean;
  onClose: () => void;
  customer: Customer | null;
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

  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: emptyValues,
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    reset(
      customer
        ? {
            name: customer.name,
            phone: customer.phone ?? '',
            address: customer.address ?? '',
            typeId: customer.typeId,
            openingBalance: customer.openingBalance,
            creditLimit: customer.creditLimit ?? '',
            notes: customer.notes ?? '',
            active: customer.active,
          }
        : emptyValues,
    );
  }, [open, customer, reset]);

  const applyServerErrors = useServerErrors<CustomerFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: CustomerFormValues) => {
      if (!customer) {
        return createCustomer({
          name: values.name,
          phone: blankToNull(values.phone),
          address: blankToNull(values.address),
          typeId: values.typeId,
          openingBalance: values.openingBalance.trim() === '' ? '0' : values.openingBalance.trim(),
          creditLimit: blankToNull(values.creditLimit),
          notes: blankToNull(values.notes),
          active: values.active,
        });
      }

      // Only changed fields are sent, so an untouched value is never rewritten.
      return updateCustomer(customer.id, {
        ...(values.name === customer.name ? {} : { name: values.name }),
        ...(blankToNull(values.phone) === customer.phone ? {} : { phone: blankToNull(values.phone) }),
        ...(blankToNull(values.address) === customer.address ? {} : { address: blankToNull(values.address) }),
        ...(values.typeId === customer.typeId ? {} : { typeId: values.typeId }),
        ...(blankToNull(values.creditLimit) === customer.creditLimit ? {} : { creditLimit: blankToNull(values.creditLimit) }),
        ...(blankToNull(values.notes) === customer.notes ? {} : { notes: blankToNull(values.notes) }),
        ...(values.active === customer.active ? {} : { active: values.active }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['customers'] });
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
        label="Credit limit"
        description="Recorded for reference. It does not block a sale in this release."
        error={form.formState.errors.creditLimit?.message}
      >
        {(controlProps) => <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('creditLimit')} />}
      </Field>

      {!customer && (
        <Field
          label="Opening balance"
          description="Amount this customer already owes. Leave blank for none."
          error={form.formState.errors.openingBalance?.message}
          className="sm:col-span-2"
        >
          {(controlProps) => (
            <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('openingBalance')} />
          )}
        </Field>
      )}

      <Field label="Address" error={form.formState.errors.address?.message} className="sm:col-span-2">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('address')} />}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} className="sm:col-span-2">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>

      <ActiveToggle
        register={form.register('active')}
        hint="Inactive customers stay in reports and history but cannot be selected for new sales."
      />
    </FormDialog>
  );
}
