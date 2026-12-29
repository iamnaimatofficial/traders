'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Minus, a number that can be typed, and plus. It never goes past `max`. `live`: every letter counts at once, and an emptied field is zero. */
export function Quantity({ name, value, max, min = 0, live = false, onChange, className, plusRef }) {
  const [typed, setTyped] = useState(null);

  const take = (text) => {
    const wanted = text === '' && live ? 0 : Number.parseInt(text, 10);
    if (Number.isInteger(wanted)) onChange(Math.min(max, Math.max(min, wanted)));
  };
  const button = 'grid h-full w-11 shrink-0 place-items-center rounded-control hover:bg-tint disabled:opacity-35 disabled:hover:bg-transparent';

  return (
    <div role="group" aria-label={`Quantity of ${name}`} className={cn('flex h-11 items-center justify-between rounded-control bg-white inset-ring inset-ring-navy', className)}>
      <button type="button" aria-label={`One less ${name}`} disabled={value <= min} onClick={() => onChange(Math.max(min, Math.min(max, value - 1)))} className={button}>
        <Minus aria-hidden="true" className="size-4.5" />
      </button>
      <input
        inputMode="numeric"
        aria-label={`Quantity of ${name}`}
        value={typed ?? (live && value === 0 ? '' : value)}
        placeholder="0"
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const text = event.target.value.replace(/\D/g, '').slice(0, 4);
          setTyped(text);
          if (live) take(text);
        }}
        onBlur={() => {
          if (typed !== null && !live) take(typed);
          setTyped(null);
        }}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="h-full w-9 min-w-0 flex-1 rounded-sm bg-transparent text-center placeholder:font-medium placeholder:text-quiet text-base font-bold tabular-nums outline-offset-0"
      />
      <button type="button" ref={plusRef} aria-label={`One more ${name}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={button}>
        <Plus aria-hidden="true" className="size-4.5" />
      </button>
    </div>
  );
}
