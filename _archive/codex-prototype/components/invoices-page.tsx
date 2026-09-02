'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Download, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { money, shortDate } from '@/lib/utils';

export function InvoicesPage() {
  const [search, setSearch] = useState(''); const query = useQuery({ queryKey: ['invoices', search], queryFn: () => api<{ data: any[]; meta: { total: number } }>(`/invoices?search=${encodeURIComponent(search)}`) });
  return <AppShell title="Sales invoices" description="Posted sales, payments, credit, and cancellation history" actions={<Link href="/sales-invoices/new" className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#dba943] px-4 text-sm font-semibold text-[#15382f]"><Plus className="h-4 w-4"/>New invoice</Link>}>
    <Card className="overflow-hidden"><div className="flex items-center justify-between border-b border-[#e7ece8] p-4"><div className="relative w-full max-w-sm"><Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#91a098]"/><Input value={search} onChange={(event) => setSearch(event.target.value)} className="pl-10" placeholder="Search invoice or customer…"/></div><span className="hidden text-sm text-[#71847c] sm:block">{query.data?.meta.total ?? 0} invoices</span></div>{query.isPending ? <LoadingState/> : query.isError ? <ErrorState message={query.error.message} retry={() => query.refetch()}/> : !query.data.data.length ? <EmptyState title="No invoices yet" description="Create the first sales invoice to post stock and ledger entries."/> : <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Total</th><th>Paid</th><th>Credit</th><th>Status</th><th/></tr></thead><tbody>{query.data.data.map((invoice) => <tr key={invoice.id}><td><Link href={`/sales-invoices/${invoice.id}`} className="font-semibold text-[#24483e] hover:text-[#927021]">{invoice.invoiceNumber}</Link></td><td>{shortDate(invoice.date)}</td><td>{invoice.customer.name}</td><td className="font-semibold">{money(invoice.total)}</td><td>{money(invoice.paidAmount)}</td><td>{money(invoice.creditAmount)}</td><td><Badge tone={invoice.status === 'POSTED' ? 'success' : 'neutral'}>{invoice.status}</Badge></td><td><a href={`/api/invoices/${invoice.id}/pdf`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#927021]"><Download className="h-3.5 w-3.5"/>PDF</a></td></tr>)}</tbody></table></div>}</Card>
  </AppShell>;
}
