import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Clock, FileClock, ShieldCheck } from 'lucide-react';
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
      title="Welcome back"
      subtitle="Sign in to open your workspace."
      footer={
        <>
          Trouble signing in? Ask an administrator to reset your password from{' '}
          <span className="font-medium text-foreground">Settings → Users</span>.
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
        <Field label="Phone number or email address" required error={form.formState.errors.identifier?.message}>
          {(controlProps) => (
            <Input
              {...controlProps}
              // `text`, not `email`: this box takes a phone number just as
              // readily, and `type="email"` would put an @ keyboard in front of
              // somebody typing digits.
              type="text"
              autoComplete="username"
              autoFocus
              placeholder="03001234567 or you@naimattraders.com"
              {...form.register('identifier')}
            />
          )}
        </Field>

        <Field label="Password" required error={form.formState.errors.password?.message}>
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
          {!mutation.isPending && <ArrowRight aria-hidden className="h-4 w-4" />}
        </Button>
      </form>

      {/* What the system does with the session the user is about to open.
          Three facts, each one true of this application: access is decided by
          the role's permissions, the session token carries its own expiry, and
          every write records who made it. Nothing here is a badge, a logo or a
          claim that would need a certificate behind it. */}
      {/* Wrapping rather than a fixed three-column grid: at the card's width
          those columns are narrower than the labels, and the first attempt
          truncated all three into "Role-based ac…". A row that wraps fits the
          text at any width instead of cutting it to fit the layout. */}
      <ul className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-line-subtle pt-6 text-caption text-ink-subtle">
        {[
          { Icon: ShieldCheck, label: 'Role-based access' },
          { Icon: Clock, label: 'Sessions expire' },
          { Icon: FileClock, label: 'Traceable changes' },
        ].map(({ Icon, label }) => (
          <li key={label} className="flex items-center gap-1.5">
            <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
            {label}
          </li>
        ))}
      </ul>

      {setupStatus.isError && (
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Setting up for the first time? <Link className="font-semibold text-foreground underline" to="/setup">Create the administrator</Link>
        </p>
      )}
    </AuthLayout>
  );
}
