'use client';

import { useEffect } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOnline } from '@/components/layout/notices';
import { MessagePage } from '@/components/message-page';

export default function ErrorPage({ error, retry }) {
  const online = useOnline();
  useEffect(() => console.error(error), [error]);
  return (
    <MessagePage Icon={CircleAlert} title={online ? 'This page did not open.' : 'No internet connection.'} action={<Button onClick={() => retry()}>Try again</Button>}>
      Your cart is safe on this device. {online ? 'Try again in a moment.' : 'Connect and try again.'}
    </MessagePage>
  );
}
