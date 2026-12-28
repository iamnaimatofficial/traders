'use client';

import { useLayoutEffect, useState } from 'react';
import { useOrders } from '@/stores/orders';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export function CancelOrder({ order }) {
  const cancel = useOrders((state) => state.cancel);
  const [asking, setAsking] = useState(false);

  // Next.js keeps a page it leaves. The question must not be waiting when the customer comes back.
  useLayoutEffect(() => () => setAsking(false), []);

  return (
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogTrigger render={<Button variant="danger" />}>Cancel order</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
          <AlertDialogDescription>The shop will not prepare {order.number}. You can order the same things again later.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="sm">Keep the order</AlertDialogCancel>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              cancel(order.number);
              setAsking(false);
            }}
          >
            Yes, cancel it
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
