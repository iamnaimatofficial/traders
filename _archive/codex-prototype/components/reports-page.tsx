'use client';

import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { money, shortDate } from '@/lib/utils';

const reports = [{ id: 'sales', label: 'Sales' }, { id: 'stock', label: 'Current stock' }, { id: 'customer-outstanding', label: 'Customer outstanding' }, { id: 'supplier-outstanding', label: 'Supplier outstanding' }, { id: 'profit', label: 'Gross profit' }] as const;
export function ReportsPage() {
  const [report, setReport] = useState<(typeof reports)[number]['id']>('sales'); const [from, setFrom] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10)); const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const params = report === 'sales' || report === 'profit' ? `?from=${from}&to=${to}T23:59:59` : ''; const query = useQuery({ queryKey: ['report', report, from, to], queryFn: () => api<{ data: { rows: any[]; totals: Record<string, unknown> } }>(`/reports/${report}${params}`) });
  return <AppShell title="Reports" description="Fixed operational reports calculated from persisted transactions" actions={<div className="flex gap-2"><Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4"/><span className="hidden sm:inline">Print</span></Button><a href={`/api/reports/export/${report}.xlsx${params}`} className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#dba943] px-4 text-sm font-semibold text-[#15382f]"><Download className="h-4 w-4"/><span className="hidden sm:inline">Excel</span></a></div>}>
    <Card className="overflow-hidden"><div className="flex flex-col gap-4 border-b border-[#e3e9e4] p-4 lg:flex-row lg:items-center lg:justify-between"><div className="flex gap-1 overflow-x-auto">{reports.map((item) => <button key={item.id} onClick={() => setReport(item.id)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${report === item.id ? 'bg-[#123d32] text-white' : 'text-[#60766d] hover:bg-[#edf2ee]'}`}>{item.label}</button>)}</div>{(report === 'sales' || report === 'profit') && <div className="flex items-center gap-2"><Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="w-36"/><span className="text-sm text-[#91a098]">to</span><Input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="w-36"/></div>}</div>{query.isPending ? <LoadingState label="Calculating report…"/> : query.isError ? <ErrorState message={query.error.message} retry={() => query.refetch()}/> : <ReportContent report={report} data={query.data.data}/>}</Card>
  </AppShell>;
}

function ReportContent({ report, data }: { report: string; data: { rows: any[]; totals: Record<string, unknown> } }) {
  return <div><div className="grid gap-4 border-b border-[#e7ece8] bg-[#f8faf8] p-5 sm:grid-cols-3">{Object.entries(data.totals).map(([key, value]) => <div key={key}><p className="text-xs font-semibold uppercase tracking-wider text-[#71847c]">{key.replaceAll(/([A-Z])/g, ' $1')}</p><p className="mt-1 text-xl font-semibold">{key === 'invoices' || key === 'products' ? String(value) : money(value)}</p></div>)}</div>{!data.rows.length ? <EmptyState title={report === 'profit' ? 'Summary calculated' : 'No matching records'} description={report === 'profit' ? 'Gross profit is calculated from stored sale and purchase prices for the selected dates.' : 'Try a different date range or add operational records.'}/> : <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr>{columns(report).map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>{data.rows.map((row, index) => <tr key={row.id ?? index}>{columns(report).map((column) => <td key={column.key} className={column.bold ? 'font-semibold' : ''}>{display(row, column.key, column.format)}</td>)}</tr>)}</tbody></table></div>}</div>;
}
function columns(report: string) { if (report === 'sales') return [{ key: 'invoiceNumber', label: 'Invoice', bold: true }, { key: 'date', label: 'Date', format: 'date' }, { key: 'customer.name', label: 'Customer' }, { key: 'total', label: 'Total', format: 'money', bold: true }, { key: 'paidAmount', label: 'Paid', format: 'money' }, { key: 'creditAmount', label: 'Credit', format: 'money' }]; if (report === 'stock') return [{ key: 'name', label: 'Product', bold: true }, { key: 'sku', label: 'SKU' }, { key: 'category.name', label: 'Category' }, { key: 'currentStock', label: 'Stock' }, { key: 'minimumStock', label: 'Minimum' }, { key: 'purchasePrice', label: 'Cost', format: 'money' }]; return [{ key: 'name', label: 'Account', bold: true }, { key: 'phone', label: 'Phone' }, { key: 'balance', label: 'Outstanding', format: 'money', bold: true }]; }
function display(row: any, key: string, format?: string) { const value = key.split('.').reduce((current, part) => current?.[part], row); if (format === 'money') return money(value); if (format === 'date') return shortDate(value); return value == null || value === '' ? '—' : String(value); }
