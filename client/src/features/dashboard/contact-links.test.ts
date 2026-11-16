import { describe, expect, it } from 'vitest';
import { telHref, whatsappHref } from './contact-links';

describe('whatsappHref', () => {
  it.each([
    ['0300 1234567'],
    ['+92 300 1234567'],
    ['923001234567'],
    ['0092 300 1234567'],
    ['0300-1234567'],
    ['300 1234567'],
  ])('opens %s as wa.me/923001234567', (phone) => {
    expect(whatsappHref(phone)).toBe('https://wa.me/923001234567');
  });

  it.each([[''], ['   '], [null], [undefined], ['n/a']])('gives no link for %j', (phone) => {
    expect(whatsappHref(phone)).toBeNull();
  });
});

describe('telHref', () => {
  it('keeps the number as dialled, without its spaces and dashes', () => {
    expect(telHref('0300 123-4567')).toBe('tel:03001234567');
    expect(telHref('+92 300 1234567')).toBe('tel:+923001234567');
  });

  it('gives no link without a number', () => {
    expect(telHref('')).toBeNull();
    expect(telHref(null)).toBeNull();
    expect(telHref('+')).toBeNull();
  });
});
