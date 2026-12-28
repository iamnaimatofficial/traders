'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Minus, a number that can be typed, and plus. It never goes past `max`. */
export function Quantity({ name, value, max, min = 0, onChange, className, plusRef }) {
  const [typed, setTyped] = useState(null);

  const finish = () => {
    const wanted = Number.parseInt(typed, 10);
    if (Number.isInteger(wanted)) onChange(Math.min(max, Math.max(min, wanted)));
    setTyped(null);
  };
  const button = 'grid h-full w-10.5 shrink-0 place-items-center rounded-control disabled:opacity-35';

  return (
    <div role="group" aria-label={`Quantity of ${name}`} className={cn('flex h-11 items-center justify-between rounded-control bg-leaf-tint text-leaf inset-ring inset-ring-leaf-line', className)}>
      <button type="button" aria-label={`One less ${name}`} disabled={value <= min} onClick={() => onChange(Math.max(min, Math.min(max, value - 1)))} className={button}>
        <Minus aria-hidden="true" className="size-4.5" />
      </button>
      <input
        inputMode="numeric"
        aria-label={`Quantity of ${name}`}
        value={typed ?? value}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setTyped(event.target.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={finish}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="h-full w-9 min-w-0 rounded-md bg-transparent text-center text-base font-bold tabular-nums outline-offset-0"
      />
      <button type="button" ref={plusRef} aria-label={`One more ${name}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} className={button}>
        <Plus aria-hidden="true" className="size-4.5" />
      </button>
    </div>
  );
}
