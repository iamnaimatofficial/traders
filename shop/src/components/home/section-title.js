import Link from 'next/link';

/** What this part of the page is, where it comes from, and the way to all of it. */
export const SectionTitle = ({ id, title, note, href, link }) => (
  <div className="flex items-end justify-between gap-4 pb-3 lg:pb-4">
    <div className="min-w-0">
      <h2 id={id} className="title-section scroll-mt-30">
        {title}
      </h2>
      {note && <p className="pt-0.5 text-sm leading-5 text-quiet">{note}</p>}
    </div>
    {href && (
      <Link href={href} className="flex min-h-11 shrink-0 items-center font-bold text-blue underline underline-offset-3 hover:text-navy lg:-mb-2">
        {link}
      </Link>
    )}
  </div>
);
