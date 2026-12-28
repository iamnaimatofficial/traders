import { ImageWithFallback } from '@/components/ui/product-image';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

/**
 * A person who signs in: their own picture, or their initials until they add one.
 *
 * Decorative, like `InitialsAvatar`: the name is written beside it. The size and the
 * initials' colours come from the caller, since it sits on the sidebar and on a card.
 */
export function PersonAvatar({ name, picturePath, className }: { name: string; picturePath: string | null | undefined; className?: string }) {
  const letters = (
    <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-full font-bold', className)}>
      {initials(name)}
    </span>
  );
  if (!picturePath) return letters;
  return <ImageWithFallback src={picturePath} alt="" className={cn('shrink-0 rounded-full object-cover', className)} fallback={letters} />;
}
