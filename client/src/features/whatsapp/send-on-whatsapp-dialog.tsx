import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input, Textarea } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import type { QueuedMessage } from './whatsapp.api';

const MAX_LENGTH = 1000;

const formSchema = z.object({
  phone: z.string().trim().max(30, 'That phone number is too long.'),
  body: z.string().trim().max(MAX_LENGTH, `Keep the message under ${MAX_LENGTH} characters.`),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['phone', 'body'] as const;

export interface SendOnWhatsAppDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  /** Who it is for, shown so the person can see they have the right customer. */
  recipientName: string;
  /** The number on file. Empty when the customer has none, in which case one must be typed. */
  defaultPhone: string | null;
  /** Wording of the confirm button, e.g. "Send invoice". */
  confirmLabel: string;
  /**
   * Set to show a message box, for a typed message. Leave out for a document or a
   * reminder, whose wording the system supplies.
   */
  textLabel?: string;
  /** Queues it, to the number as it stands in the box — the one on file unless it was changed. */
  send: (values: { phone: string; body: string }) => Promise<QueuedMessage>;
}

/**
 * One confirm-and-send dialog for everything that goes out on WhatsApp from a screen.
 *
 * It exists so the person sees, before anything is queued, *who* it is going to and
 * *on which number* — the number is prefilled from the customer and can be changed
 * for this one send. Afterwards it says plainly that the message is queued rather
 * than sent: it goes out at a measured pace within the sending hours, and the
 * delivery log in Settings is where to watch it.
 */
export function SendOnWhatsAppDialog(props: SendOnWhatsAppDialogProps) {
  // Mounted only while open, so every opening starts from clean state — the number
  // back to the one on file, no leftover text, no old result.
  return props.open ? <SendOnWhatsAppDialogBody {...props} /> : null;
}

function SendOnWhatsAppDialogBody({
  open,
  onClose,
  title,
  description,
  recipientName,
  defaultPhone,
  confirmLabel,
  textLabel,
  send,
}: SendOnWhatsAppDialogProps) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<QueuedMessage | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(
      formSchema.superRefine((values, context) => {
        if (textLabel && values.body === '') {
          context.addIssue({ code: 'custom', path: ['body'], message: 'Write a message to send.' });
        }
        if (!defaultPhone && values.phone === '') {
          context.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a phone number to send to.' });
        }
      }),
    ),
    defaultValues: { phone: defaultPhone ?? '', body: '' },
  });

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => send({ phone: values.phone, body: values.body }),
    onSuccess: async (queued) => {
      setResult(queued);
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'messages'] });
      await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'summary'] });
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <Dialog open={open} onClose={onClose} size="sm" title={title} description={description}>
      {result ? (
        <>
          <div className="grid grid-cols-1 gap-4 p-5">
            <Callout tone="success" size="md" role="status">
              {result.alreadyQueued
                ? `This is already waiting to be sent to ${result.phone}, so it was not queued again.`
                : `Queued for ${result.recipientName ?? recipientName} on ${result.phone}.`}
            </Callout>
            <p className="text-sm text-muted-foreground">
              It goes out shortly, within the sending hours. Follow it in the delivery log under Settings → WhatsApp.
            </p>
          </div>
          <div className="flex justify-end border-t border-border bg-card px-5 py-4">
            <Button onClick={onClose}>Done</Button>
          </div>
        </>
      ) : (
        <form
          noValidate
          onSubmit={form.handleSubmit((values) => {
            setFormError(null);
            mutation.mutate(values);
          })}
        >
          <div className="grid grid-cols-1 gap-5 p-5">
            <p className="text-sm">
              To <span className="font-semibold">{recipientName}</span>
            </p>

            <Field
              label="WhatsApp number"
              required={!defaultPhone}
              description={
                defaultPhone
                  ? 'The number on file. Change it to send to a different one this time.'
                  : 'This customer has no number on file.'
              }
              error={form.formState.errors.phone?.message}
            >
              {(controlProps) => (
                <Input {...controlProps} type="tel" inputMode="tel" autoComplete="off" {...form.register('phone')} />
              )}
            </Field>

            {textLabel && (
              <Field label={textLabel} required error={form.formState.errors.body?.message}>
                {(controlProps) => <Textarea {...controlProps} rows={4} {...form.register('body')} />}
              </Field>
            )}

            {formError && <FormAlert>{formError}</FormAlert>}
          </div>

          <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
            <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              <MessageCircle aria-hidden className="h-4 w-4" />
              {mutation.isPending ? 'Queuing…' : confirmLabel}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
