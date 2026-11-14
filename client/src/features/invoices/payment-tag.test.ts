import { describe, expect, it } from 'vitest';
import { paymentTag } from './payment-tag';

describe('paymentTag', () => {
  it('calls a cancelled invoice cancelled, whatever was paid on it', () => {
    expect(paymentTag({ status: 'CANCELLED', total: '100', creditAmount: '0' })).toEqual({ label: 'Cancelled', tone: 'danger' });
  });

  it('reads the rest from how much went on credit', () => {
    expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '0' })).toEqual({ label: 'Paid', tone: 'success' });
    expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '100' })).toEqual({ label: 'On credit', tone: 'warning' });
    expect(paymentTag({ status: 'POSTED', total: '100', creditAmount: '40' })).toEqual({ label: 'Part paid', tone: 'info' });
  });

  it('calls a draft a draft', () => {
    expect(paymentTag({ status: 'DRAFT', total: '100', creditAmount: '100' }).label).toBe('Draft');
  });
});
