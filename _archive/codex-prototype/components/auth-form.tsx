'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, LockKeyhole, Store } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, jsonBody } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';

const loginSchema = z.object({ email: z.string().email('Enter a valid email address.'), password: z.string().min(8, 'Password must be at least 8 characters.') });
type LoginValues = z.infer<typeof loginSchema>;
const setupSchema = loginSchema.extend({ name: z.string().trim().min(2, 'Enter your name.') });
type SetupValues = z.infer<typeof setupSchema>;

export function AuthForm({ mode }: { mode: 'login' | 'setup' }) {
  const router = useRouter(); const queryClient = useQueryClient(); const schema = mode === 'login' ? loginSchema : setupSchema;
  const form = useForm<any>({ resolver: zodResolver(schema), defaultValues: { name: '', email: '', password: '' } });
  const mutation = useMutation({ mutationFn: (values: LoginValues | SetupValues) => api(`/auth/${mode}`, { method: 'POST', ...jsonBody(values) }), onSuccess: async () => { if (mode === 'setup') { const values = form.getValues(); await api('/auth/login', { method: 'POST', ...jsonBody({ email: values.email, password: values.password }) }); } await queryClient.invalidateQueries({ queryKey: ['session'] }); router.replace('/'); } });
  return <main className="grid min-h-screen bg-[#f4f6f2] lg:grid-cols-[minmax(0,1.05fr)_minmax(440px,.95fr)]">
    <section className="relative hidden overflow-hidden bg-[#0e382e] p-12 text-white lg:flex lg:flex-col lg:justify-between"><div className="absolute -right-24 top-10 h-80 w-80 rounded-full border border-[#dba943]/25"/><div className="absolute -right-10 top-24 h-64 w-64 rounded-full border border-[#dba943]/18"/><div className="relative flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#e6b85c] font-bold text-[#123d32]">NT</span><div><p className="font-semibold">Naimat Traders</p><p className="text-xs text-white/50">Store management</p></div></div><div className="relative max-w-lg"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/8"><Store className="h-6 w-6 text-[#e6b85c]"/></span><h1 className="mt-7 text-4xl font-semibold leading-tight tracking-tight">Every sale, stock move, and balance—fully accounted for.</h1><p className="mt-5 max-w-md text-base leading-7 text-white/58">A reliable workspace for invoices, inventory, customers, suppliers, payments, and reports.</p></div><p className="relative text-xs text-white/35">Built for dependable day-to-day operations.</p></section>
    <section className="grid place-items-center px-5 py-10"><div className="w-full max-w-md"><div className="mb-9 lg:hidden"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#123d32] font-bold text-[#e6b85c]">NT</span></div><span className="grid h-11 w-11 place-items-center rounded-xl bg-white shadow-sm"><LockKeyhole className="h-5 w-5 text-[#927021]"/></span><h2 className="mt-6 text-3xl font-semibold tracking-tight">{mode === 'login' ? 'Welcome back' : 'Create the administrator'}</h2><p className="mt-2 text-sm leading-6 text-[#71847c]">{mode === 'login' ? 'Sign in to open the Naimat Traders workspace.' : 'This one-time step secures the system and creates the initial business records.'}</p>
      <form onSubmit={form.handleSubmit((values) => mutation.mutate(values))} className="mt-8 space-y-5">{mode === 'setup' && <Field label="Full name" error={form.formState.errors.name?.message as string}><Input autoComplete="name" placeholder="Administrator name" {...form.register('name')} /></Field>}<Field label="Email address" error={form.formState.errors.email?.message as string}><Input type="email" autoComplete="email" placeholder="admin@naimat.local" {...form.register('email')} /></Field><Field label="Password" error={form.formState.errors.password?.message as string}><Input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" {...form.register('password')} /></Field>{mutation.isError && <div role="alert" className="rounded-xl bg-[#fde7e4] px-4 py-3 text-sm font-medium text-[#9c4038]">{mutation.error.message}</div>}<Button type="submit" className="w-full" disabled={mutation.isPending}>{mutation.isPending ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create workspace'}<ArrowRight className="h-4 w-4"/></Button></form>
      {mode === 'login' && <p className="mt-6 text-center text-xs text-[#91a098]">First time here? <a href="/setup" className="font-semibold text-[#927021]">Set up the administrator</a></p>}
    </div></section>
  </main>;
}
