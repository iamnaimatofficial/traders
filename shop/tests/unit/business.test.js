import { describe, expect, test } from 'vitest';
import { initialsOf, toBusiness } from '@/lib/business';

const places = { pos: 'https://pos.example', pictures: 'https://pictures.example' };
const own = { name: 'From Vercel', phone: '0300 1111111', address: 'Old Road', hours: '9 to 5' };
const read = (business, settings = own) => toBusiness(business, settings, places);

describe('whose shop it is', () => {
  test('comes from Business details in the POS', () => {
    const { name, logo, address, phones, hours } = read({ name: 'Madina Cloth House', logo: '/uploads/business/a.webp', address: 'Main Bazaar', phones: ['061 4512345', '0300 7654321'] });
    expect({ name, logo, address, hours }).toEqual({ name: 'Madina Cloth House', logo: 'https://pos.example/uploads/business/a.webp', address: 'Main Bazaar', hours: '9 to 5' });
    expect(phones).toEqual([{ text: '061 4512345', href: 'tel:0614512345' }, { text: '0300 7654321', href: 'tel:03007654321' }]);
  });

  test('what the POS leaves empty, or an older POS does not send, comes from the settings of the shop', () => {
    expect(read({ name: 'Madina', logo: null, address: null, phones: [] })).toMatchObject({ name: 'Madina', logo: null, address: 'Old Road', phones: [{ text: '0300 1111111' }] });
    for (const none of [undefined, null]) expect(read(none)).toMatchObject({ name: 'From Vercel', logo: null, address: 'Old Road' });
    expect(read(null, { name: '', phone: '', address: '', hours: '' })).toEqual({ name: 'Online shop', logo: null, address: '', hours: '', phones: [] });
  });

  test('something that is no phone number is not offered to call', () => {
    expect(read(null, { ...own, phone: 'Naimat Traders' }).phones).toEqual([]);
    expect(read({ name: 'A', phones: ['ask at the shop', '+92 (300) 765-4321', '042-111222 / 042-333444'] }).phones.map(({ href }) => href)).toEqual(['tel:+923007654321', 'tel:042111222']);
  });

  test('a logo at an address the shop may not show is left out', () => {
    expect(read({ name: 'A', logo: 'https://elsewhere.example/a.png', phones: [] }).logo).toBeNull();
  });

  test('the letters shown without a logo', () => {
    expect(['Naimat Traders', 'Hassan', 'al-Madina cloth house', '  ', 'مدینہ کلاتھ'].map(initialsOf)).toEqual(['NT', 'HA', 'AC', '', 'مک']);
  });
});
