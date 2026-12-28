'use client';

import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

// The first visitor after the shop is back still gets the old page, and makes the new one: it is ready a moment later.
const FIRST = 2_000;
const EVERY = 10_000;

/** Asks for the page again while it is looked at, so the shop appears as soon as it is back. */
export function OpenWhenReady() {
  const router = useRouter();
  const [asking, startAsking] = useTransition();

  useEffect(() => {
    const look = () => !document.hidden && router.refresh();
    const first = setTimeout(look, FIRST);
    const timer = setInterval(look, EVERY);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [router]);

  return (
    <Button disabled={asking} onClick={() => startAsking(() => router.refresh())}>
      {asking ? 'Trying…' : 'Try again'}
    </Button>
  );
}
