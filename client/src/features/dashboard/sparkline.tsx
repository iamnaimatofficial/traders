import { useId } from 'react';
import { cn } from '@/lib/cn';

const WIDTH = 132;
const HEIGHT = 44;
const INSET = 4;

/**
 * A small trend line for a run of daily figures, in emerald with a soft fill,
 * the last point marked. Decorative: the figure beside it carries the number,
 * so the line is hidden from screen readers.
 *
 * Scaled to its own lowest and highest values, because it shows the shape of
 * the week, not a quantity to read off an axis.
 */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const gradientId = useId();
  if (values.length < 2) return null;

  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((value, index) => ({
    x: INSET + (index / (values.length - 1)) * (WIDTH - INSET * 2),
    y: HEIGHT - INSET - ((value - low) / span) * (HEIGHT - INSET * 2),
  }));
  const line = points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const first = points[0] as { x: number; y: number };
  const last = points[points.length - 1] as { x: number; y: number };

  return (
    <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className={cn('h-11 w-[8.25rem] overflow-visible', className)}>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="hsl(var(--sidebar-marker))" stopOpacity={0.45} />
          <stop offset="1" stopColor="hsl(var(--sidebar-marker))" stopOpacity={0} />
        </linearGradient>
      </defs>
      <path
        d={`M${line.replaceAll(' ', ' L')} L${last.x.toFixed(1)},${HEIGHT} L${first.x.toFixed(1)},${HEIGHT} Z`}
        fill={`url(#${gradientId})`}
      />
      <polyline
        points={line}
        fill="none"
        stroke="hsl(var(--sidebar-marker))"
        strokeWidth={2.2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx={last.x}
        cy={last.y}
        r={3.2}
        fill="hsl(var(--sidebar-surface))"
        stroke="hsl(var(--sidebar-marker))"
        strokeWidth={2}
      />
    </svg>
  );
}
