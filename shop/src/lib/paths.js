/** The pages to prepare in advance. Next.js stops at an empty list, so an empty shop prepares one page that says "not found". */
export const orPlaceholder = (list) => (list.length ? list.map(({ slug }) => ({ slug })) : [{ slug: 'none-yet' }]);

/** In every page that says the shop is not available, so an open one can see whether that is over. */
export const AWAY_MARK = 'shop-is-away';
