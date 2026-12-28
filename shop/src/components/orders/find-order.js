'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { findOrder } from '@/app/orders/actions';
import { useHydrated } from '@/stores/hydrated';
import { useOrders } from '@/stores/orders';
import { useShop } from '@/components/shop-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const digits = (text) => text.replace(/\D/g, '').slice(-10);

const SORRY = {
  missing: 'We could not find that order. Check the order number and the phone number.',
  wait: 'Too many tries. Wait an hour and try again, or call the shop.',
  failed: 'We could not reach the shop. Check your internet connection and try again.',
};

/** On samples only orders on this device can be found. */
export function FindOrder() {
  const { settings } = useShop();
  const router = useRouter();
  const [sorry, setSorry] = useState(null);
  const [busy, setBusy] = useState(false);
  // Sent before the page can answer it, the form would put the phone number in the web address.
  const ready = useHydrated();
  const id = useId();

  const findHere = (number, phone) => {
    const order = digits(phone) && useOrders.getState().orders.find((each) => each.number === number && digits(each.phone ?? '') === digits(phone));
    return order ? { order } : { missing: true };
  };

  const find = async (event) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const [number, phone] = [form.get('number').trim().toUpperCase(), form.get('phone')];
    setBusy(true);
    let answer;
    try {
      answer = settings.connected ? await findOrder({ number, phone }) : findHere(number, phone);
    } catch {
      answer = { failed: true };
    }
    setBusy(false);
    setSorry(answer.order ? null : Object.keys(answer)[0]);
    if (!answer.order) return;
    if (settings.connected) useOrders.getState().save([answer.order]);
    router.push(`/orders/${answer.order.number}`);
  };

  return (
    <form onSubmit={find} className="panel flex max-w-120 flex-col gap-4 p-4 lg:p-6">
      <p className="text-[15px] leading-5.5 text-quiet">
        Type the order number and the phone number it was placed with.
        {!settings.connected && ' In this test shop, only orders on this device can be found.'}
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-number`} className="text-[15px] font-semibold">
          Order number
        </label>
        <Input id={`${id}-number`} name="number" required autoComplete="off" autoCapitalize="characters" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-phone`} className="text-[15px] font-semibold">
          Phone number
        </label>
        <Input id={`${id}-phone`} name="phone" type="tel" inputMode="tel" autoComplete="tel" required />
      </div>
      {sorry && (
        <p role="alert" className="text-[15px] leading-5.5 font-medium text-rose">
          {SORRY[sorry]}
        </p>
      )}
      <Button type="submit" disabled={busy || !ready}>
        {busy ? 'Looking…' : 'Find the order'}
      </Button>
    </form>
  );
}
