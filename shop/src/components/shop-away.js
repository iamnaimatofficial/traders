import { Suspense } from 'react';
import { connection } from 'next/server';
import { Store } from 'lucide-react';
import { AWAY_MARK } from '@/lib/paths';
import { settings } from '@/lib/settings';
import { buttonVariants } from '@/components/ui/button';
import { Logo } from '@/components/layout/logo';
import { MessagePage } from '@/components/message-page';
import { OpenWhenReady } from '@/components/open-when-ready';

/** Product and category pages take their title from the address, which Next.js only allows on a page with a live part. This is that part. */
async function Live() {
  await connection();
  return null;
}

/** In place of every page while the shop has no products to show, because the POS has not answered since it was built. */
export const ShopAway = () => (
  <>
    <meta name="robots" content="noindex" />
    <meta name="shop" content={AWAY_MARK} />
    <header className="border-b border-line bg-white">
      <div className="wrap flex py-2.5">
        <Logo />
      </div>
    </header>
    <MessagePage
      Icon={Store}
      title="The shop is not available right now."
      action={
        <div className="flex flex-wrap justify-center gap-3">
          <OpenWhenReady />
          {settings.phone && (
            <a href={`tel:${settings.phone}`} className={buttonVariants({ variant: 'outline' })}>
              Call the shop
            </a>
          )}
        </div>
      }
    >
      Your cart and orders are safe. This page opens by itself when the shop is back.
    </MessagePage>
    <Suspense fallback={null}>
      <Live />
    </Suspense>
  </>
);
