import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { formatMoney, timeZoneCity } from '@/lib/format';
import { BusinessCard, InvoicePreview } from './business-card';
import type { BusinessSettings } from './business.api';

const settings: BusinessSettings = {
  id: 'b1',
  name: 'Naimat Traders',
  logoPath: null,
  uploadsEnabled: true,
  address: '12 Market Road, Lahore',
  phones: [
    { id: 'p1', label: 'Shop', number: '+92 300 1234567' },
    { id: 'p2', label: 'Owner', number: '+92 321 7654321' },
  ],
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultCustomerTypeId: null,
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: '5',
  openingCashBalance: '12500.00',
  openingCashDate: '2026-09-01T00:00:00.000Z',
  invoiceNote: 'Please check the stock and amount on the spot.',
  invoiceShowSku: true,
  slipPaper: 'OFF',
  slipAfterSale: false,
  barcodeScanner: false,
  onlineMinimumOrder: '1000',
  updatedAt: '2026-09-01T10:00:00.000Z',
};

const card = () => screen.getByRole('region', { name: 'Your business' });

/**
 * The invoice sample on its own. The card stopped showing it beside the details on 14 November
 * 2026; the sample is kept, and drawn here directly, for when it comes back.
 */
const renderPreview = (overrides: Partial<Parameters<typeof InvoicePreview>[0]> = {}) =>
  renderWithProviders(
    <InvoicePreview
      name="Naimat Traders"
      address="12 Market Road, Lahore"
      phones={['+92 300 1234567', '+92 321 7654321']}
      logoSrc="/logo.png"
      prefix="NT-"
      note="Please check the stock and amount on the spot."
      currency="PKR"
      {...overrides}
    />,
    { withSession: false },
  );

describe('timeZoneCity', () => {
  it.each([
    ['Asia/Karachi', 'Karachi'],
    ['America/Argentina/Buenos_Aires', 'Buenos Aires'],
    ['UTC', 'UTC'],
  ])('reads %s as %s', (zone, city) => {
    expect(timeZoneCity(zone)).toBe(city);
  });
});

describe('BusinessCard', () => {
  it('shows the address, the first phone and the facts that shape every invoice', () => {
    renderWithProviders(<BusinessCard settings={settings} />, { withSession: false });

    expect(within(card()).getAllByText('12 Market Road, Lahore').length).toBeGreaterThan(0);
    expect(within(card()).getAllByText('+92 300 1234567').length).toBeGreaterThan(0);
    expect(within(card()).getByText('PKR')).toBeInTheDocument();
    expect(within(card()).getByText('Karachi time')).toBeInTheDocument();
    expect(within(card()).getByText('NT-000001')).toBeInTheDocument();
    expect(within(card()).getByText(formatMoney('12500.00', 'PKR'))).toBeInTheDocument();
  });

  it('says the opening cash is not set when no opening date has been declared', () => {
    renderWithProviders(<BusinessCard settings={{ ...settings, openingCashDate: null }} />, { withSession: false });

    expect(within(card()).getByText('Not set')).toBeInTheDocument();
  });

  it('prints every phone and the note in the invoice preview', () => {
    renderPreview();

    expect(screen.getByText('+92 300 1234567')).toBeInTheDocument();
    expect(screen.getByText('+92 321 7654321')).toBeInTheDocument();
    expect(screen.getByText('Please check the stock and amount on the spot.')).toBeInTheDocument();
  });

  it('points to where the note is set when there is none', () => {
    renderPreview({ note: null });

    expect(screen.getByRole('link', { name: 'Add one in Invoices and printing' })).toHaveAttribute('href', '/settings/invoicing');
  });

  it('leaves out the address line for a business with no address and no phones', () => {
    renderWithProviders(<BusinessCard settings={{ ...settings, address: null, phones: [] }} />, { withSession: false });

    expect(within(card()).getByText('Naimat Traders')).toBeInTheDocument();
    expect(within(card()).queryByText('12 Market Road, Lahore')).not.toBeInTheDocument();
    expect(within(card()).queryByText('+92 300 1234567')).not.toBeInTheDocument();
  });

  it('leaves no empty lines in the preview’s letterhead for a business with no address and no phones', () => {
    renderPreview({ address: '', phones: [] });

    // The letterhead is the name alone.
    expect(screen.getByText('Naimat Traders').parentElement?.children).toHaveLength(1);
  });

  it('follows unsaved edits, and falls back to the saved name while the name is blank', () => {
    const { rerender } = renderWithProviders(
      <BusinessCard settings={settings} live={{ name: 'Naimat & Sons', address: '', phones: [] }} />,
      { withSession: false },
    );
    expect(within(card()).getByText('Naimat & Sons')).toBeInTheDocument();

    rerender(<BusinessCard settings={settings} live={{ name: '  ', address: '', phones: [] }} />);
    expect(within(card()).getByText('Naimat Traders')).toBeInTheDocument();
  });

  it('offers a way in on the compact card only when it is given one', () => {
    const { rerender } = renderWithProviders(<BusinessCard compact settings={settings} editTo="/settings/business" />, {
      withSession: false,
    });
    expect(screen.getByRole('link', { name: 'Edit business details' })).toHaveAttribute('href', '/settings/business');
    // The compact card keeps the two facts worth a glance on a phone.
    expect(within(card()).queryByText('Currency')).not.toBeInTheDocument();

    rerender(<BusinessCard compact settings={settings} />);
    expect(screen.queryByRole('link', { name: 'Edit business details' })).not.toBeInTheDocument();
  });
});
