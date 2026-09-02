'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, Boxes, CircleDollarSign, ReceiptText, TrendingUp, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AppShell } from '@/components/app-shell';
import { Card, Badge } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { money, shortDate } from '@/lib/utils';

type Summary = { currency: string; sales: { today: string; month: string }; receivables: string; payables: string; customers: number; products: number; lowStock: number; recentInvoices: Array<{ id: string; invoiceNumber: string; date: string; total: string; creditAmount: string; customer: { name: string } }>; salesOverview: Array<{ date: string; total: string }>; topProducts: Array<{ productId: string; name: string; quantity: string; sales: string }> };

export function Dashboard() {
  const query = useQuery({ queryKey: ['dashboard'], queryFn: () => api<{ data: Summary }>('/dashboard/summary') });
  return <AppShell title="Business overview" description="Live sales, balances, and stock at a glance" actions={<Link href="/sales-invoices/new" className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#dba943] px-4 text-sm font-semibold text-[#15382f] hover:bg-[#e5b858]"><ReceiptText className="h-4 w-4"/>New invoice</Link>}>
    {query.isPending ? <LoadingState label="Calculating your dashboard…" /> : query.isError ? <ErrorState message={query.error.message} retry={() => query.refetch()} /> : <DashboardContent data={query.data.data} />}
  </AppShell>;
}

function DashboardContent({ data }: { data: Summary }) {
  const metrics = [
    { label: "Today's sales", value: money(data.sales.today, data.currency), hint: 'Posted invoices today', icon: TrendingUp, tone: 'gold' },
    { label: 'Receivables', value: money(data.receivables, data.currency), hint: 'Customer outstanding', icon: CircleDollarSign, tone: 'green' },
    { label: 'Monthly sales', value: money(data.sales.month, data.currency), hint: 'Posted this month', icon: ReceiptText, tone: 'blue' },
    { label: 'Low stock', value: String(data.lowStock), hint: `${data.products} active products`, icon: AlertTriangle, tone: data.lowStock ? 'red' : 'green' },
  ];
  return <div className="space-y-6">
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(({ label, value, hint, icon: Icon, tone }) => <Card key={label} className="p-5"><div className="flex items-start justify-between"><div><p className="text-sm font-medium text-[#71847c]">{label}</p><p className="mt-3 text-2xl font-semibold tracking-tight xl:text-3xl">{value}</p><p className="mt-2 text-xs text-[#8b9b94]">{hint}</p></div><span className={`grid h-10 w-10 place-items-center rounded-xl ${tone === 'gold' ? 'bg-[#fff0c7] text-[#876515]' : tone === 'red' ? 'bg-[#fde0dd] text-[#a13d35]' : tone === 'blue' ? 'bg-[#e3eef8] text-[#3b6d92]' : 'bg-[#dcf4e6] text-[#237348]'}`}><Icon className="h-5 w-5" /></span></div></Card>)}</section>
    <section className="grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,.75fr)]">
      <Card className="p-5 md:p-6"><div className="flex items-center justify-between"><div><h2 className="font-semibold">Sales overview</h2><p className="mt-1 text-sm text-[#71847c]">Revenue over the last seven days</p></div><Badge>This week</Badge></div>{data.salesOverview.length ? <div className="mt-7 h-64"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.salesOverview.map((row) => ({ ...row, total: Number(row.total), label: new Date(row.date).toLocaleDateString('en-GB', { weekday: 'short' }) }))}><defs><linearGradient id="sales" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#dba943" stopOpacity={.42}/><stop offset="100%" stopColor="#dba943" stopOpacity={.02}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#e7ece8"/><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: '#71847c', fontSize: 11 }}/><YAxis axisLine={false} tickLine={false} tick={{ fill: '#71847c', fontSize: 11 }}/><Tooltip formatter={(value) => money(value, data.currency)} contentStyle={{ borderRadius: 12, border: '1px solid #dce4dd' }}/><Area type="monotone" dataKey="total" stroke="#b88829" strokeWidth={2.5} fill="url(#sales)"/></AreaChart></ResponsiveContainer></div> : <EmptyState title="No sales activity yet" description="Complete your first invoice and the trend will appear here."/>}</Card>
      <Card className="overflow-hidden"><div className="flex items-center justify-between p-5 pb-3 md:p-6 md:pb-3"><div><h2 className="font-semibold">Recent invoices</h2><p className="mt-1 text-sm text-[#71847c]">Latest posted sales</p></div><Link href="/sales-invoices" className="text-sm font-semibold text-[#927021]">View all</Link></div>{data.recentInvoices.length ? <div>{data.recentInvoices.map((invoice) => <Link key={invoice.id} href={`/sales-invoices/${invoice.id}`} className="flex items-center gap-3 border-t border-[#edf1ee] px-5 py-3.5 hover:bg-[#fafcfa] md:px-6"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eef3ef]"><ReceiptText className="h-4 w-4"/></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{invoice.customer.name}</p><p className="mt-0.5 text-xs text-[#71847c]">{invoice.invoiceNumber} · {shortDate(invoice.date)}</p></div><div className="text-right"><p className="text-sm font-semibold">{money(invoice.total, data.currency)}</p>{Number(invoice.creditAmount) > 0 && <p className="text-[11px] text-[#a37112]">{money(invoice.creditAmount, data.currency)} due</p>}</div></Link>)}</div> : <EmptyState title="No invoices yet" description="Create an invoice to begin tracking sales."/>}</Card>
    </section>
    <section className="grid gap-6 md:grid-cols-3"><Card className="p-5"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e8f0ea]"><Users className="h-5 w-5"/></span><div><p className="text-2xl font-semibold">{data.customers}</p><p className="text-sm text-[#71847c]">Active customers</p></div></div></Card><Card className="p-5"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e8f0ea]"><Boxes className="h-5 w-5"/></span><div><p className="text-2xl font-semibold">{data.products}</p><p className="text-sm text-[#71847c]">Active products</p></div></div></Card><Card className="p-5"><div className="flex items-center justify-between"><div><p className="text-sm text-[#71847c]">Supplier payables</p><p className="mt-1 text-xl font-semibold">{money(data.payables, data.currency)}</p></div><Link href="/payments" className="grid h-9 w-9 place-items-center rounded-xl bg-[#edf2ee]"><ArrowUpRight className="h-4 w-4"/></Link></div></Card></section>
  </div>;
}
