import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, FormAlert, Input, Textarea } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { sendWhatsAppMessage } from './whatsapp.api';

const MAX_LENGTH = 1000;

const formSchema = z.object({
  phone: z.string().trim().min(1, 'Enter the customer’s phone number.').max(30, 'That phone number is too long.'),
  body: z
    .string()
    .trim()
    .min(1, 'Write a message to send.')
    .max(MAX_LENGTH, `Keep the message under ${MAX_LENGTH} characters.`),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['phone', 'body'] as const;

/**
 * Send a plain message to one number.
 *
 * The message is queued, not sent from this request: the sender works through the
 * queue at a human pace and only inside the sending window, so "Queued" is the
 * honest answer and the delivery log below shows when it actually goes.
 */
export function SendMessageCard() {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [queuedTo, setQueuedTo] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { phone: '', body: '' },
  });
  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => sendWhatsAppMessage(values),
    onSuccess: async (message) => {
      setQueuedTo(message.phone);
      form.reset();
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'messages'] });
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'summary'] });
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const length = (useWatch({ control: form.control, name: 'body' }) ?? '').length;

  return (
    <Card>
      <CardHeader
        title="Send a message"
        description="To any customer’s number. It joins the queue and goes out within the sending hours."
      />
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          setQueuedTo(null);
          mutation.mutate(values);
        })}
      >
        {/* The number and the message side by side where there is room, so the log stays in view below. */}
        <CardBody className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <Field
            label="Phone number"
            required
            description="A mobile number, as you would dial it — 0300 1234567."
            error={form.formState.errors.phone?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="tel" inputMode="tel" autoComplete="off" {...form.register('phone')} />
            )}
          </Field>

          <Field
            label="Message"
            required
            description={`${length} / ${MAX_LENGTH}`}
            error={form.formState.errors.body?.message}
          >
            {(controlProps) => <Textarea {...controlProps} rows={3} {...form.register('body')} />}
          </Field>

          {formError && (
            <div className="lg:col-span-2">
              <FormAlert>{formError}</FormAlert>
            </div>
          )}
          {queuedTo && (
            <Callout tone="success" role="status" className="lg:col-span-2">
              Queued for {queuedTo}. You can follow it in the log below.
            </Callout>
          )}
        </CardBody>

        <div className="flex justify-end border-t border-border px-5 py-4">
          <Button type="submit" loading={mutation.isPending}>
            <Send aria-hidden className="h-4 w-4" />
            {mutation.isPending ? 'Queuing…' : 'Send message'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
