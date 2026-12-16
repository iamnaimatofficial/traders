import { useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { Combobox } from '@/components/ui/combobox';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import type { NewCustomerDraft, OrderDraft } from './cart';
import { startingArea } from './starting-area';
import type { AreaChoice } from './starting-area';

/**
 * Who the order is for, in one row. A new shop's details are typed in a sheet of
 * their own, so they do not push the products off a phone's screen.
 */
export function OrderCustomer({
  draft,
  options,
  areas,
  needsArea,
  onChange,
}: {
  draft: OrderDraft;
  options: ComboboxOption[];
  areas: AreaChoice[];
  needsArea: boolean;
  onChange: (patch: Partial<OrderDraft>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { newCustomer } = draft;

  const start = (name: string) => {
    // The round they walk today, or the only one they have; theirs to change.
    const areaId = startingArea(areas, needsArea);
    onChange({ customerId: '', customerName: '', newCustomer: { name, phone: '', address: '', areaId } });
    setEditing(true);
  };
  const edit = (patch: Partial<NewCustomerDraft>) => {
    if (newCustomer) onChange({ newCustomer: { ...newCustomer, ...patch } });
  };
  const finish = () => {
    setEditing(false);
    // Opened and left empty: it was a mistake, not a shop with no name.
    if (newCustomer && ![newCustomer.name, newCustomer.phone, newCustomer.address].some((value) => value.trim())) {
      onChange({ newCustomer: null });
    }
  };

  if (!newCustomer) {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <Field label="Customer" required labelHidden className="min-w-0 flex-1">
          {(control) => (
            <Combobox
              {...control}
              value={draft.customerId}
              options={options}
              placeholder="Choose a customer"
              allowClear
              onChange={(customerId) =>
                onChange({ customerId, customerName: options.find((option) => option.value === customerId)?.label ?? '' })
              }
              quickAdd={{ label: 'New customer', onSelect: start }}
            />
          )}
        </Field>
        <Button variant="info" className="shrink-0 px-3" aria-label="+ New customer" onClick={() => start('')}>
          + New
        </Button>
      </div>
    );
  }

  const details = [newCustomer.phone, areas.find((area) => area.id === newCustomer.areaId)?.name].filter(Boolean);

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 rounded-lg border border-line bg-surface py-1.5 pl-3 pr-1.5">
        <Badge tone="warning">New</Badge>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-sm font-semibold text-ink">{newCustomer.name || 'Name not entered'}</p>
          <p className="truncate text-caption text-ink-muted">{details.join(' · ') || 'New customer'}</p>
        </div>
        <Button size="sm" variant="info" aria-label="Edit new customer" onClick={() => setEditing(true)}>
          <Pencil aria-hidden className="h-4 w-4" />
          Edit
        </Button>
        <Button size="sm" variant="ghost" aria-label="Choose an existing customer" onClick={() => onChange({ newCustomer: null })}>
          <X aria-hidden className="h-4 w-4" />
        </Button>
      </div>

      <Dialog
        open={editing}
        onClose={finish}
        title="New customer"
        size="sm"
        footer={
          <Button className="w-full" onClick={finish}>
            Done
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-3 px-5 py-4">
          <Field label="Shop or customer name" required>
            {(control) => (
              <Input {...control} autoComplete="off" value={newCustomer.name} onChange={(event) => edit({ name: event.target.value })} />
            )}
          </Field>
          <Field label="Phone">
            {(control) => (
              <Input {...control} type="tel" autoComplete="off" value={newCustomer.phone} onChange={(event) => edit({ phone: event.target.value })} />
            )}
          </Field>
          <Field label="Area" required={needsArea}>
            {(control) => (
              <Select {...control} value={newCustomer.areaId} onChange={(event) => edit({ areaId: event.target.value })}>
                <option value="">{needsArea ? 'Choose an area' : 'No area'}</option>
                {areas.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Address">
            {(control) => (
              <Textarea {...control} rows={2} className="min-h-16" value={newCustomer.address} onChange={(event) => edit({ address: event.target.value })} />
            )}
          </Field>
        </div>
      </Dialog>
    </>
  );
}
