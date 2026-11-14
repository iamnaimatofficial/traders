import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * The raised panel a row of figures sits in: one border and a soft shadow,
 * hairlines between the cells.
 *
 * Each cell draws only its own top and left hairline (`border-l border-t`).
 * The inner grid is pulled out by a pixel on every side, so the outermost of
 * those hairlines fall under the frame's clipped edge. That keeps the dividers
 * right at every column count, and an unfilled last-row cell shows as plain
 * surface rather than a grey block.
 *
 * Because the frame clips, anything focusable inside it must draw its focus
 * ring inset (`focus-inset`).
 */
export function FigureStrip({
  columns,
  header,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /** Grid column classes, normally from `stripColumns`. */
  columns: string;
  /** A header row inside the panel, above the figures. */
  header?: ReactNode;
}) {
  return (
    <div
      className={cn('overflow-hidden rounded-panel border border-line bg-surface shadow-panel', className)}
      {...props}
    >
      {header}
      <div className={cn('-m-px grid', columns)}>{children}</div>
    </div>
  );
}

