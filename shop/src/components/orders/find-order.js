'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useOrders } from '@/stores/orders';
import { useShop } from '@/components/shop-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const digits = (text) => text.replace(/\D/g, '').slice(-10);

/** Until the shop is connected to the POS, only orders on this device can be found. */
export function FindOrder() {
  const { settings } = useShop();
  const router = useRouter();
  const [missing, setMissing] = useState(false);
  const id = useId();

  const find = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const number = form.get('number').trim().toUpperCase();
    const phone = digits(form.get('phone'));
    const found = phone && useOrders.getState().orders.find((order) => order.number === number && digits(order.phone ?? '') === phone);
    setMissing(!found);
    if (found) router.push(`/orders/${found.number}`);
  };

  return (
    <form onSubmit={find} className="panel flex max-w-120 flex-col gap-4 p-4 lg:p-6">
      <p className="text-[15px] leading-5.5 text-quiet">
        Type the order number and the phone number it was placed with.
        {!settings.live && ' In this test shop, only orders on this device can be found.'}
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
      {missing && (
        <p role="alert" className="text-[15px] leading-5.5 font-medium text-rose">
          No order matches. Check the order number and the phone number.
        </p>
      )}
      <Button type="submit">Find the order</Button>
    </form>
  );
}
