'use client';

import { useSyncExternalStore } from 'react';
import { WifiOff } from 'lucide-react';

const listen = (changed) => {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
};

export const useOnline = () => useSyncExternalStore(listen, () => navigator.onLine, () => true);

export function OfflineNotice() {
  const online = useOnline();
  return (
    <div role="status">
      {!online && (
        <p className="flex items-center justify-center gap-2.5 bg-amber-tint px-4 py-2.5 text-[15px] leading-5 text-amber">
          <WifiOff aria-hidden="true" className="size-5 shrink-0" />
          <span>
            <strong>No internet connection.</strong> Your cart is safe on this device.
          </span>
        </p>
      )}
    </div>
  );
}
