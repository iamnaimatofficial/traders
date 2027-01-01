import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Keyboard, Plus, ReceiptText, ScanLine } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button, ButtonLink } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Combobox } from '@/components/ui/combobox';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMoney, formatQuantity } from '@/lib/format';
import { toast } from '@/lib/toast';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from '@/features/invoices/customer-options';
import { useConnection } from '@/features/offline/connectivity';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { activeProductOptionsQueryKey, fetchActiveProductOptions, matchProduct } from '@/features/stock/product-options';
import { createReturn, fetchPurchases, fetchReturnableBill, purchasesKey, returnKey, returnableBillKey, useReturnsChanged } from './returns.api';
import type { ReturnReason, ReturnableBill, SalesReturn } from './returns.api';
import { addLine, billLines, cashProblem, cleanNumber, fromCents, isWalkIn, lineItem, newLine, quantityId, reasonId, refusals, returnAll, settlement, toCents, withReason, work } from './return-lines';
import type { Pricing, ReturnLine, Settle, WorkedLine } from './return-lines';
import { ReturnBillDialog } from './return-bill-dialog';
import { ReturnLineRow } from './return-line-row';
import { ReturnNoteDialog } from './return-note-dialog';
import { ReturnProductPicker } from './return-product-picker';

/**
 * New return: a page of its own that works like New sale. Anything can be added, by scan,
 * by search or from a bill, and no bill is needed.
 *
 * The figures here are shown as they will be saved, but the server works every one out
 * again and refuses a total that no longer agrees.
 */
export function ReturnFormPage() {
  const [round, setRound] = useState(0);
  const [params] = useSearchParams();
  // "Return items" on a bill opens this page with the bill named in the address.
  const billId = params.get('bill') ?? '';
  const bill = useQuery({
    queryKey: returnableBillKey(billId),
    queryFn: ({ signal }) => fetchReturnableBill(billId, signal),
    enabled: billId !== '',
    // Read afresh: what is left on it changes with every return.
    staleTime: 0,
    gcTime: 0,
  });

  if (billId !== '' && bill.isPending) return <LoadingState label="Opening the bill…" />;
  if (bill.isError && !bill.data) return <ErrorState message={bill.error.message} onRetry={() => void bill.refetch()} />;
  return <ReturnForm key={round} openedFrom={bill.data ?? null} onAnother={() => setRound((current) => current + 1)} />;
}

const KBD = ({ children }: { children: string }) => (
  <kbd className="ml-1 rounded border border-line px-1 text-[10px] text-ink-muted max-sm:hidden">{children}</kbd>
);

/** Puts the cursor in a field named by its id, or by `data-focus` where the form owns the id. */
const focusNow = (name: string) => {
  const found = document.querySelector<HTMLElement>(`[id="${name}"], [data-focus="${name}"]`);
  (found?.matches('div') ? found.querySelector('input') : found)?.focus();
};
const focusById = (name: string) => requestAnimationFrame(() => focusNow(name));
const CUSTOMER_ID = 'return-customer';
const SCAN_ID = 'return-scan';
const NOTES_ID = 'return-notes';
const CASH_ID = 'return-cash';

function ReturnForm({ openedFrom, onAnother }: { openedFrom: ReturnableBill | null; onAnother: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const returnsChanged = useReturnsChanged();
  const connection = useConnection();
  const { can } = useSession();

  // The bill this page was opened from. A later reading of it must not put back what was removed.
  const [opening] = useState(openedFrom);
  const [customer, setCustomer] = useState(opening && { id: opening.customerId, name: opening.customerName });
  const [lines, setLines] = useState<ReturnLine[]>(() => (opening ? billLines(opening, [], '') : []));
  const [lastReason, setLastReason] = useState<ReturnReason | ''>('');
  const [settleChoice, setSettle] = useState<Settle>('balance');
  const [cashIn, setCashIn] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [scan, setScan] = useState('');
  const [said, setSaid] = useState('');
  const [scanRefused, setScanRefused] = useState('');
  /** Null is closed; a string is open with that already typed. */
  const [picker, setPicker] = useState<string | null>(null);
  const [billsOpen, setBillsOpen] = useState(false);
  const [saved, setSaved] = useState<SalesReturn | null>(null);
  // One per return, so a save sent twice makes one.
  const [clientRequestId] = useState(() => crypto.randomUUID());

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('customers', () => fetchActiveCustomerOptions(signal)),
    staleTime: 5 * 60_000,
  });
  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('products', () => fetchActiveProductOptions(signal)),
    staleTime: 60_000,
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('business', () => fetchBusiness(signal)),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';
  const money = (cents: number) => formatMoney(fromCents(cents), currency);

  const customerId = customer?.id ?? '';
  const walkIn = isWalkIn(customer?.name);
  const purchases = useQuery({
    queryKey: purchasesKey(customerId),
    queryFn: ({ signal }) => fetchPurchases(customerId, signal),
    enabled: customerId !== '',
    staleTime: 0,
  });

  const pricing = useMemo<Pricing>(() => {
    const sold = purchases.data ? new Map(purchases.data.products.map((row) => [row.productId, row])) : null;
    return {
      products: new Map((products.data ?? []).map((product) => [product.id, product])),
      // A passer-by's last price was some other passer-by's.
      bought: walkIn ? null : sold,
      sold,
    };
  }, [products.data, purchases.data, walkIn]);
  const checking = customerId !== '' && purchases.isPending;

  const rows = useMemo(() => lines.map((line) => ({ line, worked: work(line, pricing, currency) })), [lines, pricing, currency]);
  const refused = useMemo(() => refusals(lines, pricing), [lines, pricing]);
  const counted = rows.filter((row) => row.worked.baseMilli > 0);
  const total = counted.reduce((sum, row) => sum + row.worked.cents, 0);
  const settle: Settle = walkIn ? 'cash' : settleChoice;
  const { cash, balance } = settlement(total, settle, cashIn);
  const inHand = purchases.data ? toCents(purchases.data.cashInHand) : Infinity;
  const cashWrong = cashProblem(total, settle, cashIn, inHand, currency);
  const needsNotes = counted.some((row) => row.line.reason === 'OTHER');

  /** Hands back the lines that stay: another customer's bill items cannot. */
  const chooseCustomer = (next: { id: string; name: string }): ReturnLine[] => {
    const kept = lines.filter((line) => !line.bill || line.bill.customerId === next.id);
    if (kept.length < lines.length) toast({ tone: 'info', title: 'The other customer’s bill items were removed.' });
    setLines(kept);
    setCustomer(next);
    return kept;
  };

  const addBill = (bill: ReturnableBill) => {
    const kept = customerId === bill.customerId ? lines : chooseCustomer({ id: bill.customerId, name: bill.customerName });
    const added = billLines(bill, kept, lastReason);
    setLines([...kept, ...added]);
    if (added[0]) focusById(quantityId(added[0].key));
  };

  const ready = !customers.isPending && !products.isPending;
  const firstField = lines[0] ? quantityId(lines[0].key) : CUSTOMER_ID;
  const placed = useRef(false);
  useEffect(() => {
    if (!ready || placed.current) return;
    placed.current = true;
    focusById(firstField);
  }, [ready, firstField]);

  const add = (line: ReturnLine) => {
    setLines((current) => addLine(current, line));
    if (line.reason) setLastReason(line.reason);
  };

  const change = (next: ReturnLine) => setLines((current) => current.map((line) => (line.key === next.key ? next : line)));

  const addByScan = () => {
    const term = scan.trim();
    if (!term) return;
    setScan('');
    setScanRefused('');
    const match = matchProduct(products.data ?? [], term);
    if (!match) {
      setSaid('');
      setPicker(term);
      return;
    }
    if (pricing.sold && !pricing.sold.has(match.product.id)) {
      setSaid('');
      setScanRefused(`${match.product.name} was never sold to this customer, so it cannot be returned.`);
      focusById(SCAN_ID);
      return;
    }
    const line = newLine(match.product.id, match.unitId ?? match.product.baseUnitId, lastReason);
    add(line);
    setSaid(`Added 1 ${work(line, pricing, currency).unit.name} ${match.product.name}.`);
    focusById(SCAN_ID);
  };

  /** Enter in a row: to the reason if it is missing, else the next item to count, else back to the scan box. */
  const next = (row: { line: ReturnLine; worked: WorkedLine }) => {
    if (row.worked.baseMilli > 0 && row.line.reason === '') {
      focusById(reasonId(row.line.key));
      return;
    }
    const following = row.line.bill ? lines[lines.indexOf(row.line) + 1] : undefined;
    focusById(following ? quantityId(following.key) : SCAN_ID);
  };

  const save = useMutation({
    mutationFn: createReturn,
    onSuccess: (note) => {
      queryClient.setQueryData(returnKey(note.id), note);
      returnsChanged();
      setSaved(note);
    },
    onError: async (error) => {
      // Refused because something moved: read it again, so what is shown is what will be saved.
      if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 422)) return;
      void queryClient.invalidateQueries({ queryKey: purchasesKey(customerId) });
      const bills = await Promise.all([...new Set(lines.flatMap((line) => line.bill?.id ?? []))].map((id) => fetchReturnableBill(id).catch(() => null)));
      const fresh = new Map(bills.flatMap((bill) => bill?.items ?? []).map((item) => [item.invoiceItemId, item]));
      setLines((current) =>
        current.map((line) => {
          const item = line.bill && fresh.get(line.bill.item.invoiceItemId);
          return item && line.bill ? { ...line, bill: { ...line.bill, item } } : line;
        }),
      );
    },
  });

  const submit = () => {
    if (save.isPending || saved) return;
    setTried(true);
    if (!customer) return focusById(CUSTOMER_ID);
    if (counted.length === 0) return focusById(lines[0] ? quantityId(lines[0].key) : SCAN_ID);
    const impossible = counted.find((row) => refused.has(row.line.key));
    if (impossible) return focusById(quantityId(impossible.line.key));
    const unexplained = counted.find((row) => row.line.reason === '');
    if (unexplained) return focusById(reasonId(unexplained.line.key));
    if (needsNotes && notes.trim() === '') return focusById(NOTES_ID);
    if (!purchases.data) return;
    if (cashWrong) return focusById(CASH_ID);
    save.mutate({
      customerId: customer.id,
      items: counted.map((row) => lineItem(row.line, pricing)),
      cashPaid: fromCents(cash),
      total: fromCents(total),
      notes: notes.trim() || null,
      clientRequestId,
    });
  };

  const leave = () => {
    if (counted.length > 0 && !leaving) {
      setLeaving(true);
      toast({ tone: 'warning', title: 'This return is not saved.', description: 'Press Cancel again to leave it.' });
      return;
    }
    goBack();
  };
  const goBack = () => {
    if (opening) navigate(`/sales-invoices/${opening.id}`);
    else if (can(PERMISSIONS.RETURNS_VIEW)) navigate('/sales-returns');
    else onAnother();
  };

  const dialogOpen = picker !== null || billsOpen || saved !== null;
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  useEffect(() => {
    if (dialogOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const control = event.ctrlKey || event.metaKey;
      const act =
        control && !event.shiftKey && !event.altKey && key === 'p'
          ? () => setPicker('')
          : control && key === 'enter'
            ? () => submitRef.current()
            : event.altKey && !control && key === 'a'
              ? () => setPicker('')
              : event.altKey && !control && key === 'b'
                ? () => setBillsOpen(true)
                : null;
      if (!act) return;
      event.preventDefault();
      act();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogOpen]);

  const customerOptions = useMemo(() => {
    const options = (customers.data ?? []).map((row) => ({
      value: row.id,
      label: row.name,
      description: [row.phone, row.address].filter(Boolean).join(', ') || undefined,
    }));
    // A bill's customer may no longer be active, and is still who it is returned for.
    return customer && !options.some((option) => option.value === customer.id)
      ? [{ value: customer.id, label: customer.name, description: undefined }, ...options]
      : options;
  }, [customers.data, customer]);

  if (customers.isPending || products.isPending) return <LoadingState label="Preparing the return…" />;
  if ((customers.isError && !customers.data) || (products.isError && !products.data)) {
    return (
      <ErrorState
        message={(customers.error ?? products.error)?.message ?? 'The return could not be opened.'}
        onRetry={() => {
          void customers.refetch();
          void products.refetch();
        }}
      />
    );
  }

  const owes = Number(purchases.data?.balance ?? 0);
  const cashShown = cashWrong !== '' && (settle === 'cash' || tried || toCents(cashIn) > 0);

  return (
    <>
      <PageHeading
        title="New return"
        description="Add what this customer bought from you and brought back. You don’t need the bill."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setBillsOpen(true)}>
              <ReceiptText aria-hidden className="h-4 w-4" />
              Add from a bill
              <KBD>Alt+B</KBD>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPicker('')}>
              <Keyboard aria-hidden className="h-4 w-4" />
              Find product
              <KBD>Ctrl+P</KBD>
            </Button>
          </div>
        }
      />

      {connection !== 'online' && (
        <div className="mb-6">
          <Callout tone="warning" size="md">
            A return can only be saved while connected, because it checks what was sold and the cash in hand.
          </Callout>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="grid min-w-0 grid-cols-1 gap-6">
          <Card>
            <CardBody className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="Customer" required error={tried && !customer ? 'Choose the customer. For a passer-by, choose Walk-in customer.' : undefined}>
                {(controlProps) => (
                  <div data-focus={CUSTOMER_ID}>
                    <Combobox
                      {...controlProps}
                      value={customerId}
                      onChange={(id) => {
                        const option = customerOptions.find((row) => row.value === id);
                        if (!option) return;
                        if (id !== customerId) chooseCustomer({ id, name: option.label });
                        // After the box has put the cursor back in itself.
                        setTimeout(() => focusNow(SCAN_ID), 0);
                      }}
                      options={customerOptions}
                      placeholder="Search customers…"
                      emptyMessage="No customer matches “{term}”."
                    />
                  </div>
                )}
              </Field>
              <div className="grid grid-cols-1 content-end gap-1 text-sm">
                {walkIn && <span className="text-ink-muted">No account, so the return is paid in cash.</span>}
                {customer && !walkIn && purchases.data && (
                  <>
                    <span className="text-ink-muted">{owes < 0 ? 'In advance with you' : 'Currently owes'}</span>
                    <span className="font-semibold tabular text-ink">{formatMoney(Math.abs(owes), currency)}</span>
                  </>
                )}
              </div>
              {purchases.isError && (
                <div className="sm:col-span-2">
                  <ErrorState message={purchases.error.message} onRetry={() => void purchases.refetch()} />
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Items returned"
              description="The price is what this customer last paid. You can change it."
              actions={
                lines.some((line) => line.bill) && (
                  <Button size="sm" variant="ghost" onClick={() => setLines(returnAll)}>
                    Return all of it
                  </Button>
                )
              }
            />
            <CardBody className="grid grid-cols-1 gap-3">
              <div className="rounded-md border border-line bg-surface-sunken p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Scan barcode or SKU" className="min-w-56 flex-1">
                    {(controlProps) => (
                      <Input
                        {...controlProps}
                        data-focus={SCAN_ID}
                        value={scan}
                        autoComplete="off"
                        placeholder="Scan, or type a code or name and press Enter"
                        onChange={(event) => setScan(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
                          event.preventDefault();
                          addByScan();
                        }}
                      />
                    )}
                  </Field>
                  <Button variant="secondary" onClick={addByScan}>
                    <ScanLine aria-hidden className="h-4 w-4" />
                    Add
                  </Button>
                </div>
                <p role="status" className="mt-1.5 text-body-sm text-ink-muted empty:hidden">
                  {said}
                </p>
                {scanRefused && (
                  <p role="alert" className="mt-1.5 text-body-sm font-medium text-destructive">
                    {scanRefused}
                  </p>
                )}
              </div>

              {tried && counted.length === 0 && <FormAlert>{lines.length === 0 ? 'Add a product and type how many came back.' : 'Type how many came back.'}</FormAlert>}

              {rows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line-strong px-5 py-9 text-center">
                  <p className="font-semibold text-ink">Nothing added yet</p>
                  <p className="mt-1 text-body-sm text-ink-muted">Scan it, or press Add product to choose the unit and quantity.</p>
                </div>
              ) : (
                <ul aria-label="Items returned" className="grid grid-cols-1 gap-2.5">
                  {rows.map((row) => (
                    <ReturnLineRow
                      key={row.line.key}
                      line={row.line}
                      worked={row.worked}
                      pricing={pricing}
                      currency={currency}
                      checking={checking}
                      refusal={refused.get(row.line.key)}
                      needsReason={tried && row.worked.baseMilli > 0 && row.line.reason === ''}
                      onChange={change}
                      onReason={(reason) => {
                        change(withReason(row.line, reason));
                        setLastReason(reason);
                      }}
                      onRemove={() => {
                        setLines((current) => current.filter((line) => line.key !== row.line.key));
                        focusById(SCAN_ID);
                      }}
                      onNext={() => next(row)}
                    />
                  ))}
                </ul>
              )}

              <div>
                <Button size="sm" variant="secondary" className="border-dashed max-sm:w-full" onClick={() => setPicker('')}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add product
                  <KBD>Alt+A</KBD>
                </Button>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody>
              <Field
                label={needsNotes ? 'Notes' : 'Notes (optional)'}
                required={needsNotes}
                error={tried && needsNotes && notes.trim() === '' ? 'You chose Other, so write the reason here.' : undefined}
              >
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    data-focus={NOTES_ID}
                    dir="auto"
                    maxLength={500}
                    autoComplete="off"
                    placeholder="Printed on the return note"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                )}
              </Field>
            </CardBody>
          </Card>
        </div>

        <Card id="return-summary" className="scroll-mt-20 lg:sticky lg:top-20">
          <CardHeader title="Return summary" />
          <CardBody className="grid grid-cols-1 gap-4">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-semibold text-ink">Return total</span>
              <span className="text-[1.375rem] font-extrabold leading-8 tracking-[-0.03em] text-ink tabular">{money(total)}</span>
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink">How do you give it back?</legend>
              <div className="grid grid-cols-1 gap-2">
                {!walkIn && (
                  <SettleOption value="balance" chosen={settle} onChoose={setSettle} label="Take off the balance">
                    {purchases.data
                      ? owes < 0
                        ? `${formatMoney(-owes, currency)} in advance now`
                        : `Owes ${formatMoney(owes, currency)} now`
                      : 'The customer owes you less'}
                  </SettleOption>
                )}
                <SettleOption value="cash" chosen={settle} onChoose={setSettle} label="Give cash">
                  {purchases.data ? `${formatMoney(purchases.data.cashInHand, currency)} cash in hand` : 'From the cash in hand'}
                </SettleOption>
                {!walkIn && (
                  <SettleOption
                    value="both"
                    chosen={settle}
                    onChoose={(value) => {
                      setSettle(value);
                      focusById(CASH_ID);
                    }}
                    label="Some of each"
                  >
                    Type the cash, the rest comes off the balance
                  </SettleOption>
                )}
              </div>
            </fieldset>
            {settle === 'both' && (
              <Field label="Cash given" error={cashShown ? cashWrong : undefined}>
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    data-focus={CASH_ID}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    className="text-[1.0625rem] font-bold tabular"
                    value={cashIn}
                    onChange={(event) => setCashIn(cleanNumber(event.target.value, 2))}
                  />
                )}
              </Field>
            )}
            {settle === 'cash' && cashShown && (
              <p role="alert" className="text-body-sm font-medium text-danger">
                {cashWrong}
              </p>
            )}

            {counted.length > 0 && (
              <WhatChanges
                rows={counted}
                total={total}
                money={money}
                balance={customer && !walkIn && purchases.data && balance > 0 ? { before: Math.round(owes * 100), off: balance } : null}
                drawer={purchases.data && cash > 0 && !cashWrong ? { before: inHand, out: cash } : null}
                seesCosts={can(PERMISSIONS.COSTS_VIEW)}
              />
            )}

            {save.isError && <FormAlert>{save.error.message}</FormAlert>}
            <div className="grid grid-cols-1 gap-2">
              <Button className="w-full" loading={save.isPending} disabled={checking} title="Save return (Ctrl+Enter)" onClick={submit}>
                {!save.isPending && <Check aria-hidden className="h-4 w-4" />}
                {save.isPending ? 'Saving…' : 'Save return'}
              </Button>
              <Button variant="secondary" className="w-full" disabled={save.isPending} onClick={leave}>
                Cancel
              </Button>
            </div>
          </CardBody>
        </Card>

        <div className="sticky bottom-0 z-sticky -mx-4 flex items-center justify-between gap-3 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8 lg:hidden">
          <div className="min-w-0">
            <span className="block text-caption text-ink-muted">Return total</span>
            <span className="block truncate text-body font-semibold text-ink tabular">{money(total)}</span>
          </div>
          <ButtonLink href="#return-summary" variant="primary" size="sm">
            Review and save
          </ButtonLink>
        </div>
      </div>

      {picker !== null && (
        <ReturnProductPicker
          products={products.data}
          pricing={pricing}
          lines={lines}
          currency={currency}
          initialTerm={picker}
          reason={lastReason}
          onAdd={add}
          onClose={() => {
            setPicker(null);
            focusById(SCAN_ID);
          }}
        />
      )}
      {billsOpen && (
        <ReturnBillDialog
          customer={walkIn ? null : customer}
          currency={currency}
          onPick={(bill) => {
            setBillsOpen(false);
            addBill(bill);
          }}
          onClose={() => setBillsOpen(false)}
        />
      )}
      {saved && <ReturnNoteDialog id={saved.id} saved onClose={goBack} />}
    </>
  );
}

function SettleOption({
  value,
  chosen,
  onChoose,
  label,
  children,
}: {
  value: Settle;
  chosen: Settle;
  onChoose: (value: Settle) => void;
  label: string;
  children: string;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition',
        value === chosen ? 'border-focus ring-1 ring-focus' : 'border-line hover:border-line-strong',
      )}
    >
      <input
        type="radio"
        name="return-settle"
        value={value}
        checked={value === chosen}
        onChange={() => onChoose(value)}
        className="mt-1 h-4 w-4 accent-[hsl(var(--focus))]"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink">{label}</span>
        <span className="block text-body-sm text-ink-muted">{children}</span>
      </span>
    </label>
  );
}

/** Says what saving will do to stock, the balance, cash and profit before it does it. */
function WhatChanges({
  rows,
  total,
  money,
  balance,
  drawer,
  seesCosts,
}: {
  rows: { line: ReturnLine; worked: WorkedLine }[];
  total: number;
  money: (cents: number) => string;
  balance: { before: number; off: number } | null;
  drawer: { before: number; out: number } | null;
  seesCosts: boolean;
}) {
  const kept = rows.filter((row) => row.line.restock);
  const lost = rows.filter((row) => !row.line.restock);
  const cost = (list: typeof rows) =>
    list.some((row) => row.worked.costCents === undefined) ? null : list.reduce((sum, row) => sum + (row.worked.costCents ?? 0), 0);
  const lostCost = cost(lost);
  const keptCost = cost(kept);
  // What is given back, less the worth of what is on the shelf again.
  const profit = keptCost === null || lostCost === null ? null : total - keptCost;
  const owe = (cents: number) => (cents < 0 ? `${money(-cents)} advance` : money(cents));
  const things = (list: typeof rows) =>
    list.map(({ line, worked }) => (
      <span key={line.key} className="block">
        <b className="font-semibold text-ink">
          {formatQuantity(line.quantity)} {worked.unit.name}
        </b>{' '}
        {worked.name}
      </span>
    ));
  const becomes = (before: string, after: string) => (
    <>
      <span className="text-ink-muted">{before} becomes </span>
      <b className="font-semibold text-ink">{after}</b>
    </>
  );

  return (
    <section aria-label="What will change">
      <h3 className="border-b border-line-subtle pb-2 text-sm font-medium text-ink">What will change</h3>
      <dl className="divide-y divide-line-subtle">
        {kept.length > 0 && <Change label="Goes back to stock">{things(kept)}</Change>}
        {lost.length > 0 && (
          <Change label="Not put back, counted as a loss">
            {things(lost)}
            {seesCosts && lostCost !== null && <span className="text-danger">Loss at cost {money(lostCost)}</span>}
          </Change>
        )}
        {balance && <Change label="Customer balance">{becomes(owe(balance.before), owe(balance.before - balance.off))}</Change>}
        {drawer && <Change label="Cash in hand">{becomes(money(drawer.before), money(drawer.before - drawer.out))}</Change>}
        {seesCosts && profit !== null && profit !== 0 && (
          <Change label="This month’s profit">
            <b className={cn('font-semibold', profit > 0 ? 'text-danger' : 'text-success')}>
              {money(Math.abs(profit))} {profit > 0 ? 'less' : 'more'}
            </b>
          </Change>
        )}
      </dl>
    </section>
  );
}

function Change({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2.5">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="text-body-sm tabular">{children}</dd>
    </div>
  );
}
