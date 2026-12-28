'use client';

import { useId, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * A link that opens the order on any device. The secret stands after the #: a browser keeps that part to itself,
 * so it is in no server's log.
 */
export function SaveLink({ order, className }) {
  const [link, setLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const id = useId();
  if (!order.secret) return null;

  const save = async () => {
    const url = `${window.location.origin}/orders/${order.number}#${order.secret}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `Order ${order.number}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (error) {
      // Closing the share sheet is not a failure. Without a clipboard the customer copies it by hand.
      if (error.name !== 'AbortError') setLink(url);
    }
  };

  return (
    <div className={className}>
      <Button variant="quiet" size="sm" onClick={save} className="-ml-2 px-2">
        <Link2 aria-hidden="true" />
        Save this order link
      </Button>
      <p role="status" className="text-sm leading-5 text-quiet">
        {copied && 'Link copied. Anyone who has it can see this order, so share it with care.'}
      </p>
      {link && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id} className="text-sm leading-5 text-quiet">
            Copy this link. Anyone who has it can see this order.
          </label>
          <Input id={id} readOnly value={link} onFocus={(event) => event.target.select()} />
        </div>
      )}
    </div>
  );
}
