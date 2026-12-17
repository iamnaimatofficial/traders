import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { PasswordInput } from '@/components/ui/password-input';
import { Callout } from '@/components/ui/callout';
import { useServerErrors } from '@/lib/use-server-errors';
import { AuthLayout } from './auth-layout';
import { fetchSetupStatus, login, sessionQueryKey } from './auth.api';
import { SESSION_END_MESSAGE, clearSessionEnd, takeSessionEnd } from './session-expiry';
import { loginFormSchema } from './auth.schema';
import type { LoginFormValues } from './auth.schema';

const FIELDS = ['identifier', 'password'] as const;

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  // Read in the initialiser rather than an effect: the notice is part of the
  // first paint, and taking it clears it, so a re-render cannot consume it twice.
  const [sessionEnd] = useState(takeSessionEnd);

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
    defaultValues: { identifier: '', password: '' },
  });

  const applyServerErrors = useServerErrors<LoginFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: login,
    onSuccess: async (user) => {
      // Seed the cache so the app shell renders immediately without a second
      // round trip, then let the session query revalidate in the background.
      // A fresh sign-in answers whatever ended the last session.
      clearSessionEnd();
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
      title="Sign in"
      subtitle="Use the phone number or email address your administrator gave you."
      footer={
        <>
          Trouble signing in? Ask an administrator to reset your password from{' '}
          <span className="font-medium text-ink">Settings → Users</span>.
        </>
      }
    >
      {/* Why the user is looking at this screen, when they did not ask to be.
          Read once on mount and cleared, so it explains this arrival and does
          not linger on the next one. */}
      {sessionEnd && (
        <Callout tone="warning" role="status" className="mt-6">
          {sessionEnd.message ?? SESSION_END_MESSAGE[sessionEnd.reason]}
        </Callout>
      )}

      <form
        noValidate
        className="mt-8 space-y-5"
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
      >
        {/* Both fields are required, so neither is marked: the asterisk is for a
            form where some are not. The controls still say so to a screen reader. */}
        <Field
          label="Phone number or email address"
          required
          requiredMark={false}
          error={form.formState.errors.identifier?.message}
        >
          {(controlProps) => (
            <Input
              {...controlProps}
              // `text`, not `email`: this box takes a phone number just as
              // readily, and `type="email"` would put an @ keyboard in front of
              // somebody typing digits.
              type="text"
              autoComplete="username"
              autoFocus
              placeholder="03001234567 or you@example.com"
              {...form.register('identifier')}
            />
          )}
        </Field>

        <Field label="Password" required requiredMark={false} error={form.formState.errors.password?.message}>
          {(controlProps) => (
            <PasswordInput
              {...controlProps}
              autoComplete="current-password"
              placeholder="Your password"
              {...form.register('password')}
            />
          )}
        </Field>

        {formError && <FormAlert>{formError}</FormAlert>}

        <Button type="submit" className="w-full" loading={mutation.isPending}>
          {mutation.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      {setupStatus.isError && (
        <p className="mt-6 text-caption text-ink-muted">
          Setting up for the first time? <Link className="font-semibold text-ink underline underline-offset-2" to="/setup">Create the administrator</Link>
        </p>
      )}
    </AuthLayout>
  );
}
