import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { DefaultValues, Path, Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SaveState } from '@/components/ui/save-bar';
import { useServerErrors } from '@/lib/use-server-errors';
import { businessQueryKey, fetchBusiness, updateBusiness } from './business.api';
import type { BusinessSettings } from './business.api';
import { businessFormSchema } from './business.schema';
import type { BusinessFormValues } from './business.schema';
import { EMPTY_BUSINESS_VALUES, pickValues, toFormValues, toPayload } from './business-form-values';

type BusinessField = keyof BusinessFormValues;

/**
 * One business section's form: its own fields, checked by the shared rules,
 * saved over the rest of the record.
 *
 * `PUT /business` replaces the whole record, so a section sends the latest saved
 * values with only its own fields laid over them. A section can therefore never
 * blank a field it does not show, such as the letterhead, while saving the
 * invoice prefix.
 *
 * `fields` must be a module-level constant: it is read once, for the rules.
 */
export function useBusinessSection<K extends BusinessField>(fields: readonly K[]) {
  type Values = Pick<BusinessFormValues, K>;

  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const query = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
  });

  const [resolver] = useState(() => {
    const mask = Object.fromEntries(fields.map((field) => [field, true])) as Partial<Record<BusinessField, true>>;
    // The shared rules narrowed to this section. Typed by hand: zod cannot follow
    // a mask built at run time, and `fields` is the mask's only source.
    return zodResolver(businessFormSchema.pick(mask)) as unknown as Resolver<Values>;
  });

  const form = useForm<Values>({
    resolver,
    defaultValues: pickValues(EMPTY_BUSINESS_VALUES, fields) as DefaultValues<Values>,
  });

  const { reset } = form;
  const saved = query.data;
  // Filled once the record arrives, and refilled whenever the server returns a
  // newer one, so the inputs never show a stale value.
  useEffect(() => {
    if (saved) reset(pickValues(toFormValues(saved), fields));
  }, [saved, reset, fields]);

  const applyServerErrors = useServerErrors<Values>(form.setError, fields as unknown as readonly Path<Values>[]);

  const mutation = useMutation({
    mutationFn: (values: Values) => {
      // The freshest saved record at the moment of saving, not the one this
      // render happened to hold.
      const latest = queryClient.getQueryData<BusinessSettings>(businessQueryKey);
      if (!latest) throw new Error('The business settings have not loaded yet. Please try again.');
      return updateBusiness(toPayload({ ...toFormValues(latest), ...values }));
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(businessQueryKey, settings);
      reset(pickValues(toFormValues(settings), fields));
      setJustSaved(true);
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const { isDirty } = form.formState;
  const saveState: SaveState = mutation.isPending ? 'saving' : isDirty ? 'dirty' : justSaved ? 'saved' : 'clean';

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    setJustSaved(false);
    mutation.mutate(values);
  });

  const discard = () => {
    setFormError(null);
    setJustSaved(false);
    if (saved) reset(pickValues(toFormValues(saved), fields));
  };

  return { query, form, saveState, formError, submit, discard };
}
