'use client';

import { useCallback, useEffect, useState } from 'react';
import { AWAY_MARK } from '@/lib/paths';
import { Button } from '@/components/ui/button';

// The first visitor after the shop is back still gets the old page, and makes the new one: it is ready a moment later.
const FIRST = 2_000;
const EVERY = 10_000;

/** As a visitor who comes now would get it. router.refresh() asks for less, and brings an error where this brings the kept page. */
async function isBack() {
  try {
    const page = await fetch(window.location.pathname, { cache: 'no-store' });
    return page.ok && !(await page.text()).includes(AWAY_MARK);
  } catch {
    return false;
  }
}

/** Asks for the page again while it is looked at, so the shop appears as soon as it is back. */
export function OpenWhenReady() {
  const [asking, setAsking] = useState(false);
  const look = useCallback(async () => {
    if (document.hidden) return;
    if (await isBack()) window.location.reload();
  }, []);

  useEffect(() => {
    const first = setTimeout(look, FIRST);
    const timer = setInterval(look, EVERY);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [look]);

  return (
    <Button
      disabled={asking}
      onClick={async () => {
        setAsking(true);
        await look();
        setAsking(false);
      }}
    >
      {asking ? 'Trying…' : 'Try again'}
    </Button>
  );
}
