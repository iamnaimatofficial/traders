'use client';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowDown, ArrowUp } from 'lucide-react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { Badge, Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api';
import { shortDate } from '@/lib/utils';
export function StockHistory({ id }: { id: string }) { const query = useQuery({ queryKey: ['stock-history', id], queryFn: () => api<{ data: any[] }>(`/stock/history/${id}`) }); return <AppShell title="Stock history" description="Chronological inventory audit trail" actions={<Link href="/stock" className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#ced9d1] bg-white px-3 text-sm font-semibold"><ArrowLeft className="h-4 w-4"/>Stock</Link>}>{query.isPending ? <LoadingState/> : query.isError ? <ErrorState message={query.error.message}/> : !query.data.data.length ? <EmptyState description="No movements have been recorded for this product."/> : <Card className="overflow-hidden"><table className="data-table w-full"><thead><tr><th>Date</th><th>Movement</th><th>Direction</th><th>Quantity</th><th>Balance</th><th>Reference</th><th>By</th></tr></thead><tbody>{query.data.data.map((entry) => <tr key={entry.id}><td>{shortDate(entry.createdAt)}</td><td>{entry.movementType.replaceAll('_', ' ')}</td><td><Badge tone={entry.direction === 'IN' ? 'success' : 'warning'}>{entry.direction === 'IN' ? <><ArrowUp className="mr-1 h-3 w-3"/>IN</> : <><ArrowDown className="mr-1 h-3 w-3"/>OUT</>}</Badge></td><td>{entry.quantity}</td><td className="font-semibold">{entry.resultingStock}</td><td>{entry.notes || '—'}</td><td>{entry.createdBy.name}</td></tr>)}</tbody></table></Card>}</AppShell>; }
