'use client';

import { useState } from 'react';
import Link from 'next/link';

/** Loads the page it leads to when a finger or the mouse reaches it, not before: a list of products would cost a phone too much data. */
export function IntentLink(props) {
  const [wanted, setWanted] = useState(false);
  const want = () => setWanted(true);
  return <Link prefetch={wanted ? true : undefined} onPointerEnter={want} onTouchStart={want} onFocus={want} {...props} />;
}
