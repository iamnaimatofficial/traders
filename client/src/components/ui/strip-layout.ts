/**
 * Grid columns for a strip of `count` figures.
 *
 * Shared by `StatGrid` and `KpiBand`, so a row of figures breaks the same way
 * on every screen. Phones show two across (one when there is one figure, and
 * three stack rather than leave a hole); from `sm` three sit in one row; from
 * `lg` up to four do. Beyond four the rows are kept even where the count
 * allows — six read as two rows of three, not four and two — because a
 * half-empty last row looks like something failed to load.
 *
 * Returns literal class names so Tailwind can find them in the source.
 */
export function stripColumns(count: number): string {
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-3';
  if (count % 4 !== 0 && count % 3 === 0) return 'grid-cols-2 lg:grid-cols-3';
  return 'grid-cols-2 lg:grid-cols-4';
}
