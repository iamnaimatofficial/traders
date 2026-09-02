import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { AuthLayout } from './auth-layout';
import { fetchSetupStatus, login, sessionQueryKey } from './auth.api';
import { loginFormSchema } from './auth.schema';
import type { LoginFormValues } from './auth.schema';

const FIELDS = ['email', 'password'] as const;

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  // If no user exists yet, sending someone to a sign-in form they cannot pass
  // is a dead end — route them to first-run setup instead.
  const setupStatus = useQuery({
    queryKey: ['setup-status'],
    queryFn: ({ signal }) => fetchSetupStatus(signal),
    staleTime: 30_000,
    retry: 1,
  });

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: '', password: '' },
  });

  const applyServerErrors = useServerErrors<LoginFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: login,
    onSuccess: async (user) => {
      // Seed the cache so the app shell renders immediately without a second
      // round trip, then let the session query revalidate in the background.
      queryClient.setQueryData(sessionQueryKey, user);
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });

      const state = location.state as { from?: string } | null;
      navigate(state?.from ?? '/', { replace: true });
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  if (setupStatus.data?.setupRequired) {
    return <Navigate to="/setup" replace />;
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to open the Naimat Traders workspace."
      footer={
        <>
          Trouble signing in? Ask an administrator to reset your password from{' '}
          <span className="font-medium text-foreground">Settings → Users</span>.
        </>
      }
    >
      <form
        noValidate
        className="mt-8 space-y-5"
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
      >
        <Field label="Email address" required error={form.formState.errors.email?.message}>
          {(controlProps) => (
            <Input
              {...controlProps}
              type="email"
              autoComplete="username"
              autoFocus
              placeholder="you@naimattraders.com"
              {...form.register('email')}
            />
          )}
        </Field>

        <Field label="Password" required error={form.formState.errors.password?.message}>
          {(controlProps) => (
            <Input
              {...controlProps}
              type="password"
              autoComplete="current-password"
              placeholder="Your password"
              {...form.register('password')}
            />
          )}
        </Field>

        {formError && <FormAlert>{formError}</FormAlert>}

        <Button type="submit" className="w-full" loading={mutation.isPending}>
          {mutation.isPending ? 'Signing in…' : 'Sign in'}
          {!mutation.isPending && <ArrowRight aria-hidden className="h-4 w-4" />}
        </Button>
      </form>

      {setupStatus.isError && (
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Setting up for the first time? <Link className="font-semibold text-foreground underline" to="/setup">Create the administrator</Link>
        </p>
      )}
    </AuthLayout>
  );
}
