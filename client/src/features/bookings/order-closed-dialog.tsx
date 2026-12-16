import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { closedNotice } from './booking-status';
import type { BookingSummary } from './bookings.api';

/**
 * The message a booker has to read when the order they were changing or deleting
 * has already been dealt with by the office. A dialog, not a toast: it must not
 * fade before it is read, and what it says has a consequence (who to turn to).
 */
export function OrderClosedDialog({ booking, onClose }: { booking: Pick<BookingSummary, 'state'>; onClose: () => void }) {
  const notice = closedNotice(booking);
  if (!notice) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={notice.title}
      footer={
        <div className="flex justify-end">
          <Button className="max-sm:w-full" onClick={onClose}>
            OK
          </Button>
        </div>
      }
    >
      <p className="px-5 py-4 text-body text-ink">{notice.message}</p>
    </Dialog>
  );
}
