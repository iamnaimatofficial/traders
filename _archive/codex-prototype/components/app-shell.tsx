'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Boxes, CircleDollarSign, LayoutDashboard, LogOut, Menu, Package, ReceiptText, Settings, Truck, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { LoadingState } from '@/components/ui/states';

type User = { id: string; name: string; email: string; role: 'ADMIN' | 'STAFF' };
const links = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/sales-invoices', label: 'Sales invoices', icon: ReceiptText },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/products', label: 'Products', icon: Package },
  { href: '/stock', label: 'Stock', icon: Boxes },
  { href: '/suppliers', label: 'Suppliers', icon: Truck },
  { href: '/payments', label: 'Payments & credits', icon: CircleDollarSign },
  { href: '/reports', label: 'Reports', icon: BarChart3, admin: true },
  { href: '/settings', label: 'Settings & users', icon: Settings, admin: true },
];

export function AppShell({ title, description, actions, children }: { title: string; description?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname(); const router = useRouter(); const queryClient = useQueryClient(); const [open, setOpen] = useState(false);
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<{ data: User }>('/auth/me'), retry: false });
  useEffect(() => { if (session.isError) router.replace('/login'); }, [session.isError, router]);
  if (session.isPending || session.isError) return <main className="min-h-screen bg-[#f4f6f2]"><LoadingState label="Opening your workspace…" /></main>;
  const user = session.data.data;
  const navigation = links.filter((link) => !link.admin || user.role === 'ADMIN');
  const logout = async () => { await api('/auth/logout', { method: 'POST' }); queryClient.clear(); router.replace('/login'); };
  const sidebar = <>
    <div className="flex h-20 items-center justify-between px-5"><Link href="/" className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e6b85c] font-bold text-[#123d32]">NT</span><div><p className="font-semibold tracking-tight text-white">Naimat Traders</p><p className="text-xs text-white/50">Store management</p></div></Link><button onClick={() => setOpen(false)} className="text-white/60 lg:hidden" aria-label="Close navigation"><X /></button></div>
    <nav className="mt-4 space-y-1 px-4" aria-label="Primary navigation">{navigation.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setOpen(false)} className={cn('flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition', pathname === href || (href !== '/' && pathname.startsWith(href)) ? 'bg-white/12 text-white' : 'text-white/62 hover:bg-white/8 hover:text-white')}><Icon className="h-[18px] w-[18px]" />{label}</Link>)}</nav>
    <div className="absolute bottom-5 left-4 right-4 rounded-2xl border border-white/10 bg-white/6 p-3.5"><div className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/12 text-sm font-bold text-white">{user.name.charAt(0).toUpperCase()}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-white">{user.name}</p><p className="text-xs text-white/45">{user.role === 'ADMIN' ? 'Administrator' : 'Staff'}</p></div><button onClick={logout} className="text-white/50 hover:text-white" aria-label="Sign out"><LogOut className="h-4 w-4" /></button></div></div>
  </>;
  return <main className="min-h-screen bg-[#f4f6f2] text-[#18352d]">
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-[#123d32] lg:block">{sidebar}</aside>
    {open && <div className="fixed inset-0 z-40 lg:hidden"><button className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} aria-label="Close navigation overlay"/><aside className="absolute inset-y-0 left-0 w-72 bg-[#123d32]">{sidebar}</aside></div>}
    <section className="lg:pl-64"><header className="sticky top-0 z-20 flex min-h-20 items-center justify-between gap-4 border-b border-[#dce4dd] bg-[#f4f6f2]/92 px-4 py-4 backdrop-blur md:px-8 xl:px-10"><div className="flex min-w-0 items-center gap-3"><button onClick={() => setOpen(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#ced9d1] bg-white lg:hidden" aria-label="Open navigation"><Menu className="h-5 w-5" /></button><div className="min-w-0"><h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>{description && <p className="mt-0.5 hidden text-sm text-[#71847c] sm:block">{description}</p>}</div></div>{actions && <div className="shrink-0">{actions}</div>}</header><div className="mx-auto max-w-[1480px] px-4 py-6 md:px-8 md:py-8 xl:px-10">{children}</div></section>
  </main>;
}

export function PageHeading({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) { return <div>{eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#927021]">{eyebrow}</p>}<h2 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h2>{description && <p className="mt-1 max-w-2xl text-sm text-[#71847c]">{description}</p>}</div>; }
