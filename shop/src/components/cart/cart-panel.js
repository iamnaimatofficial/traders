'use client';

import { useLayoutEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { CartView } from './cart-view';

/** The cart over the page the customer is on. Its address is /cart, so the Back button closes it. */
export function CartPanel() {
  const router = useRouter();
  const [open, setOpen] = useState(true);

  // Next.js keeps a page it leaves. The next time this one is shown, the panel must be open again.
  useLayoutEffect(() => () => setOpen(true), []);

  return (
    <Sheet open={open} onOpenChange={setOpen} onOpenChangeComplete={(isOpen) => !isOpen && router.back()}>
      <SheetContent showCloseButton={false} className="overflow-y-auto px-4 lg:max-w-115 lg:px-6">
        <div className="sticky top-0 z-10 -mx-4 flex border-b border-line items-center justify-between bg-white py-2.5 pr-2 pl-4 lg:-mx-6 lg:pt-4 lg:pr-3.5 lg:pl-6">
          <SheetTitle>Your cart</SheetTitle>
          <SheetClose aria-label="Close cart" className="grid size-11 place-items-center rounded-control hover:bg-tint">
            <X aria-hidden="true" className="size-6" />
          </SheetClose>
        </div>
        <CartView
          leave={
            <Link href="/products" className={buttonVariants({ variant: 'quiet', size: 'sm', className: 'mt-1 w-full' })}>
              Continue shopping
            </Link>
          }
        />
      </SheetContent>
    </Sheet>
  );
}
