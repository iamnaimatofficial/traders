import { Badge } from '@/components/ui/card';
import type { PayslipStatus } from './payroll.api';

/**
 * A payslip's state, in words, as a badge. `null` means no payslip has been made for
 * the month yet, which is a state of its own and not the same as unpaid.
 */
export function PayslipStatusBadge({ status }: { status: PayslipStatus | null }) {
  switch (status) {
    case 'PAID':
      return <Badge tone="success"><span className="whitespace-nowrap">Paid</span></Badge>;
    case 'UNPAID':
      return <Badge tone="warning"><span className="whitespace-nowrap">Unpaid</span></Badge>;
    case 'CANCELLED':
      return <Badge tone="danger"><span className="whitespace-nowrap">Cancelled</span></Badge>;
    default:
      return <Badge tone="neutral"><span className="whitespace-nowrap">No payslip</span></Badge>;
  }
}
