import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { MessagePage } from '@/components/message-page';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <>
      <PhoneShopHeader />
      <MessagePage
        Icon={SearchX}
        title="We could not find that page."
        action={
          <Link href="/products" className={buttonVariants()}>
            See all products
          </Link>
        }
      >
        The address may be old, or the product is no longer sold here.
      </MessagePage>
      <BottomBar />
    </>
  );
}
