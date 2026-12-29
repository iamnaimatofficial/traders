import Link from 'next/link';
import { getShop } from '@/data/catalogue';
import { NAVY, inkOf } from '@/lib/banner';
import { formatRupees } from '@/lib/money';
import { settings } from '@/lib/settings';
import { cn } from '@/lib/utils';

const PLACE = { left: 'text-left', center: 'text-center', right: 'text-right' };

const own = (minimumOrder) => ({ text: ['Cash on delivery.', minimumOrder > 0 && `Smallest order ${formatRupees(minimumOrder)}.`].filter(Boolean).join(' '), pos: 'left', bg: NAVY, ink: 'auto' });

/** The owner writes this line in the POS. Until then it says what every customer asks first. */
export async function TopLine() {
  const { design, minimumOrder } = await getShop();
  const line = design ? design.line : own(minimumOrder);
  const { bg, pos } = line ?? { bg: NAVY, pos: 'left' };
  return (
    <aside aria-label="From the shop" style={{ background: bg, color: inkOf(line ?? { bg, ink: 'auto' }) }} className={cn('text-[13px] leading-4.5', !line && 'max-lg:hidden')}>
      <div className={cn('wrap grid min-h-9 items-center gap-6', pos === 'center' ? 'lg:grid-cols-[1fr_minmax(0,auto)_1fr]' : 'lg:grid-cols-[minmax(0,1fr)_auto]')}>
        <p dir="auto" className={cn('min-w-0 py-1.5 wrap-anywhere', PLACE[pos], pos === 'center' && 'lg:col-start-2')}>
          {line?.text}
        </p>
        <div className="flex justify-end gap-6 whitespace-nowrap max-lg:hidden">
          <Link href="/orders/find" className="flex min-h-9 items-center underline-offset-3 hover:underline">
            Find an order
          </Link>
          {settings.phone && (
            <a href={`tel:${settings.phone}`} className="flex min-h-9 items-center underline-offset-3 hover:underline">
              Call {settings.phone}
            </a>
          )}
        </div>
      </div>
    </aside>
  );
}
