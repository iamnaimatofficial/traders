import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/cn';
import { formatDateTime } from '@/lib/format';
import { cashOf, countedNotes, differenceText, notesOf, number, quantityOf, rupees } from './cash-count';
import type { CountReport } from './count-report';
import { printElement } from './print-element';

/** The count on paper, shown first and then printed exactly as shown. */
export function CountReportDialog({
  report,
  shopName,
  onClose,
}: {
  report: CountReport;
  shopName: string;
  onClose: () => void;
}) {
  const paper = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const { count, difference } = report;

  const print = async () => {
    setFailed(false);
    try {
      await printElement(paper.current!, `Cash count ${formatDateTime(report.at)}`);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Print report"
      className="w-[min(34rem,calc(100vw-2rem))]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => void print()}>
            <Printer aria-hidden className="h-4 w-4" />
            Print
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 p-5">
        {failed && (
          <Callout tone="danger" role="alert">
            This browser could not open its print window.
          </Callout>
        )}
        {/* Paper stays white and its ink dark, whatever the theme. */}
        <div
          ref={paper}
          className="mx-auto w-full max-w-[26rem] bg-white px-7 py-7 text-[0.8125rem] leading-5 text-[#141826] shadow-lg"
        >
          <p className="text-[1.125rem] font-bold">{shopName}</p>
          <p>{report.finalized ? 'Cash count report' : 'Cash count report, not finalized'}</p>
          <p className="mt-2 text-[#5b6275]">{`${formatDateTime(report.at)}, counted by ${report.by}`}</p>
          <table className="mt-4 w-full">
            <thead>
              <tr className="border-b border-[#141826] text-left">
                <th className="py-1.5 font-semibold">Denomination</th>
                <th className="py-1.5 text-right font-semibold">Quantity</th>
                <th className="py-1.5 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {countedNotes(count).map((note) => (
                <tr key={note} className="border-b border-[#dfe2ea]">
                  <td className="py-1.5 tabular">{rupees(note)}</td>
                  <td className="py-1.5 text-right tabular">{number(quantityOf(count, note))}</td>
                  <td className="py-1.5 text-right tabular">{number(note * quantityOf(count, note))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3">
            <Line label="Notes">{number(notesOf(count))}</Line>
            <Line label="Total cash" className="font-bold">
              {rupees(cashOf(count))}
            </Line>
            <Line label="Bank amount">{rupees(count.bank)}</Line>
            <Line label="Grand total" className="mt-1 border-t border-[#141826] pt-2 text-[0.9375rem] font-bold">
              {rupees(cashOf(count) + count.bank)}
            </Line>
            {difference !== null && (
              <Line label="Difference from the app" className="mt-2">
                {differenceText(Number(difference))}
              </Line>
            )}
            {report.note && <Line label="Note">{report.note}</Line>}
          </div>
          <div className="mt-12 grid grid-cols-2 gap-8">
            <p className="border-t border-[#141826] pt-1">Counted by</p>
            <p className="border-t border-[#141826] pt-1">Checked by</p>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

function Line({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('flex justify-between gap-4 py-1', className)}>
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 break-words text-right tabular">{children}</span>
    </div>
  );
}
