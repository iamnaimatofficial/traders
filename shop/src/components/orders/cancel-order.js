'use client';

import { useLayoutEffect, useState } from 'react';
import { cancelOrder, readOrders } from '@/app/orders/actions';
import { useOrders } from '@/stores/orders';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useShop } from '@/components/shop-provider';

const SORRY = {
  late: 'The shop has already started on this order. Call the shop to cancel it.',
  failed: 'We could not reach the shop. Check your internet connection and try again.',
};

export function CancelOrder({ order }) {
  const { connected } = useShop().settings;
  const { cancel, save } = useOrders.getState();
  const [asking, setAsking] = useState(false);
  const [sorry, setSorry] = useState(null);
  const [busy, setBusy] = useState(false);

  const open = (on) => {
    setAsking(on);
    setSorry(null);
  };

  const askTheShop = async () => {
    setBusy(true);
    let answer;
    try {
      answer = await cancelOrder(order);
    } catch {
      answer = { failed: true };
    }
    setBusy(false);
    if (!answer.order) return setSorry(answer.late ? 'late' : 'failed');
    open(false);
    save([answer.order]);
  };

  // Closed after "already started": the page then shows how far the shop is.
  const close = async () => {
    const late = sorry === 'late';
    open(false);
    const answer = late && (await readOrders([order]).catch(() => null));
    if (answer?.orders) save(answer.orders);
  };

  // Next.js keeps a page it leaves. The question must not be waiting when the customer comes back.
  useLayoutEffect(() => () => open(false), []);

  return (
    <AlertDialog open={asking} onOpenChange={(on) => (on ? open(true) : close())}>
      <AlertDialogTrigger render={<Button variant="danger" />}>Cancel order</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
          <AlertDialogDescription role={sorry ? 'alert' : undefined}>{sorry ? SORRY[sorry] : `The shop will not prepare ${order.number}. You can order the same things again later.`}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm">{sorry === 'late' ? 'Close' : 'Keep the order'}</AlertDialogCancel>
          {sorry !== 'late' && (
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (connected) return askTheShop();
                cancel(order.number);
                open(false);
              }}
            >
              {busy ? 'Cancelling…' : 'Yes, cancel it'}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
