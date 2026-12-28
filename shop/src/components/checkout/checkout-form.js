'use client';

import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Banknote, Store, TriangleAlert, Truck } from 'lucide-react';
import { placeOrder } from '@/app/checkout/actions';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { useOrders } from '@/stores/orders';
import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { EmptyCart, TooSmall } from '@/components/cart/cart-view';
import { OrderLines } from '@/components/orders/order-lines';
import { useCartLines } from '@/components/shop-provider';
import { Slip, Total } from '@/components/slip';

const PAY = {
  deliver: { title: 'Cash on delivery', text: 'Pay cash when it is delivered.' },
  collect: { title: 'Pay when you collect', text: 'Pay cash when you collect it.' },
};

const Section = ({ title, children }) => (
  <section className="panel flex flex-col gap-3.5 p-4 lg:p-6">
    <h2 className="text-lg leading-6 font-bold tracking-[-0.013em]">{title}</h2>
    {children}
  </section>
);

function Field({ label, optional, error, as: As = Input, ...props }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[15px] leading-5 font-semibold">
        {label}
        {optional && <span className="font-normal text-quiet"> (optional)</span>}
      </label>
      <As id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} aria-required={!optional} {...props} />
      {error && (
        <p id={`${id}-error`} className="text-sm leading-5 font-medium text-rose">
          {error}
        </p>
      )}
    </div>
  );
}

const Way = ({ value, current, onChange, Icon, title, children }) => (
  <label className="flex flex-col gap-1.5 rounded-[13px] px-3.5 py-3.25 text-sm leading-4.75 text-quiet inset-ring inset-ring-choice has-checked:inset-ring-2 has-checked:inset-ring-navy has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-mint">
    <input type="radio" name="how" value={value} checked={current === value} onChange={() => onChange(value)} className="sr-only" />
    <Icon aria-hidden="true" className="size-6 text-ink" />
    <span>
      <strong className="block text-[15px] leading-5 text-ink">{title}</strong>
      {children}
    </span>
  </label>
);

const Notice = ({ children, ...props }) => (
  <div role="alert" tabIndex={-1} {...props} className="flex scroll-mt-24 gap-2.5 rounded-xl bg-amber-tint px-3.5 py-3 text-[15px] leading-5.25 text-amber">
    <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
    <div>{children}</div>
  </div>
);

const NO_ANSWER = {};

// Longer than the shop itself waits for the POS. After this it is the connection that hangs.
const PATIENCE = 25_000;

const focusOnce = (element) => element?.focus();

function Form({ cart }) {
  const router = useRouter();
  const form = useRef(null);
  const notice = useRef(null);
  const shown = useRef(null);
  const items = useCart((state) => state.items);
  const requestId = useCart((state) => state.requestId);
  const note = useCart((state) => state.note);
  const { details, add, remember } = useOrders.getState();
  const [fields, setFields] = useState(() => ({ how: 'deliver', name: '', phone: '', address: '', notes: '', ...details }));
  const [agreed, setAgreed] = useState(null);
  const [hangs, setHangs] = useState(false);
  const set = (name) => (event) => setFields((now) => ({ ...now, [name]: event.target.value }));

  const typed = (data) => {
    const [how, name, phone, address, notes] = ['how', 'name', 'phone', 'address', 'notes'].map((field) => data.get(field) ?? '');
    return { how, name, phone, address: address || details?.address || '', notes };
  };

  const [latest, send, sending] = useActionState(async (_previous, data) => {
    const about = data.get('requestId');
    let result;
    try {
      result = await placeOrder(null, data);
    } catch {
      return { failed: true, about };
    }
    if (result.order) {
      // The notes were about this order only.
      remember({ ...typed(data), notes: '' });
      add(result.order);
      router.replace(`/orders/${result.order.number}/placed`);
    }
    if (result.problems) {
      // The cart comes first now. Nothing should have to be typed again afterwards.
      remember(typed(data));
      const price = result.problems.find((problem) => problem.kind === 'price');
      startTransition(() => {
        if (price) setAgreed({ about, total: price.total });
        note(about, result.problems);
      });
    }
    return { ...result, about };
  }, NO_ANSWER);

  // An answer about an earlier cart says nothing about this one.
  const answer = latest.about === requestId ? latest : NO_ANSWER;
  const errors = answer.errors ?? {};
  const newPrice = answer.problems?.some((problem) => problem.kind === 'price');
  const busy = sending || Boolean(answer.order);
  const total = agreed?.about === requestId ? agreed.total : cart.total;
  const pay = PAY[fields.how];

  // On its own clock: while an answer is awaited, React holds back everything that depends on it.
  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(setHangs, PATIENCE, true);
    return () => {
      clearTimeout(timer);
      setHangs(false);
    };
  }, [sending]);

  // Takes the customer to the first thing to put right, once for each answer.
  useEffect(() => {
    if (shown.current === answer) return;
    shown.current = answer;
    (notice.current ?? form.current?.querySelector('[aria-invalid="true"]'))?.focus();
  }, [answer]);

  const submit = (event) => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    data.set('items', JSON.stringify(items));
    data.set('requestId', requestId);
    data.set('expectedTotal', total);
    startTransition(() => send(data));
  };

  const button = (
    <Button type="submit" size="lg" aria-disabled={busy} className="w-full justify-between text-[17px] aria-disabled:opacity-70 lg:min-h-14 lg:justify-center">
      <span>{busy ? 'Placing your order…' : 'Place order'}</span>
      <span className="lg:hidden">{formatRupees(total)}</span>
    </Button>
  );

  return (
    <form ref={form} noValidate onSubmit={submit} className="flex flex-1 flex-col lg:grid lg:grid-cols-[1fr_25rem] lg:items-start lg:gap-7">
      <div className="flex flex-1 flex-col gap-3.5 pb-4 lg:gap-4 lg:pb-0">
        {hangs && (
          <Notice ref={focusOnce}>
            <strong>We could not confirm your order.</strong> Your connection is not answering.{' '}
            <button
              type="button"
              onClick={() => {
                remember(typed(new FormData(form.current)));
                window.location.reload();
              }}
              className="font-bold underline underline-offset-3"
            >
              Open this page again
            </button>{' '}
            and press Place order. The same cart is never ordered twice, so do not change it first.
          </Notice>
        )}
        {answer.failed && !sending && (
          <Notice ref={notice}>
            <strong>We could not confirm your order.</strong> Check your internet connection and press Place order again. The same cart is never ordered twice, so do not change it first.
          </Notice>
        )}
        {answer.wait && (
          <Notice ref={notice}>
            <strong>Too many orders from this connection.</strong> Wait a while and try again, or call the shop.
          </Notice>
        )}
        {errors.items && <Notice ref={notice}>{errors.items}</Notice>}
        {answer.problems &&
          (newPrice ? (
            <Notice ref={notice}>
              <strong>A price has changed.</strong> The total is now {formatRupees(total)}. Press Place order if that is fine.
            </Notice>
          ) : (
            <Notice ref={notice}>
              <strong>Something in your cart has changed.</strong>{' '}
              <Link href="/cart" className="font-bold underline underline-offset-3">
                Look at your cart
              </Link>{' '}
              before you order.
            </Notice>
          ))}

        <Section title="How do you want it?">
          <div role="radiogroup" aria-label="How do you want it?" className="grid grid-cols-2 gap-2.5">
            <Way value="deliver" current={fields.how} onChange={(how) => setFields({ ...fields, how })} Icon={Truck} title="Deliver to me">
              We bring it to you
            </Way>
            <Way value="collect" current={fields.how} onChange={(how) => setFields({ ...fields, how })} Icon={Store} title="I will collect">
              From our shop
            </Way>
          </div>
        </Section>

        <Section title="Your details">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Name or shop name" name="name" autoComplete="name" value={fields.name} onChange={set('name')} error={errors.name} />
            <Field label="Phone number" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0321 1234567" value={fields.phone} onChange={set('phone')} error={errors.phone} />
          </div>
          {fields.how === 'deliver' && <Field as={Textarea} rows={2} label="Delivery address" name="address" autoComplete="street-address" value={fields.address} onChange={set('address')} error={errors.address} />}
          <Field as={Textarea} rows={1} label="Notes" optional name="notes" placeholder="Anything the shop should know" value={fields.notes} onChange={set('notes')} error={errors.notes} className="min-h-12" />
        </Section>

        <Section title="Payment">
          <div className="flex items-center gap-3.5 rounded-[13px] bg-leaf-tint px-4 py-3.5 text-sm leading-5 text-[#35413d]">
            <Banknote aria-hidden="true" className="size-6.5 shrink-0 text-leaf" />
            <p>
              <strong className="block text-[15px] text-ink">{pay.title}</strong>
              Nothing to pay now.
            </p>
          </div>
        </Section>

        <div className="panel flex items-center justify-between gap-3 px-4 py-3.5 text-[15px] leading-5.25 text-quiet lg:hidden">
          <p>
            <strong className="block text-ink">
              {count(cart.lines.length, 'item')}, {formatRupees(total)}
            </strong>
            {pay.text}
          </p>
          <Link href="/cart" className={buttonVariants({ variant: 'quiet', size: 'sm', className: '-mr-2 px-2' })}>
            Change
          </Link>
        </div>
      </div>

      <div className="max-lg:sticky max-lg:bottom-0 max-lg:-mx-4 max-lg:bg-white max-lg:px-4 max-lg:pt-3 max-lg:pb-[max(1.125rem,env(safe-area-inset-bottom))] max-lg:shadow-[0_-1px_0_var(--color-line)]">
        <aside aria-label="Order summary" className="pb-4 max-lg:hidden">
          <Slip className="px-5 pt-5 pb-3.5">
            <h2 className="pb-1.5 text-[19px] leading-6.5 font-bold tracking-[-0.015em]">Order summary</h2>
            <OrderLines lines={cart.lines.map(({ key, product, unit, quantity, sum }) => ({ key, name: product.name, unitName: unit.word, price: unit.price, quantity, sum }))} />
            <Total amount={formatRupees(total)} />
            <p className="text-[15px] leading-5.5 text-quiet">{pay.text}</p>
          </Slip>
        </aside>
        {button}
        <p className="pt-2.5 text-center text-sm leading-5 text-quiet">You can cancel until the shop confirms it.</p>
      </div>
    </form>
  );
}

export function CheckoutForm() {
  const cart = useCartLines();
  const ready = useHydrated();

  if (!ready) {
    return (
      <div role="status" aria-busy="true" aria-label="Opening checkout" className="flex flex-col gap-4 lg:max-w-190">
        <Skeleton className="h-36" />
        <Skeleton className="h-64" />
        <Skeleton className="h-28" />
      </div>
    );
  }
  if (cart.count === 0) {
    return (
      <EmptyCart
        browse={
          <Link href="/products" className={buttonVariants({ variant: 'outline' })}>
            See products
          </Link>
        }
      />
    );
  }
  if (cart.problems.length > 0) {
    const small = cart.problems.find((problem) => problem.kind === 'minimum');
    return (
      <div className="flex max-w-140 flex-col items-start gap-4">
        <Notice>
          {small ? (
            <TooSmall problem={small} />
          ) : (
            <>
              <strong>Something in your cart has changed.</strong> Settle it in the cart, then come back to order.
            </>
          )}
        </Notice>
        <Link href={small ? '/products' : '/cart'} className={buttonVariants()}>
          {small ? 'Add more products' : 'Look at your cart'}
        </Link>
      </div>
    );
  }
  return <Form cart={cart} />;
}
