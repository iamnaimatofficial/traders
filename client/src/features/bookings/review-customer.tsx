import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Callout } from '@/components/ui/callout';
import { Combobox } from '@/components/ui/combobox';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Field } from '@/components/ui/field';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { CustomerFormDialog } from '@/features/customers/customer-form-dialog';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from '@/features/invoices/customer-options';
import type { BookingDetail } from './bookings.api';

/** The last ten digits, which are the same in 0321…, 92321… and +92 321…. */
const digits = (phone: string | null) => (phone ?? '').replace(/\D/g, '').slice(-10);

/**
 * Who the order is for.
 *
 * A shop the booker does not yet have on file arrives as their notes about it;
 * it must be opened as a customer, or matched to one, before the order can
 * become a sale.
 */
export function ReviewCustomer({
  booking,
  customerId,
  onChoose,
  onRegistered,
}: {
  booking: BookingDetail;
  customerId: string;
  /** A customer picked on this screen; saved with the other changes. */
  onChoose: (id: string) => void;
  /** A customer opened from this screen; recorded on the order at once. */
  onRegistered: (id: string) => void;
}) {
  const { can } = useSession();
  const [registering, setRegistering] = useState(false);
  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
  });

  const options = useMemo<ComboboxOption[]>(() => {
    const list: ComboboxOption[] = (customers.data ?? []).map((customer) => ({
      value: customer.id,
      label: customer.name,
      description: [customer.phone, customer.address].filter(Boolean).join(' · ') || undefined,
    }));
    // One switched off since the order was taken still has to show by name.
    if (booking.customerId && !list.some((option) => option.value === booking.customerId)) {
      list.push({ value: booking.customerId, label: booking.customerName });
    }
    return list;
  }, [customers.data, booking.customerId, booking.customerName]);

  const asked = booking.newCustomer;
  const samePhone =
    asked && digits(asked.phone).length >= 7
      ? customers.data?.find((customer) => digits(customer.phone) === digits(asked.phone))
      : undefined;
  const unregistered = customerId === '';

  return (
    <Card className="grid grid-cols-1 gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-h3">Customer</h2>
        {unregistered && <Badge tone="warning">New customer</Badge>}
      </div>

      {unregistered && asked && (
        <>
          {/* An online order says all this in its own card. */}
          {!booking.online && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm">
              <dt className="text-ink-muted">Name</dt>
              <dd className="font-semibold">{asked.name}</dd>
              <dt className="text-ink-muted">Phone</dt>
              <dd>{asked.phone ?? '—'}</dd>
              <dt className="text-ink-muted">Area</dt>
              <dd>{asked.areaName ?? '—'}</dd>
              <dt className="text-ink-muted">Address</dt>
              <dd>{asked.address ?? '—'}</dd>
            </dl>
          )}
          {samePhone && (
            <Callout tone="warning">
              {samePhone.name} already has this phone number.{' '}
              <button type="button" className="font-semibold underline" onClick={() => onChoose(samePhone.id)}>
                Use this customer
              </button>
            </Callout>
          )}
          {can(PERMISSIONS.CUSTOMERS_MANAGE) && (
            <Button className="justify-self-start" onClick={() => setRegistering(true)}>
              Register customer
            </Button>
          )}
        </>
      )}

      <Field label={unregistered ? 'Or this is an existing customer' : 'Customer for this order'}>
        {(control) => (
          <Combobox {...control} value={customerId} options={options} placeholder="Search customers" onChange={onChoose} />
        )}
      </Field>

      {!booking.customerActive && customerId === booking.customerId && (
        <Callout tone="warning">This customer is marked inactive.</Callout>
      )}

      {registering && asked && (
        <CustomerFormDialog
          open
          onClose={() => setRegistering(false)}
          customer={null}
          defaultName={asked.name}
          defaults={{ phone: asked.phone, address: asked.address, areaId: asked.areaId }}
          onCreated={(created) => onRegistered(created.id)}
        />
      )}
    </Card>
  );
}
