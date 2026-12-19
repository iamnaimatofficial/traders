import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { LoadingState } from '@/components/ui/states';
import { APP_NAME } from '@/lib/brand';
import { useServerErrors } from '@/lib/use-server-errors';
import { AuthLayout } from './auth-layout';
import { fetchSetupStatus, login, sessionQueryKey, setup } from './auth.api';
import { setupFormSchema } from './auth.schema';
import type { SetupFormValues } from './auth.schema';

const FIELDS = ['name', 'businessName', 'email', 'password'] as const;

/**
 * First-run setup.
 *
 * Creates the initial administrator and the business record. The server refuses
 * this endpoint once any user exists, so the screen is unreachable — and
 * ineffective — after the system is live.
 */
export function SetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const setupStatus = useQuery({
    queryKey: ['setup-status'],
    queryFn: ({ signal }) => fetchSetupStatus(signal),
    staleTime: 30_000,
  });

  const form = useForm<SetupFormValues>({
    resolver: zodResolver(setupFormSchema),
    defaultValues: { name: '', businessName: APP_NAME, email: '', password: '' },
  });

  const applyServerErrors = useServerErrors<SetupFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: async (values: SetupFormValues) => {
      await setup(values);
      // Setup creates the account but issues no session, so the new
      // administrator is signed in with the credentials they just chose.
      // The administrator created here always has an email — it is the only
      // identifier setup asks for — so it is what signs them in.
      return login({ identifier: values.email, password: values.password });
    },
    onSuccess: async (user) => {
      queryClient.setQueryData(sessionQueryKey, user);
      await queryClient.invalidateQueries({ queryKey: ['setup-status'] });
      navigate('/', { replace: true });
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  if (setupStatus.isPending) {
    return (
      <div className="grid grid-cols-1 min-h-screen place-items-center bg-background">
        <LoadingState label="Checking system status…" />
      </div>
    );
  }

  if (setupStatus.data?.setupRequired === false) {
    return <Navigate to="/login" replace />;
  }

  return (
    <AuthLayout
      title="Create the administrator"
      subtitle="This one-time step secures the system and creates your business record. You can change every detail later in Settings."
    >
      <form
        noValidate
        className="mt-8 space-y-5"
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
      >
        <Field label="Business name" required error={form.formState.errors.businessName?.message}>
          {(controlProps) => (
            <Input {...controlProps} autoComplete="organization" autoFocus {...form.register('businessName')} />
          )}
        </Field>

        <Field label="Your full name" required error={form.formState.errors.name?.message}>
          {(controlProps) => <Input {...controlProps} autoComplete="name" {...form.register('name')} />}
        </Field>

        <Field label="Email address" required error={form.formState.errors.email?.message}>
          {(controlProps) => (
            <Input {...controlProps} type="email" autoComplete="username" placeholder="you@example.com" {...form.register('email')} />
          )}
        </Field>

        <Field
          label="Password"
          required
          description="At least 8 characters. This is the only administrator account until you create more."
          error={form.formState.errors.password?.message}
        >
          {(controlProps) => (
            <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('password')} />
          )}
        </Field>

        {formError && <FormAlert>{formError}</FormAlert>}

        <Button type="submit" className="w-full" loading={mutation.isPending}>
          {mutation.isPending ? 'Creating your workspace…' : 'Create workspace'}
          {!mutation.isPending && <ArrowRight aria-hidden className="h-4 w-4" />}
        </Button>
      </form>
    </AuthLayout>
  );
}
