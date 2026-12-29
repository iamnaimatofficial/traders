import { Check, X } from 'lucide-react';
import { formatWhen } from '@/lib/dates';
import { cn } from '@/lib/utils';

const DOT = { done: 'bg-navy text-white', now: 'bg-yellow text-navy', next: 'bg-white inset-ring-2 inset-ring-line-strong', stopped: 'bg-rose text-white' };

const SPOKEN = { done: 'done', now: 'now', next: 'not yet', stopped: 'stopped here' };

/** Down the page on a phone, across it on a computer. */
export const OrderSteps = ({ steps }) => (
  <ol aria-label="Progress" className="lg:flex">
    {steps.map(({ id, state, name, at }, index) => (
      <li key={id} aria-current={state === 'now' || state === 'stopped' ? 'step' : undefined} className="flex min-h-13 gap-3.5 lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-0">
        <div className="flex w-6.5 shrink-0 flex-col items-center lg:w-auto lg:flex-row">
          <span className={cn('grid size-6.5 shrink-0 place-items-center rounded-full', DOT[state])}>
            {state === 'stopped' ? <X aria-hidden="true" className="size-4" /> : state !== 'next' && <Check aria-hidden="true" className="size-4" />}
          </span>
          {index < steps.length - 1 && <span className={cn('w-0.75 flex-1 lg:h-0.75 lg:w-auto', state === 'done' ? 'bg-navy' : 'bg-line')} />}
        </div>
        <div className={cn('pt-0.5 pb-3.5 text-[15px] leading-5.25 lg:pt-2.5 lg:pr-2.5 lg:pb-0 lg:text-sm lg:leading-4.75', state === 'next' ? 'text-quiet' : 'text-ink', (state === 'now' || state === 'stopped') && 'font-bold')}>
          {name}
          <span className="sr-only">, {SPOKEN[state]}</span>
          {at && <span className="block text-sm leading-5 font-medium text-balance text-quiet lg:pt-0.5 lg:text-[13px] lg:leading-4.5">{formatWhen(at)}</span>}
        </div>
      </li>
    ))}
  </ol>
);
