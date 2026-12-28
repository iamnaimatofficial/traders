/** The pages to prepare in advance. Next.js stops at an empty list, so an empty shop prepares one page that says "not found". */
export const orPlaceholder = (list) => (list.length ? list.map(({ slug }) => ({ slug })) : [{ slug: 'none-yet' }]);
