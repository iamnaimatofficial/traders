'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { WHITE, buttonColours, inkOf } from '@/lib/banner';
import { cn } from '@/lib/utils';
import { RepeatLastOrder } from '@/components/orders/last-order';
import { Shelf } from './shelf';

const NEXT_AFTER = 7000;
const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' };
const SIDE = { left: 'justify-start', center: 'justify-center', right: 'justify-end' };

function Words({ item, className, style }) {
  const { heading, text, button, href, pos } = item;
  return (
    <div style={style} className={className}>
      {heading && (
        <h2 dir="auto" className="text-[26px] leading-8 font-extrabold tracking-[-0.025em] text-balance wrap-anywhere lg:text-[40px] lg:leading-12">
          {button ? (
            heading
          ) : (
            <Link href={href} className="underline-offset-4 hover:underline">
              {heading}
            </Link>
          )}
        </h2>
      )}
      {text && (
        <p dir="auto" className="pt-2 text-[15px] leading-5.5 wrap-anywhere lg:pt-3.5 lg:text-[17px] lg:leading-6.5">
          {text}
        </p>
      )}
      <div className={cn('flex flex-wrap gap-2.5 pt-4 empty:hidden lg:gap-3 lg:pt-6', SIDE[pos])}>
        {button && (
          <Link href={href} style={buttonColours(item)} className="inline-flex min-h-11.5 items-center rounded-control px-5 font-bold hover:opacity-90 lg:min-h-12.5 lg:px-5.5">
            {button}
          </Link>
        )}
        <RepeatLastOrder variant={inkOf(item) === WHITE ? 'onNavy' : 'outline'} className="min-h-11.5 hover:bg-transparent hover:underline lg:min-h-12.5" />
      </div>
    </div>
  );
}

function PictureBanner({ item, first }) {
  const { picture, phonePicture, alt, heading, text, button, href, pos, bg } = item;
  const loading = first ? { loading: 'eager', fetchPriority: 'high' } : { loading: 'lazy' };
  const words = heading || text || button;
  // Without a heading or a button there is no other link.
  const opens = !heading && !button;
  const whole = <Image src={picture} alt={alt} fill sizes={phonePicture ? '(min-width: 64rem) 100vw, 1px' : '100vw'} className={cn('object-cover', phonePicture && 'max-lg:hidden')} {...loading} />;
  return (
    <div className={cn('relative flex w-full items-center bg-tint', phonePicture ? 'max-lg:aspect-square' : 'max-lg:min-h-52 max-lg:aspect-[1600/900]', 'lg:aspect-[1600/520] lg:max-h-130')}>
      {!opens ? (
        whole
      ) : (
        <Link href={href} aria-label={alt || 'See the offer'} className="absolute inset-0 -outline-offset-4">
          {whole}
        </Link>
      )}
      {phonePicture && <Image src={phonePicture} alt={alt} fill sizes="(min-width: 64rem) 1px, 100vw" className="pointer-events-none object-cover lg:hidden" {...loading} />}
      {words && (
        <div className={cn('wrap relative flex py-4', SIDE[pos], opens && 'pointer-events-none')}>
          <Words item={item} className={cn('max-w-[80%] rounded-card px-4 py-3.5 lg:max-w-[60%] lg:px-7 lg:py-6', ALIGN[pos])} style={{ background: bg }} />
        </div>
      )}
    </div>
  );
}

function Slide({ item, first }) {
  if (item.style === 'picture') return <PictureBanner item={item} first={first} />;
  const { products, pos, bg } = item;
  const beside = products.length > 0 && pos !== 'center';
  return (
    <div className={cn('wrap flex flex-col justify-center gap-5 py-6 lg:gap-10 lg:py-9', beside && 'lg:items-center', beside && (pos === 'right' ? 'lg:flex-row-reverse' : 'lg:flex-row'))}>
      <Words item={beside ? { ...item, pos: 'left' } : item} className={cn(beside ? 'lg:flex-[1_1_0]' : ALIGN[pos])} />
      {products.length > 0 && (
        <div className={cn(beside && 'lg:flex-[2_1_0]')}>
          <Shelf products={products} bg={bg} first={first} />
        </div>
      )}
    </div>
  );
}

const calm = '(prefers-reduced-motion: reduce)';
const listen = (changed) => {
  const query = window.matchMedia(calm);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const useCalm = () => useSyncExternalStore(listen, () => window.matchMedia(calm).matches, () => false);

/** The owner's banners. They change by themselves until the customer takes over, and never for who asked for less motion. */
export function Banners({ banners }) {
  const [asked, setAsked] = useState(0);
  const [pressed, setPressed] = useState(null);
  const [pointed, setPointed] = useState(false);
  const [inside, setInside] = useState(false);
  const count = banners.length;
  const at = Math.min(asked, count - 1);
  const still = useCalm();
  const playing = pressed ?? !still;
  const moving = playing && !pointed && !inside && count > 1;

  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => !document.hidden && setAsked((now) => (now + 1) % count), NEXT_AFTER);
    return () => clearInterval(timer);
  }, [moving, count]);

  const go = (step) => {
    setPressed(false);
    setAsked((at + step + count) % count);
  };
  const control = 'grid h-11 min-w-11 place-items-center rounded-control';

  return (
    <section
      aria-label="Offers of the shop"
      aria-roledescription={count > 1 ? 'carousel' : undefined}
      onPointerEnter={(event) => event.pointerType === 'mouse' && setPointed(true)}
      onPointerLeave={() => setPointed(false)}
      className="relative overflow-hidden"
    >
      {/* All in one place, so the page does not jump when a taller one comes. */}
      <div aria-live={count > 1 && !playing ? 'polite' : undefined} onFocus={() => setInside(true)} onBlur={() => setInside(false)} className="grid">
        {banners.map((item, index) => (
          <div
            key={item.id}
            inert={index !== at}
            role={count > 1 ? 'group' : undefined}
            aria-roledescription={count > 1 ? 'slide' : undefined}
            aria-label={count > 1 ? `${index + 1} of ${count}` : undefined}
            style={{ background: item.bg, color: inkOf(item) }}
            className={cn('flex min-w-0 transition-opacity duration-300 [grid-area:1/1]', index === at ? 'z-1' : 'opacity-0', count > 1 && item.style !== 'picture' && 'pb-10')}
          >
            <Slide item={item} first={index === 0} />
          </div>
        ))}
      </div>
      {count > 1 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-2">
          <div className="wrap flex pb-1.5">
            <div style={banners[at].style === 'picture' ? { background: banners[at].bg, color: inkOf(banners[at]) } : { color: inkOf(banners[at]) }} className="pointer-events-auto -ml-3 flex items-center rounded-control text-sm">
              <button type="button" aria-label="Banner before" onClick={() => go(-1)} className={control}>
                <ChevronLeft aria-hidden="true" className="size-5" />
              </button>
              <span className="px-1">
                {at + 1} of {count}
              </span>
              <button type="button" aria-label="Next banner" onClick={() => go(1)} className={control}>
                <ChevronRight aria-hidden="true" className="size-5" />
              </button>
              <button type="button" onClick={() => setPressed(!playing)} className={cn(control, 'px-2 underline underline-offset-3')}>
                {playing ? 'Pause' : 'Play'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
