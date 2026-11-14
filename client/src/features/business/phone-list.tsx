import { useId } from 'react';
import { useFieldArray } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, SettingRow } from '@/components/ui/field';
import { PHONE_LIMIT } from './business.schema';
import type { DetailsValues } from './business-form-values';

/**
 * The letterhead's contact numbers, as one row of the Business details form.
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
export function PhoneList({ form }: { form: UseFormReturn<DetailsValues> }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'phones' });
  const headingId = useId();
  const atLimit = fields.length >= PHONE_LIMIT;

  return (
    <SettingRow
      title="Phone numbers"
      titleId={headingId}
      description={`Up to ${PHONE_LIMIT}. Each one prints on every invoice.`}
    >
      {fields.length === 0 && (
        <p className="text-caption text-ink-muted">
          No numbers yet. The letterhead prints the address alone until one is added.
        </p>
      )}

      <ul aria-labelledby={headingId} className="grid grid-cols-1 gap-2">
        {fields.map((field, index) => {
          const numberError = form.formState.errors.phones?.[index]?.number?.message;

          return (
            <li key={field.id} className="grid grid-cols-1 gap-1">
              <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
                <Input
                  aria-label={`Phone ${index + 1} name`}
                  placeholder="Name (optional)"
                  className="h-10 w-full sm:h-9 sm:w-36"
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

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="secondary" size="sm" disabled={atLimit} onClick={() => append({ label: '', number: '' })}>
          <Plus aria-hidden className="h-4 w-4" />
          Add number
        </Button>
        <span className="text-caption text-ink-muted">
          {atLimit
            ? `The letterhead holds ${PHONE_LIMIT} numbers. Remove one to add another.`
            : `${fields.length} of ${PHONE_LIMIT} numbers used`}
        </span>
      </div>
    </SettingRow>
  );
}
