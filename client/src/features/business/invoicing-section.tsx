import { Printer } from 'lucide-react';
import { useWatch } from 'react-hook-form';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input, Select, SettingRow, Textarea } from '@/components/ui/field';
import { SaveBar } from '@/components/ui/save-bar';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { INVOICING_FIELDS } from './business-form-values';
import { useBusinessSection } from './use-business-section';

/** Invoices and printing: how invoice numbers are made, the currency, and what prints under the items. */
export function InvoicingSection() {
  const { query, form, saveState, formError, submit, discard } = useBusinessSection(INVOICING_FIELDS);
  const slipPaper = useWatch({ control: form.control, name: 'slipPaper' });

  if (query.isPending) return <LoadingState label="Loading business settings…" />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;

  const { errors } = form.formState;

  return (
    <Card>
      <CardHeader
        icon={Printer}
        tint="emerald"
        title="Invoices and printing"
        description="Invoice numbers, currency and what prints under the items."
      />
      <form noValidate onSubmit={submit}>
        <CardBody className="grid gap-6">
          <Field
            layout="row"
            label="Invoice prefix"
            required
            description="Prepended to generated invoice numbers, e.g. NT-000001."
            error={errors.invoicePrefix?.message}
          >
            {(controlProps) => <Input {...controlProps} placeholder="NT-" {...form.register('invoicePrefix')} />}
          </Field>

          <Field
            layout="row"
            label="Currency"
            required
            description="Shown against every amount in the app."
            error={errors.currency?.message}
          >
            {(controlProps) => <Input {...controlProps} placeholder="PKR" {...form.register('currency')} />}
          </Field>

          <Field
            layout="row"
            label="Invoice note"
            description="Printed beneath the items on every invoice, e.g. “check the stock on the spot”. Leave blank to print none."
            error={errors.invoiceNote?.message}
          >
            {(controlProps) => <Textarea {...controlProps} dir="auto" rows={2} maxLength={300} {...form.register('invoiceNote')} />}
          </Field>

          {/* A checkbox with its explanation rather than a Field: the box and
              its consequence belong together, on the control's side. */}
          <SettingRow title="Item codes" description="Whether each line shows its product code.">
            <label className="flex items-start gap-2.5 text-sm font-medium">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary"
                {...form.register('invoiceShowSku')}
              />
              <span>
                Print SKUs on invoices
                <span className="block text-xs font-normal text-muted-foreground">
                  Shows each line&rsquo;s product code beneath its name. Turning it off changes the printed invoice
                  only &mdash; the code stays on the record.
                </span>
              </span>
            </label>
          </SettingRow>

          <Field
            layout="row"
            label="Thermal printer"
            description="The roll in the counter's receipt printer. With one set, invoices also print as a slip."
            error={errors.slipPaper?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} {...form.register('slipPaper')}>
                <option value="OFF">Off: print A4 invoices only</option>
                <option value="MM80">80 mm roll</option>
                <option value="MM58">58 mm roll</option>
              </Select>
            )}
          </Field>

          <SettingRow title="After a sale" description="What happens once a sale is saved at the counter.">
            <label className="flex items-start gap-2.5 text-sm font-medium">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary disabled:opacity-50"
                disabled={slipPaper === 'OFF'}
                {...form.register('slipAfterSale')}
              />
              <span>
                Open the slip after each sale
                <span className="block text-xs font-normal text-muted-foreground">
                  The sale's slip opens ready to print, one click away. Needs a thermal printer set above.
                </span>
              </span>
            </label>
          </SettingRow>

          <SettingRow title="Barcode scanner" description="For a counter with a scanner plugged in.">
            <label className="flex items-start gap-2.5 text-sm font-medium">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary"
                {...form.register('barcodeScanner')}
              />
              <span>
                Show a scan box on New sale
                <span className="block text-xs font-normal text-muted-foreground">
                  Scanning a product&rsquo;s barcode adds it to the sale, in the unit that barcode belongs to;
                  scanning it again adds one more. Off keeps New sale as it is.
                </span>
              </span>
            </label>
          </SettingRow>

          {formError && <FormAlert>{formError}</FormAlert>}
        </CardBody>
        <SaveBar state={saveState} onDiscard={discard} />
      </form>
    </Card>
  );
}
