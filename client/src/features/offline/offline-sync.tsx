import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dismissToast, toast } from '@/lib/toast';
import { useSession } from '@/features/auth/session';
import { sessionQueryKey } from '@/features/auth/auth.api';
import { connectionState, markReachable, markUnreachable, pingServer, useConnection } from './connectivity';
import { loadOutbox, outboxSnapshot, pendingCount, syncOutbox } from './outbox';
import { nounFor, plural, registerSyncHandler, setOutboxPanelOpen } from './outbox-ui-state';
import { keepPictures } from './pictures';
import { loadSnapshots, setSnapshotOwner, snapshotSavedAt, withOfflineCopy } from './snapshots';
import {
  activeCustomerOptionsQueryKey,
  customerQueriesExceptPicker,
  fetchActiveCustomerOptions,
} from '@/features/invoices/customer-options';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import { activeRecoveryAreasQueryKey, fetchActiveRecoveryAreas } from '@/features/recovery/recovery.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { fetchUsers, usersQueryKey } from '@/features/users/users.api';
import { PERMISSIONS } from '@/features/auth/permissions';
import { activePaymentMethodsQueryKey } from '@/features/payment-methods/use-payment-methods';
import { activeBankAccountsQueryKey } from '@/features/bank-accounts/use-bank-accounts';
import { bankAccountActivityQueryKey } from '@/features/bank-accounts/bank-accounts.api';
import type { OutboxSale, SyncResult } from './outbox';

/**
 * The background half of offline selling: loads the outbox when the app opens,
 * sends it whenever the server can be reached, and says what happened.
 *
 * Mounted once, inside the authenticated shell, because sending needs a
 * session — the server records the sale against whoever is signed in, which is
 * also why only the signed-in user's own saved sales are sent.
 *
 * When it tries:
 *  - when the app opens, and when the browser reports the network is back;
 *  - every 30 seconds while anything is waiting (each sale also backs off on its
 *    own after a failed attempt, so a dead line is not hammered);
 *  - when the tab comes back into view;
 *  - when someone presses "Sync now".
 */

const SYNC_INTERVAL_MS = 30_000;
const PING_INTERVAL_MS = 15_000;
const SYNC_TOAST = 'outbox-sync';
const ATTENTION_TOAST = 'outbox-attention';
const CONNECTION_TOAST = 'connection';
/** A device copy older than this is refreshed in the background, even if the sale screen is never opened. */
const REFRESH_COPIES_AFTER_MS = 30 * 60_000;
/** Long enough after opening that the screen the user came for has loaded first. */
const REFRESH_COPIES_DELAY_MS = 15_000;

/** Where each device copy lives in the query cache: the same keys the sale screen reads. */
const SNAPSHOT_QUERY_KEYS = {
  customers: activeCustomerOptionsQueryKey,
  products: activeProductOptionsQueryKey,
  business: businessQueryKey,
  bookers: usersQueryKey({ status: 'active', pageSize: 100 }),
  paymentMethods: activePaymentMethodsQueryKey,
  bankAccounts: activeBankAccountsQueryKey,
  areas: activeRecoveryAreasQueryKey,
};

/** What the toast says went through, and where its button goes. */
function sentToast(sent: OutboxSale[]): { title: string; label: string; to: string } {
  const only = sent.length === 1 ? sent[0] : null;
  const noun = nounFor(sent);
  if (noun === 'order') {
    return { title: `${plural(sent.length, 'saved order')} sent to the office`, label: 'View orders', to: '/order-booking?tab=mine' };
  }
  return {
    title: `${plural(sent.length, `saved ${noun}`)} synced`,
    label: only ? 'View invoice' : 'View invoices',
    to: only?.invoiceId ? `/sales-invoices/${only.invoiceId}` : '/sales-invoices',
  };
}

function describeNumbers(sales: OutboxSale[]): string {
  const numbers = sales.map((sale) => sale.invoiceNumber).filter((value): value is string => Boolean(value));
  if (numbers.length <= 3) return numbers.join(', ');
  return `${numbers[0]} to ${numbers[numbers.length - 1]}`;
}

export function OfflineSync() {
  const { user, can } = useSession();
  const userId = user?.id;
  const canSell = can(PERMISSIONS.INVOICES_CREATE);
  const canBook = can(PERMISSIONS.ORDERS_BOOK);
  /** Either works offline, from the same copies of the customers and products. */
  const worksOffline = canSell || canBook;
  const canNameBooker = can(PERMISSIONS.USERS_MANAGE);

  // During render, not in an effect: the sale screen starts its fetches in its
  // own effects, which run before this component's, and those fetches are the
  // ones that should be kept.
  setSnapshotOwner(userId ?? null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const connection = useConnection();

  const report = useCallback(
    (result: SyncResult, announced: boolean) => {
      if (result.synced.length > 0) {
        markReachable();
        // Synced sales moved stock, the ledger and the cash: everything that
        // shows those is refetched, exactly as after a sale made online.
        for (const key of ['invoices', 'stock', 'products', 'payments', 'bookings']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
        void queryClient.invalidateQueries(customerQueriesExceptPicker);
        // A synced sale's payment may have gone through a bank account.
        void queryClient.invalidateQueries({ queryKey: bankAccountActivityQueryKey });
        const sent = sentToast(result.synced);
        toast({
          id: SYNC_TOAST,
          tone: 'success',
          title: sent.title,
          description: describeNumbers(result.synced),
          action: { label: sent.label, onClick: () => navigate(sent.to) },
        });
      } else if (announced) {
        dismissToast(SYNC_TOAST);
      }

      if (result.attention.length > 0) {
        markReachable();
        toast({
          id: ATTENTION_TOAST,
          tone: 'danger',
          title: `${plural(result.attention.length, nounFor(result.attention))} could not be saved on the server`,
          description: result.attention[0]?.lastError ?? undefined,
          action: { label: 'Review', onClick: () => setOutboxPanelOpen(true) },
          duration: null,
        });
      }

      if (result.unreachable) markUnreachable();

      if (result.needsSignIn) {
        toast({
          id: 'outbox-signin',
          tone: 'warning',
          title: 'Sign in again to send what is saved on this device',
          description: 'They are safe on this device and will be sent after you sign in.',
          duration: null,
        });
        // Refetching the session is what makes the app notice it ended and take
        // the user to sign in.
        void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      }
    },
    [navigate, queryClient],
  );

  const run = useCallback(
    async (force: boolean) => {
      if (!userId || connectionState() === 'offline') return;
      const waiting = pendingCount(outboxSnapshot(), userId);
      if (waiting === 0) return;
      if (force) {
        const noun = nounFor(outboxSnapshot().filter((sale) => sale.userId === userId && sale.status !== 'synced'));
        toast({ id: SYNC_TOAST, tone: 'info', title: `Sending ${plural(waiting, `saved ${noun}`)}…`, duration: null });
      }
      try {
        const result = await syncOutbox(userId, { force });
        if (result.skipped) {
          // Another tab holds the sync; it will report there.
          if (force) dismissToast(SYNC_TOAST);
          return;
        }
        report(result, force);
      } catch {
        // Storage itself failed. The sales are where they were; try later.
        if (force) dismissToast(SYNC_TOAST);
      }
    },
    [report, userId],
  );

  useEffect(() => registerSyncHandler(run), [run]);

  // Open: put this device's copies in front of the sale screen.
  useEffect(() => {
    if (!userId || !worksOffline) return;
    void loadSnapshots(userId, queryClient, SNAPSHOT_QUERY_KEYS).catch(() => undefined);
  }, [queryClient, userId, worksOffline]);

  // Keep the copies fresh even for someone who has not opened the sale screen
  // lately, so the day the line drops they are not a week old. Once, a while
  // after opening, and only when the copy is stale.
  useEffect(() => {
    if (!userId || !worksOffline) return;
    const timer = setTimeout(() => {
      if (connectionState() !== 'online') return;
      const stale = (name: 'customers' | 'products') => {
        const savedAt = snapshotSavedAt(name);
        return savedAt === null || Date.now() - savedAt > REFRESH_COPIES_AFTER_MS;
      };
      if (stale('customers')) {
        void queryClient.prefetchQuery({
          queryKey: SNAPSHOT_QUERY_KEYS.customers,
          queryFn: ({ signal }) => withOfflineCopy('customers', () => fetchActiveCustomerOptions(signal)),
        });
      }
      const products = stale('products')
        ? queryClient.prefetchQuery({
            queryKey: SNAPSHOT_QUERY_KEYS.products,
            queryFn: ({ signal }) => withOfflineCopy('products', () => fetchActiveProductOptions(signal)),
          })
        : Promise.resolve();
      // The order page is shown to shopkeepers, so its pictures have to be there too.
      if (canBook) {
        void products.then(() => {
          const options = queryClient.getQueryData<ProductOption[]>(SNAPSHOT_QUERY_KEYS.products);
          return keepPictures((options ?? []).map((product) => product.imagePath));
        });
        void queryClient.prefetchQuery({
          queryKey: SNAPSHOT_QUERY_KEYS.areas,
          queryFn: ({ signal }) => withOfflineCopy('areas', () => fetchActiveRecoveryAreas(signal)),
        });
      }
      void queryClient.prefetchQuery({
        queryKey: SNAPSHOT_QUERY_KEYS.business,
        queryFn: ({ signal }) => withOfflineCopy('business', () => fetchBusiness(signal)),
      });
      if (canNameBooker) {
        void queryClient.prefetchQuery({
          queryKey: SNAPSHOT_QUERY_KEYS.bookers,
          queryFn: ({ signal }) =>
            withOfflineCopy('bookers', () =>
              fetchUsers({ search: '', status: 'active', roleId: 'all', page: 1, pageSize: 100 }, signal),
            ),
        });
      }
    }, REFRESH_COPIES_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canBook, canNameBooker, queryClient, userId, worksOffline]);

  // Open: read what this device has saved, then try to send it.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadOutbox()
      .then(() => {
        if (!cancelled) return run(true);
      })
      .catch(() => {
        /* No offline storage in this browser; online selling is unaffected. */
      });
    return () => {
      cancelled = true;
    };
  }, [run, userId]);

  // Connection changes: say so, and send as soon as it is back.
  const previous = useRef(connection);
  useEffect(() => {
    const was = previous.current;
    previous.current = connection;
    if (was === connection) return;

    if (connection === 'online') {
      const waiting = pendingCount(outboxSnapshot(), userId);
      if (waiting === 0) {
        toast({ id: CONNECTION_TOAST, tone: 'success', title: 'Back online', duration: 3_000 });
      } else {
        dismissToast(CONNECTION_TOAST);
        void run(true);
      }
    } else if (was === 'online') {
      toast({
        id: CONNECTION_TOAST,
        tone: 'offline',
        title: connection === 'offline' ? 'You are offline' : 'Cannot reach the server',
        description: `New ${canSell ? 'sales' : 'orders'} are saved on this device and sent automatically when the connection is back.`,
        duration: 8_000,
      });
    }
  }, [canSell, connection, run, userId]);

  // Steady retries while anything waits.
  useEffect(() => {
    const timer = setInterval(() => void run(false), SYNC_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [run]);

  // While the server is unreachable on a network that claims to be up, nothing
  // else would notice it coming back if no sale is waiting: ask it directly.
  useEffect(() => {
    if (connection !== 'unreachable') return;
    const timer = setInterval(() => {
      void pingServer().then((up) => {
        if (up) markReachable();
      });
    }, PING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [connection]);

  return null;
}
