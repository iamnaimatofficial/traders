import Link from 'next/link';
import { getShop } from '@/data/catalogue';
import { inkOf } from '@/lib/banner';
import { formatRupees } from '@/lib/money';
import { cn } from '@/lib/utils';

const PLACE = { left: 'text-left', center: 'text-center', right: 'text-right' };

const own = (minimumOrder, palette) => ({ text: ['Cash on delivery.', minimumOrder > 0 && `Smallest order ${formatRupees(minimumOrder)}.`].filter(Boolean).join(' '), pos: 'left', bg: palette.main, ink: 'auto' });

/** The owner writes this line in the POS. Until then it says what every customer asks first. */
export async function TopLine() {
  const { design, minimumOrder, palette, business } = await getShop();
  const [phone] = business.phones;
  const line = design ? design.line : own(minimumOrder, palette);
  const { bg, pos } = line ?? { bg: palette.main, pos: 'left' };
  return (
    <aside aria-label="From the shop" style={{ background: bg, color: inkOf(line ?? { bg, ink: 'auto' }, palette) }} className={cn('text-[13px] leading-4.5', !line && 'max-lg:hidden')}>
      <div className={cn('wrap grid min-h-9 items-center gap-6', pos === 'center' ? 'lg:grid-cols-[1fr_minmax(0,auto)_1fr]' : 'lg:grid-cols-[minmax(0,1fr)_auto]')}>
        <p dir="auto" className={cn('min-w-0 py-1.5 wrap-anywhere', PLACE[pos], pos === 'center' && 'lg:col-start-2')}>
          {line?.text}
        </p>
        <div className="flex justify-end gap-6 whitespace-nowrap max-lg:hidden">
          <Link href="/orders/find" className="flex min-h-9 items-center underline-offset-3 hover:underline">
            Find an order
          </Link>
          {phone && (
            <a href={phone.href} className="flex min-h-9 items-center underline-offset-3 hover:underline">
              Call {phone.text}
            </a>
          )}
        </div>
      </div>
    </aside>
  );
}
