import { Link } from 'react-router-dom';
import { MapPin, Pencil, Phone } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PictureImg } from '@/components/ui/picture-img';
import { formatMoney, timeZoneCity } from '@/lib/format';
import type { BusinessSettings } from './business.api';
import { SUPPLIED_LOGO } from './supplied-logo';

/** What the letterhead prints, as typed: the card follows unsaved edits to these. */
export interface LetterheadValues {
  name: string;
  address: string;
  phones: { label: string; number: string }[];
}

/** Three fixed lines: the preview shows how an invoice is laid out, not a real sale. */
const SAMPLE_LINES = [
  { item: 'Basmati rice 5 kg × 2', amount: 3600 },
  { item: 'Cooking oil 3 L × 1', amount: 1850 },
  { item: 'Tea 950 g × 1', amount: 1150 },
];
const SAMPLE_TOTAL = SAMPLE_LINES.reduce((sum, line) => sum + line.amount, 0);

/**
 * The business, on the navy surface: who it is, and the facts that shape every
 * invoice and every count of the day.
 *
 * It heads Business details, beside a preview of how the letterhead prints, and
 * sits compact above the menu on a phone. A gap reads in amber, such as an
 * opening cash figure that was never set, so it is noticed without being an error.
 */
export function BusinessCard({
  settings,
  live,
  compact = false,
  editTo,
}: {
  settings: BusinessSettings;
  live?: LetterheadValues;
  compact?: boolean;
  /** Where "Edit business details" leads; left out for someone who may not edit them. */
  editTo?: string;
}) {
  const name = live?.name.trim() || settings.name;
  const address = (live ? live.address : (settings.address ?? '')).trim();
  const phones = live
    ? live.phones.map((phone) => phone.number.trim()).filter((number) => number !== '')
    : settings.phones.map((phone) => phone.number);
  const logo = settings.logoPath ?? SUPPLIED_LOGO;
  const openingSet = settings.openingCashDate !== null;

  const facts = [
    ...(compact
      ? []
      : [
        { label: 'Currency', value: settings.currency },
        { label: 'Business day', value: `${timeZoneCity(settings.timezone)} time` },
      ]),
    { label: 'Invoice numbers', value: `${settings.invoicePrefix}000001` },
    {
      label: 'Opening cash',
      value: openingSet ? formatMoney(settings.openingCashBalance, settings.currency) : 'Not set',
      warn: !openingSet,
    },
  ];

  return (
    <section
      aria-label="Your business"
      className={cn('today-panel relative overflow-hidden rounded-hero text-white', compact ? 'p-4' : 'p-5 sm:p-6')}
    >
      <div className={cn(!compact && 'md:grid md:grid-cols-[minmax(0,1fr)_17.5rem] md:items-center md:gap-7')}>
        <div className="min-w-0">
          <div className="flex items-center gap-4">
            <span
              className={cn(
                'grid shrink-0 place-items-center overflow-hidden rounded-[1rem] bg-paper p-1.5 shadow-[inset_0_-2px_0_rgb(0_0_0/0.08),0_12px_24px_-12px_rgb(0_0_0/0.7)]',
                compact ? 'h-12 w-12' : 'h-14 w-14',
              )}
            >
              <PictureImg src={logo} alt="" className="max-h-full max-w-full object-contain" />
            </span>
            <div className="min-w-0">
              <p className={cn('font-extrabold leading-tight tracking-[-0.03em]', compact ? 'text-lg' : 'text-[1.375rem]')}>
                {name}
              </p>
              {(address || phones[0]) && (
                <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-caption text-sidebar-ink-muted">
                  {address && (
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <MapPin aria-hidden className="h-3.5 w-3.5 shrink-0 text-sidebar-marker" />
                      <span className="truncate">{address}</span>
                    </span>
                  )}
                  {phones[0] && (
                    <span className="inline-flex items-center gap-1.5">
                      <Phone aria-hidden className="h-3.5 w-3.5 shrink-0 text-sidebar-marker" />
                      {phones[0]}
                    </span>
                  )}
                </p>
              )}
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2.5">
            {facts.map((fact) => (
              <div
                key={fact.label}
                className="rounded-[0.8125rem] bg-white/[0.06] px-3 py-2.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.08)] ring-1 ring-inset ring-white/[0.05]"
              >
                <dt className="text-caption text-sidebar-ink-subtle">{fact.label}</dt>
                <dd className={cn('mt-0.5 text-body-sm font-bold', fact.warn ? 'text-sidebar-warning' : 'text-white')}>
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>

          {editTo && (
            <Link
              to={editTo}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-control bg-gradient-to-b from-sidebar-marker to-sidebar-brand px-4 py-2.5 text-body-sm font-semibold text-accent-solid-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.4)]"
            >
              <Pencil aria-hidden className="h-4 w-4" />
              Edit business details
            </Link>
          )}
        </div>

        {/* {!compact && (
          // An explicit figure named by its caption: the sample beside the card,
          // announced as what it is rather than read as if it were a real sale.
          <div role="figure" aria-labelledby={captionId} className="mt-6 hidden md:mt-0 md:block">
            <p id={captionId} className="mb-2 flex items-center gap-1.5 text-caption text-sidebar-ink-subtle">
              <Printer aria-hidden className="h-3.5 w-3.5 text-sidebar-marker" />
              How it prints on every invoice
            </p>
            <InvoicePreview
              name={name}
              address={address}
              phones={phones}
              logoSrc={logo}
              prefix={settings.invoicePrefix}
              note={settings.invoiceNote}
              currency={settings.currency}
            />
          </div>
        )} */}
      </div>
    </section>
  );
}

/**
 * The top and foot of a printed invoice, on white paper in either theme.
 *
 * The letterhead is real, the lines are a fixed sample. Without a note under the
 * items it shows where to add one, in amber, as a gap rather than an error.
 */
export function InvoicePreview({
  name,
  address,
  phones,
  logoSrc,
  prefix,
  note,
  currency,
}: {
  name: string;
  address: string;
  phones: string[];
  logoSrc: string;
  prefix: string;
  note: string | null;
  currency: string;
}) {
  return (
    <div className="rounded-[0.875rem] bg-paper p-4 text-paper-ink shadow-[0_26px_44px_-20px_rgb(0_0_0/0.75)]">
      <div className="flex items-start gap-2.5">
        <PictureImg src={logoSrc} alt="" className="h-9 w-9 shrink-0 rounded-md object-contain" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.8125rem] font-extrabold">{name}</p>
          {address && <p className="whitespace-pre-line text-[0.6875rem] leading-snug text-paper-muted">{address}</p>}
          {phones.map((phone, index) => (
            <p key={`${index}-${phone}`} className="text-[0.6875rem] leading-snug text-paper-muted">
              {phone}
            </p>
          ))}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[0.6875rem] text-paper-muted">Invoice</p>
          <p className="text-xs font-bold">{prefix}000148</p>
        </div>
      </div>

      <div className="my-2.5 h-px bg-paper-line" />

      <ul className="grid gap-0.5">
        {SAMPLE_LINES.map((line) => (
          <li key={line.item} className="flex justify-between gap-3 text-[0.6875rem]">
            <span>{line.item}</span>
            <span className="font-semibold tabular">{formatMoney(line.amount, currency)}</span>
          </li>
        ))}
      </ul>

      <div className="mt-2 flex justify-between border-t border-dashed border-paper-line pt-2 text-xs font-extrabold">
        <span>Total</span>
        <span className="tabular">{formatMoney(SAMPLE_TOTAL, currency)}</span>
      </div>

      {note ? (
        <p dir="auto" className="mt-2.5 whitespace-pre-line text-[0.6875rem] text-paper-muted">{note}</p>
      ) : (
        <p className="mt-2.5 rounded-lg bg-paper-warning-surface px-2 py-1.5 text-[0.6875rem] text-paper-warning">
          No note under the items yet.{' '}
          <Link to="/settings/invoicing" className="font-semibold underline underline-offset-2">
            Add one in Invoices and printing
          </Link>
        </p>
      )}
    </div>
  );
}
