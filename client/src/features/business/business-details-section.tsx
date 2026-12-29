import { useWatch } from 'react-hook-form';
import { Store } from 'lucide-react';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input, Textarea } from '@/components/ui/field';
import { SaveBar } from '@/components/ui/save-bar';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { BusinessCard } from './business-card';
import { DETAILS_FIELDS } from './business-form-values';
import { LogoField } from './logo-field';
import { PhoneList } from './phone-list';
import { useBusinessSection } from './use-business-section';

/**
 * Business details: the letterhead every invoice and document prints.
 *
 * The business card heads the section, and its invoice preview follows the name,
 * address and numbers as they are typed, so the effect of a change is seen before
 * it is saved.
 */
export function BusinessDetailsSection() {
  const { query, form, saveState, formError, submit, discard } = useBusinessSection(DETAILS_FIELDS);
  const [name, address, phones] = useWatch({ control: form.control, name: ['name', 'address', 'phones'] });

  if (query.isPending) return <LoadingState label="Loading business settings…" />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;

  const { errors } = form.formState;

  return (
    <div className="grid gap-5">
      <BusinessCard settings={query.data} live={{ name, address, phones }} />

      <Card>
        <CardHeader
          icon={Store}
          tint="emerald"
          title="Business details"
          description="Printed at the top of every invoice and document, and shown on your online shop."
          meta={<Badge>Customers see this</Badge>}
        />
        <form noValidate onSubmit={submit}>
          <CardBody className="grid gap-6">
            <Field
              layout="row"
              label="Business name"
              required
              description="As it should read on invoices."
              error={errors.name?.message}
            >
              {(controlProps) => <Input {...controlProps} autoComplete="organization" {...form.register('name')} />}
            </Field>

            <Field
              layout="row"
              label="Address"
              description="One or two lines, printed under the name."
              error={errors.address?.message}
            >
              {(controlProps) => <Textarea {...controlProps} rows={3} {...form.register('address')} />}
            </Field>

            <PhoneList form={form} />
            <LogoField settings={query.data} />

            {formError && <FormAlert>{formError}</FormAlert>}
          </CardBody>
          <SaveBar state={saveState} onDiscard={discard} />
        </form>
      </Card>
    </div>
  );
}
