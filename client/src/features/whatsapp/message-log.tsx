import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, RotateCw } from 'lucide-react';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { FilterSelect } from '@/components/ui/toolbar';
import { formatDateTime } from '@/lib/format';
import { useListFilters } from '@/lib/use-list-filters';
import {
  cancelWhatsAppMessage,
  fetchMessages,
  fetchMessagesSummary,
  messagesQueryKey,
  messagesSummaryQueryKey,
  retryWhatsAppMessage,
} from './whatsapp.api';
import type { MessageStatus, MessagesQuery, MessagesSummary, WhatsAppMessage } from './whatsapp.api';

const PAGE_SIZE = 10;

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

const STATUS: Record<MessageStatus, { label: string; tone: Tone }> = {
  QUEUED: { label: 'Waiting', tone: 'accent' },
  SENDING: { label: 'Sending', tone: 'accent' },
  SENT: { label: 'Sent', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  SKIPPED: { label: 'Skipped', tone: 'warning' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

const hour12 = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'am' : 'pm'}`;

/**
 * Every message the system has tried to send, and how it went.
 *
 * The same table is the queue and the record, so this is where a person finds out
 * why something has not arrived: still waiting for the sending hours, skipped
 * because the number is not on WhatsApp, failed — and, for the last two, a button
 * to try again.
 */
export function MessageLog() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as MessagesQuery['status'],
  });
  const queryClient = useQueryClient();

  const query: MessagesQuery = { search: debouncedSearch, status: filters.status, page, pageSize: PAGE_SIZE };

  const messages = useQuery({
    queryKey: messagesQueryKey(query),
    queryFn: ({ signal }) => fetchMessages(query, signal),
    placeholderData: keepPreviousData,
    // Quick while something is on its way out, so a message is seen to go; idle otherwise.
    refetchInterval: (state) =>
      state.state.data?.data.some((row) => row.status === 'QUEUED' || row.status === 'SENDING') ? 5_000 : false,
  });

  const summary = useQuery({
    queryKey: messagesSummaryQueryKey,
    queryFn: ({ signal }) => fetchMessagesSummary(signal),
    refetchInterval: 15_000,
  });

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['whatsapp', 'messages'] });
    await queryClient.invalidateQueries({ queryKey: messagesSummaryQueryKey });
  };

  const retry = useMutation({ mutationFn: retryWhatsAppMessage, onSuccess: refresh });
  const cancel = useMutation({ mutationFn: cancelWhatsAppMessage, onSuccess: refresh });
  const busy = retry.isPending || cancel.isPending;
  const actionError = retry.error ?? cancel.error;

  const columns: Column<WhatsAppMessage>[] = [
    {
      key: 'recipient',
      header: 'To',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium">{row.recipientName ?? row.phone}</p>
          {row.recipientName && <p className="tabular text-xs text-muted-foreground">{row.phone}</p>}
        </div>
      ),
    },
    {
      key: 'message',
      header: 'Message',
      priority: 2,
      render: (row) => (
        <div className="max-w-xs">
          <p className="line-clamp-2 text-sm text-muted-foreground">{row.summary}</p>
          {row.automatic && <p className="mt-0.5 text-xs font-medium text-muted-foreground">Sent automatically</p>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      align: 'center',
      render: (row) => (
        <div className="grid justify-items-center gap-1">
          <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
          {row.reason && <p className="max-w-48 text-xs text-muted-foreground">{row.reason}</p>}
        </div>
      ),
    },
    {
      key: 'when',
      header: 'When',
      priority: 2,
      render: (row) => (
        <span className="text-sm text-muted-foreground">
          {row.sentAt
            ? formatDateTime(row.sentAt)
            : row.nextAttemptAt && row.status === 'QUEUED'
              ? `Due ${formatDateTime(row.nextAttemptAt)}`
              : formatDateTime(row.createdAt)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => {
        const name = row.recipientName ?? row.phone;
        if (row.status === 'FAILED' || row.status === 'SKIPPED') {
          return (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Try again: message to ${name}`}
              onClick={() => retry.mutate(row.id)}
            >
              <RotateCw aria-hidden className="h-3.5 w-3.5" />
              Try again
            </Button>
          );
        }
        if (row.status === 'QUEUED') {
          return (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Cancel: message to ${name}`}
              onClick={() => cancel.mutate(row.id)}
            >
              <Ban aria-hidden className="h-3.5 w-3.5" />
              Cancel
            </Button>
          );
        }
        return null;
      },
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Delivery log"
        description="Every message queued from here, and what became of it."
      />

      {summary.data && <SummaryStrip summary={summary.data} />}

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search messages"
        placeholder="Search by name, number or text…"
      >
        <FilterSelect
          label="Filter by status"
          value={filters.status}
          onChange={(event) => setFilter('status', event.target.value as MessagesQuery['status'])}
        >
          <option value="all">All statuses</option>
          <option value="QUEUED">Waiting</option>
          <option value="SENT">Sent</option>
          <option value="FAILED">Failed</option>
          <option value="SKIPPED">Skipped</option>
          <option value="CANCELLED">Cancelled</option>
        </FilterSelect>
      </ListToolbar>

      {actionError && (
        <div className="border-b border-border px-5 py-3">
          <Callout tone="danger" role="alert">
            {actionError.message}
          </Callout>
        </div>
      )}

      <DataTable
        columns={columns}
        rows={messages.data?.data}
        rowKey={(row) => row.id}
        meta={messages.data?.meta}
        isPending={messages.isPending}
        isError={messages.isError}
        error={messages.error}
        onRetry={() => void messages.refetch()}
        onPageChange={setPage}
        loadingLabel="Loading messages…"
        skeletonRows={4}
        scrollLabel="Messages, scrollable"
        unit="messages"
        empty={{
          title: isFiltered ? 'No matching messages' : 'No messages yet',
          description: isFiltered
            ? 'Try a different search term or filter.'
            : 'Messages you send from here will appear in this log.',
        }}
      />
    </Card>
  );
}

function SummaryStrip({ summary }: { summary: MessagesSummary }) {
  return (
    <div className="grid grid-cols-2 gap-px border-b border-border bg-border text-sm sm:grid-cols-4">
      <Stat label="Sent today" value={`${summary.sentToday} / ${summary.dailyCap}`} />
      <Stat label="Waiting" value={String(summary.queued)} />
      <Stat label="Failed" value={String(summary.failed)} tone={summary.failed > 0 ? 'danger' : undefined} />
      <Stat
        label="Sending hours"
        value={`${hour12(summary.windowStartHour)} – ${hour12(summary.windowEndHour)}`}
        note={
          summary.windowOpen
            ? 'Open now'
            : summary.nextWindowOpensAt
              ? `Closed — opens ${formatDateTime(summary.nextWindowOpensAt)}`
              : 'Closed'
        }
      />
    </div>
  );
}

function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: 'danger';
}) {
  return (
    <div className="bg-card px-5 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={tone === 'danger' ? 'font-semibold tabular text-destructive' : 'font-semibold tabular'}>{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
