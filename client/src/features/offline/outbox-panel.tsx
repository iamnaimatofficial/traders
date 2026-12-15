import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, CloudOff, CloudUpload, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useConnection } from './connectivity';
import { clearSynced, discardSale, retrySale } from './outbox';
import type { OutboxSale } from './outbox';
import { nounFor, plural, requestSync, setOutboxPanelOpen, useOutbox, useOutboxPanelOpen } from './outbox-ui-state';
import { PERMISSIONS } from '@/features/auth/permissions';

/**
 * The visible half of offline selling: a bar across the top while the server
 * cannot be reached, and a header button showing how many saved sales are still
 * to be sent, which opens the list of them.
 */

export function ConnectionBanner() {
  const connection = useConnection();
  const sales = useOutbox();
  const { pathname } = useLocation();
  const { can } = useSession();
  if (connection === 'online') return null;
  const pending = sales.filter((sale) => sale.status === 'waiting' || sale.status === 'sending');
  const waiting = pending.length;
  // A booker sells nothing at a counter; what they can do offline is take orders.
  const booksOnly = can(PERMISSIONS.ORDERS_BOOK) && !can(PERMISSIONS.INVOICES_CREATE);
  const start = booksOnly
    ? { to: '/order-booking', label: 'Book an order' }
    : { to: '/sales-invoices/new', label: 'Start a new sale' };

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-warning-surface px-4 py-2 text-body-sm font-medium text-warning md:px-6">
      <CloudOff aria-hidden className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {connection === 'offline' ? 'You are offline.' : 'Cannot reach the server.'}{' '}
        {booksOnly ? 'New orders' : 'New sales'} are saved on this device and sent automatically when the connection is back.
        {waiting > 0 && <> {plural(waiting, nounFor(pending))} waiting.</>}
      </span>
      {/* Every other screen needs the server; these work offline, so point to
          them from wherever the user happens to be. */}
      {pathname !== start.to && (
        <Link to={start.to} className="shrink-0 rounded font-semibold underline underline-offset-2 hover:no-underline">
          {start.label}
        </Link>
      )}
    </div>
  );
}

export function OutboxButton() {
  const { user } = useSession();
  const sales = useOutbox();
  const open = useOutboxPanelOpen();

  const mine = sales.filter((sale) => sale.userId === user?.id);
  const waiting = mine.filter((sale) => sale.status === 'waiting' || sale.status === 'sending').length;
  const attention = sales.filter((sale) => sale.status === 'attention').length;
  const sending = mine.some((sale) => sale.status === 'sending');

  // Nothing to say when nothing is saved on this device.
  if (sales.length === 0 && !open) return null;

  const count = waiting + attention;
  const noun = nounFor(sales);
  const label =
    attention > 0
      ? `${plural(attention, `saved ${noun}`)} need attention`
      : waiting > 0
        ? `${plural(waiting, `saved ${noun}`)} waiting to sync`
        : `Saved ${noun}s`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOutboxPanelOpen(true)}
        aria-label={label}
        title={label}
        className={cn(
          'relative flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-body-sm font-medium transition',
          attention > 0
            ? 'border-danger-line text-danger hover:bg-danger-surface'
            : waiting > 0
              ? 'border-warning-line text-warning hover:bg-warning-surface'
              : 'border-line text-ink-subtle hover:bg-surface-sunken hover:text-ink',
        )}
      >
        {sending ? (
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
        ) : attention > 0 ? (
          <AlertCircle aria-hidden className="h-4 w-4" />
        ) : (
          <CloudUpload aria-hidden className="h-4 w-4" />
        )}
        {count > 0 && <span className="tabular">{count}</span>}
        <span className="hidden xl:inline">{attention > 0 ? 'Needs attention' : waiting > 0 ? 'Waiting' : 'Synced'}</span>
      </button>
      {open && <OutboxDialog onClose={() => setOutboxPanelOpen(false)} />}
    </>
  );
}

const ORDER: Record<OutboxSale['status'], number> = { attention: 0, sending: 1, waiting: 2, synced: 3 };

function OutboxDialog({ onClose }: { onClose: () => void }) {
  const { user } = useSession();
  const sales = useOutbox();
  const connection = useConnection();
  const [syncing, setSyncing] = useState(false);
  const business = useQuery({ queryKey: businessQueryKey, queryFn: ({ signal }) => fetchBusiness(signal), staleTime: 5 * 60_000 });
  const currency = business.data?.currency ?? 'PKR';

  const rows = [...sales].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.createdAt.localeCompare(b.createdAt));
  const mineWaiting = sales.some((sale) => sale.userId === user?.id && sale.status === 'waiting');
  const anySynced = sales.some((sale) => sale.status === 'synced');

  const syncNow = async () => {
    setSyncing(true);
    try {
      await requestSync(true);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Saved ${nounFor(sales)}s`}
      description="Saved on this device while the server could not be reached. Each one is sent once, oldest first, as soon as the connection allows."
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {anySynced && (
            <Button variant="ghost" size="sm" onClick={() => void clearSynced()}>
              Clear synced
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void syncNow()}
            loading={syncing}
            disabled={!mineWaiting || connection === 'offline' || syncing}
          >
            <RefreshCw aria-hidden className="h-3.5 w-3.5" />
            Sync now
          </Button>
          <Button size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {rows.length === 0 ? (
        <p className="py-6 text-center text-body-sm text-ink-muted">Nothing is saved on this device.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((sale) => (
            <OutboxRow key={sale.clientRequestId} sale={sale} currency={currency} isMine={sale.userId === user?.id} onNavigate={onClose} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function OutboxRow({ sale, currency, isMine, onNavigate }: { sale: OutboxSale; currency: string; isMine: boolean; onNavigate: () => void }) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <StatusIcon status={sale.status} />
      <div className="min-w-0 flex-1">
        <p className="text-body-sm font-semibold text-ink">
          {sale.invoiceNumber ?? sale.localNumber} · {sale.summary.customerName}
        </p>
        <p className="text-caption text-ink-muted">
          {formatDateTime(sale.createdAt)} · {plural(sale.summary.lines, 'line')} · {formatMoney(sale.summary.total, currency)}
          {!isMine && ` · made by ${sale.userName}`}
        </p>
        <p className={`mt-0.5 text-caption ${sale.status === 'attention' ? 'text-danger' : 'text-ink-muted'}`}>
          {statusText(sale, isMine)}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {sale.status === 'synced' && sale.invoiceId && (
          <Link
            to={sale.kind === 'booking' ? '/order-booking?tab=mine' : `/sales-invoices/${sale.invoiceId}`}
            onClick={onNavigate}
            className="rounded px-2 py-1 text-body-sm font-semibold text-brand hover:underline"
          >
            {sale.kind === 'booking' ? 'View orders' : 'View invoice'}
          </Link>
        )}
        {sale.status === 'attention' && isMine && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void retrySale(sale.clientRequestId).then(() => requestSync(true));
            }}
          >
            Try again
          </Button>
        )}
        {(sale.status === 'attention' || sale.status === 'waiting') &&
          (confirmDiscard ? (
            <>
              <Button size="sm" variant="destructive" onClick={() => void discardSale(sale.clientRequestId)}>
                Discard {sale.kind === 'booking' ? 'order' : 'sale'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(true)} aria-label={`Discard ${sale.localNumber}`}>
              Discard
            </Button>
          ))}
      </div>
    </li>
  );
}

function statusText(sale: OutboxSale, isMine: boolean): string {
  switch (sale.status) {
    case 'synced':
      return `${sale.kind === 'booking' ? 'Sent to the office' : 'Synced'} as ${sale.invoiceNumber ?? 'an invoice'}${sale.syncedAt ? ` at ${formatDateTime(sale.syncedAt)}` : ''}.`;
    case 'sending':
      return 'Sending…';
    case 'attention':
      return `Not saved: ${sale.lastError ?? 'the server refused it.'} Fix the problem (${sale.kind === 'booking' ? 'customer, products' : 'stock, customer'}) and try again, or discard it and enter it afresh.`;
    case 'waiting':
      if (!isMine) return `Waiting for ${sale.userName} to sign in on this device.`;
      return sale.lastError ? `Waiting to sync — ${sale.lastError}` : 'Waiting to sync.';
  }
}

function StatusIcon({ status }: { status: OutboxSale['status'] }) {
  const className = 'mt-0.5 h-5 w-5 shrink-0';
  if (status === 'synced') return <CheckCircle2 aria-hidden className={cn(className, 'text-success')} />;
  if (status === 'attention') return <AlertCircle aria-hidden className={cn(className, 'text-danger')} />;
  if (status === 'sending') return <Loader2 aria-hidden className={cn(className, 'animate-spin text-info')} />;
  return <CloudUpload aria-hidden className={cn(className, 'text-warning')} />;
}
