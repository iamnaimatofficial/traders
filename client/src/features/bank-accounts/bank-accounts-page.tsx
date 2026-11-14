import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { QuickRangeBar } from '@/components/ui/quick-range-bar';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { LIST_CHIPS, describeRange } from '@/lib/date-ranges';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { paymentLogColumns } from '@/features/payments/payment-log-columns';
import { bankAccountActivityQueryKey, fetchBankAccountPayments, fetchBankAccountSummary } from './bank-accounts.api';
import type { BankAccountRangeQuery, BankAccountSummaryRow } from './bank-accounts.api';
import { formatIban } from './iban';

const PAGE_SIZE = 15;

/** What the server calls the payments that name no account. */
const NOT_RECORDED_KEY = 'none';

/** Blank means "all time", the payment log's own default. */
interface Range {
  from: string;
  to: string;
}

const NO_RANGE: Range = { from: '', to: '' };

/** Blank dates are left out, so the server's defaults stay in charge. */
const rangeQuery = ({ from, to }: Range): BankAccountRangeQuery => ({
  ...(from ? { dateFrom: from } : {}),
  ...(to ? { dateTo: to } : {}),
});

const keyOf = (row: BankAccountSummaryRow) => row.account?.id ?? NOT_RECORDED_KEY;

const countOf = (count: number) => `${count} payment${count === 1 ? '' : 's'}`;

/**
 * Where the shop's non-cash money went: one card per bank account, with what came
 * in from customers and what went out to suppliers over a range, and the payments
 * behind those figures when a card is chosen.
 *
 * There is deliberately no balance. Payments say how much moved through an
 * account, not what the bank holds: opening balances, charges and interest are not
 * recorded here, so any figure called a balance would be a number nobody could
 * trust. "Received" and "Paid out" are counts and sums of recorded payments, and
 * say only that.
 */
export function BankAccountsPage() {
  const [range, setRange] = useState<Range>(NO_RANGE);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // On a phone the cards fill the screen and the list opens below it, out of sight, so
  // choosing a card looks like it did nothing. This brings the list up when a card is
  // chosen, and not when the range changes under an open list, which leaves
  // `selectedKey` alone.
  useEffect(() => {
    if (selectedKey === null) return;
    const list = listRef.current;
    // Not every browser (and not every test DOM) has it; the list is then left where it opened.
    if (typeof list?.scrollIntoView === 'function') list.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [selectedKey]);

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const query = rangeQuery(range);
  const summary = useQuery({
    // Under the accounts' own key, so editing an account in Settings refreshes the cards.
    queryKey: [...bankAccountActivityQueryKey, 'summary', query],
    queryFn: ({ signal }) => fetchBankAccountSummary(query, signal),
    // The cards stay up, dimmed, while a new range's figures are on their way.
    placeholderData: keepPreviousData,
  });

  const rows = summary.data;
  // Looked up rather than remembered: a deactivated account that has nothing in a
  // new range is left out of the summary, and its list goes with it.
  const selected = rows?.find((row) => keyOf(row) === selectedKey);

  return (
    <>
      <PageHeading
        title="Bank accounts"
        description="What came in from customers and what went out to suppliers through each account. Choose an account to see its payments."
      />

      <Card className="mb-6 px-5 py-4">
        <QuickRangeBar
          chips={LIST_CHIPS}
          fromLabel="Bank payments from date"
          toLabel="Bank payments to date"
          from={range.from}
          to={range.to}
          onChange={setRange}
        />
      </Card>

      {summary.isPending ? (
        <Card>
          <LoadingState label="Loading bank accounts…" />
        </Card>
      ) : summary.isError ? (
        <Card>
          <ErrorState message={summary.error.message} onRetry={() => void summary.refetch()} />
        </Card>
      ) : !rows || rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No bank accounts yet"
            description="Add the accounts your customers pay into under Settings, so a bank payment can say where the money went."
          />
        </Card>
      ) : (
        <section aria-busy={summary.isPlaceholderData} className={cn(summary.isPlaceholderData && 'opacity-60')}>
          <h2 className="sr-only">Accounts</h2>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((row) => {
              const key = keyOf(row);
              const isOpen = key === selectedKey;
              return (
                <AccountCard
                  key={key}
                  row={row}
                  currency={currency}
                  selected={isOpen}
                  // Pressing the open card again closes its list, as `aria-pressed` promises.
                  onToggle={() => setSelectedKey(isOpen ? null : key)}
                />
              );
            })}
          </ul>
        </section>
      )}

      {selected && (
        // Keyed on what the list is of, so a new account or range starts on the first page
        // with nothing left over from the last one: the previous account's payments must
        // never sit under the new account's name while its own are loading.
        <div ref={listRef}>
          <AccountPayments
            key={`${keyOf(selected)}|${range.from}|${range.to}`}
            row={selected}
            range={range}
            currency={currency}
          />
        </div>
      )}
    </>
  );
}

function AccountCard({
  row,
  currency,
  selected,
  onToggle,
}: {
  row: BankAccountSummaryRow;
  currency: string;
  selected: boolean;
  onToggle: () => void;
}) {
  const { account } = row;

  return (
    <li
      className={cn(
        // The card is the control: the title button below stretches over all of it, and
        // the copy button, the number and the IBAN sit above that, so they can be used
        // and selected. Not a button around everything, which cannot hold another button.
        'relative flex flex-col gap-3 rounded-lg border p-4 shadow-sm transition-colors',
        selected ? 'border-brand bg-brand-surface' : 'border-line bg-surface hover:bg-surface-sunken',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold leading-snug">
            <button
              type="button"
              aria-pressed={selected}
              onClick={onToggle}
              className="text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-focus"
            >
              {account ? account.bankName : 'Not recorded'}
              {/* Two accounts at one bank would otherwise read the same to a screen reader. */}
              {account && <span className="sr-only">, account {account.accountNumber}</span>}
            </button>
          </h3>
          <p className="mt-0.5 text-sm text-ink-muted">
            {account ? account.accountTitle : 'Bank payments recorded without an account.'}
          </p>
        </div>
        {account && (account.isDefault || !account.active) && (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            {account.isDefault && <Badge tone="success">Default</Badge>}
            {!account.active && <Badge>Inactive</Badge>}
          </div>
        )}
      </div>

      {account && (
        <div>
          <div className="flex items-center gap-1.5">
            {/* Above the card's overlay, so the number can be selected and copied by hand. */}
            <span className="tabular relative z-10 cursor-text select-text text-sm font-medium">
              {account.accountNumber}
            </span>
            <button
              type="button"
              aria-label={`Copy account number ${account.accountNumber}`}
              onClick={() => void copyAccountNumber(account.accountNumber)}
              className="relative z-10 -my-1 inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <Copy aria-hidden className="h-4 w-4" />
            </button>
          </div>
          {account.iban && (
            // `w-fit`: only the text sits above the overlay, not the whole width of the card.
            <div className="tabular relative z-10 w-fit cursor-text select-text text-xs text-ink-muted">
              {formatIban(account.iban)}
            </div>
          )}
        </div>
      )}

      <div className="tabular mt-auto space-y-1 border-t border-line pt-3 text-sm">
        <p>
          <span className="text-ink-muted">Received:</span>{' '}
          <span className="font-semibold">{`${countOf(row.receivedCount)}, ${formatMoney(row.receivedTotal, currency)}`}</span>
        </p>
        <p>
          <span className="text-ink-muted">Paid out:</span>{' '}
          <span className="font-semibold">{`${countOf(row.paidOutCount)}, ${formatMoney(row.paidOutTotal, currency)}`}</span>
        </p>
      </div>
    </li>
  );
}

/**
 * The payments through one account, in the payment log's columns.
 *
 * Owns its page number, and is mounted afresh for each account and range, so
 * leaving the first page needs no reset anywhere else.
 */
function AccountPayments({ row, range, currency }: { row: BankAccountSummaryRow; range: Range; currency: string }) {
  const [page, setPage] = useState(1);
  const key = keyOf(row);
  const query = { ...rangeQuery(range), page, pageSize: PAGE_SIZE };
  const isFiltered = Boolean(range.from || range.to);

  const payments = useQuery({
    queryKey: [...bankAccountActivityQueryKey, 'payments', key, query],
    queryFn: ({ signal }) => fetchBankAccountPayments(key, query, signal),
    placeholderData: keepPreviousData,
  });

  const { account } = row;

  return (
    <Card className="mt-6">
      <CardHeader
        title={account ? `${account.bankName} · ${account.accountNumber}` : 'Not recorded'}
        description={`${account ? 'Payments received and paid out through this account' : 'Bank payments recorded without an account'} · ${describeRange(range.from, range.to)}`}
      />
      <DataTable
        columns={paymentLogColumns(currency)}
        rows={payments.data?.data}
        rowKey={(payment) => payment.id}
        isPending={payments.isPending}
        isError={payments.isError}
        error={payments.error}
        onRetry={() => void payments.refetch()}
        loadingLabel="Loading payments…"
        skeletonRows={5}
        stickyHeader
        scrollLabel="Payments through this account, scrollable"
        unit="payments"
        meta={payments.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No payments in this range' : 'No payments yet',
          description: isFiltered
            ? 'Try a different date range.'
            : 'Payments appear here as soon as one is taken or made through this account.',
        }}
      />
    </Card>
  );
}

/**
 * Puts the number on the clipboard and says whether it worked.
 *
 * This app is opened over plain http on the shop's network, where the browser does
 * not offer `navigator.clipboard` at all, and a browser may refuse it elsewhere. So
 * the clipboard API is tried first and the older route, selecting the text in a
 * hidden field and copying the selection, second. The danger notice is only for
 * when both fail; the number is on the card to be selected by hand, and it says so.
 */
async function copyAccountNumber(accountNumber: string): Promise<void> {
  if (await copyText(accountNumber)) {
    toast({ tone: 'success', title: 'Account number copied', description: accountNumber });
    return;
  }
  toast({
    tone: 'danger',
    title: 'Could not copy the account number',
    description: 'Select the number on the card and copy it by hand.',
  });
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused: try the older route before giving up.
    }
  }
  return copyBySelection(text);
}

/** Copies by selecting text in a field nobody sees, then asking the browser to copy the selection. */
function copyBySelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  // Read-only keeps a phone's keyboard down; off-screen keeps the page from jumping to it.
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '-9999px';
  field.style.opacity = '0';

  // Selecting moves focus into the field; give it back to the button that was pressed.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    // Marked deprecated, but still the only copy that works on a page without the clipboard API.
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus();
  }
}
