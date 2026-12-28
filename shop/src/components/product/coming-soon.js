import { Package } from 'lucide-react';

export const ComingSoon = () => (
  <div className="panel flex flex-col items-center gap-3.5 px-5 py-14 text-center lg:py-20">
    <Package aria-hidden="true" className="size-12 text-line-strong" strokeWidth={1.5} />
    <p className="text-base leading-6 text-quiet">
      <strong className="block text-[19px] leading-7 text-ink">Products are coming soon.</strong>
      Look again in a little while.
    </p>
  </div>
);
