import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import {
  currencyLabel,
  dayPart,
  initials,
  isClear,
  methodKind,
  pictureAmount,
  pictureDate,
  pictureLanguage,
  pictureTime,
  stampDate,
} from '../../src/modules/whatsapp/pictures/picture.js';
import type { PictureBusiness, PictureSpec, ReminderPicture, ThanksPicture } from '../../src/modules/whatsapp/pictures/picture.js';
import { heroLayout, stampRing } from '../../src/modules/whatsapp/pictures/picture-content.js';
import { paintPicture } from '../../src/modules/whatsapp/pictures/picture-canvas.js';
import type { Box } from '../../src/modules/whatsapp/pictures/picture-canvas.js';
import { logoDataUrl } from '../../src/modules/whatsapp/pictures/pictures.js';

/**
 * The WhatsApp pictures: what each one says, in both languages, and the rules that keep
 * long names and amounts inside the picture. Each is drawn for real; the drawing reports
 * every line of words it set, in reading order, and where it put each part.
 */

const LOGO = `data:image/png;base64,${readFileSync(path.join(import.meta.dirname, '../../assets/logo.png')).toString('base64')}`;
const business: PictureBusiness = { name: 'Naimat Traders', currency: 'PKR', timezone: 'Asia/Karachi', logo: LOGO };

const thanks = (overrides: Partial<ThanksPicture> = {}): ThanksPicture => ({
  kind: 'thanks',
  language: 'en',
  business,
  customer: 'Ali Traders',
  paidOn: '2026-11-16',
  paidAt: '15:45',
  method: 'Cash',
  cash: true,
  amount: '25000',
  balance: '55576',
  before: '80576',
  receivedBy: 'Imran Yousaf',
  ...overrides,
});

const reminder = (overrides: Partial<ReminderPicture> = {}): ReminderPicture => ({
  kind: 'reminder',
  language: 'en',
  business,
  customer: 'Ali Traders',
  today: '2026-11-16',
  amount: '80576',
  due: { date: '2026-10-26', daysLate: 21 },
  booker: 'Imran Yousaf',
  ...overrides,
});

/** Every line of words on the picture, in reading order. */
const says = async (picture: PictureSpec): Promise<string[]> => (await paintPicture(picture)).text;

/** The one box drawn for a part of the design. */
const box = async (picture: PictureSpec, part: string): Promise<Box> => {
  const found = (await paintPicture(picture)).layout[part]?.[0];
  if (!found) throw new Error(`${part} was not drawn`);
  return found;
};

/** Whether two boxes share any area. */
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A logo as wide as the letterhead allows: four times as wide as it is tall. */
const wideLogo = (): string => {
  const canvas = createCanvas(400, 100);
  const g = canvas.getContext('2d');
  g.fillStyle = '#13306F';
  g.fillRect(0, 0, 400, 100);
  return `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`;
};

describe('picture figures', () => {
  it('prints amounts with their thousands marked, no ".00", and never a sign', () => {
    expect(pictureAmount('25000')).toBe('25,000');
    expect(pictureAmount('25000.00')).toBe('25,000');
    expect(pictureAmount('1250.5')).toBe('1,250.50');
    expect(pictureAmount('1234567.89')).toBe('1,234,567.89');
    expect(pictureAmount('-300')).toBe('300');
    expect(pictureAmount('0')).toBe('0');
  });

  it('names rupees in each language, and any other currency by its code', () => {
    expect(currencyLabel('PKR', 'en')).toBe('Rs');
    expect(currencyLabel('PKR', 'ur')).toBe('روپے');
    expect(currencyLabel('AED', 'ur')).toBe('AED');
  });

  it('writes dates out in full in either language, and as a stamp prints them', () => {
    expect(pictureDate('2026-11-16', 'en')).toBe('16 November 2026');
    expect(pictureDate('2026-10-26', 'en', false)).toBe('26 October');
    expect(pictureDate('2026-11-16', 'ur')).toBe('16 نومبر 2026');
    expect(stampDate('2026-03-05')).toBe('05.03.2026');
  });

  it('tells the time on the twelve-hour clock, and in Urdu by the part of the day', () => {
    expect(pictureTime('15:45')).toBe('3:45 PM');
    expect(pictureTime('00:05')).toBe('12:05 AM');
    expect(pictureTime('09:30')).toBe('9:30 AM');
    expect(pictureTime('12:00')).toBe('12:00 PM');
    expect(pictureTime('23:59')).toBe('11:59 PM');
    expect(['03:59', '04:00', '11:59', '12:00', '14:59', '15:00', '16:59', '17:00', '19:59', '20:00'].map(dayPart)).toEqual([
      'رات',
      'صبح',
      'صبح',
      'دوپہر',
      'دوپہر',
      'سہ پہر',
      'سہ پہر',
      'شام',
      'شام',
      'رات',
    ]);
  });

  it('draws the Urdu picture for Urdu messages and the English one for Roman Urdu', () => {
    expect(pictureLanguage('URDU')).toBe('ur');
    expect(pictureLanguage('ROMAN_URDU')).toBe('en');
  });

  it('knows cash by the method’s cash setting or its name, and a bank or cheque by name', () => {
    expect(methodKind('Counter', true)).toBe('cash');
    expect(methodKind(' cash ')).toBe('cash');
    expect(methodKind('Bank transfer')).toBe('bank');
    expect(methodKind('Cheque')).toBe('cheque');
    expect(methodKind('JazzCash')).toBeNull();
  });

  it('counts an account as clear at zero or in credit', () => {
    expect(isClear(thanks({ balance: '0' }))).toBe(true);
    expect(isClear(thanks({ balance: '-200' }))).toBe(true);
    expect(isClear(thanks({ balance: '0.01' }))).toBe(false);
  });

  it('makes initials from the first two names', () => {
    expect(initials('Imran Yousaf Khan')).toBe('IY');
    expect(initials(' imran ')).toBe('I');
  });
});

describe('the stamp and the amount', () => {
  it('rings the stamp with the shop’s name when it is short and in Latin letters, and with the phrase otherwise', () => {
    expect(stampRing('Naimat Traders')).toBe('NAIMAT TRADERS ★ PAYMENT RECEIVED ★');
    expect(stampRing('Muhammad Abdullah Wholesale Traders')).toBe('PAYMENT RECEIVED ★ PAYMENT RECEIVED ★');
    // Urdu script would run backwards round the circle.
    expect(stampRing('نعمت ٹریڈرز')).toBe('PAYMENT RECEIVED ★ PAYMENT RECEIVED ★');
  });

  it('keeps an everyday amount at full size beside the full stamp, as designed', () => {
    expect(heroLayout('25,000', 'en', true)).toEqual({ size: 52, stamp: 'large' });
    expect(heroLayout('25,000', 'ur', true)).toEqual({ size: 52, stamp: 'large' });
    expect(heroLayout('80,576', 'en', false)).toEqual({ size: 52, stamp: null });
  });

  it('makes room for a longer amount with the smaller stamp, then a smaller figure', () => {
    expect(heroLayout('125,000', 'en', true)).toEqual({ size: 52, stamp: 'small' });
    const long = heroLayout('1,234,567.50', 'en', true);
    expect(long.stamp).toBe('small');
    expect(long.size).toBeLessThan(40);
    expect(long.size).toBeGreaterThanOrEqual(28);
    // Without a stamp, the same amount has the whole line.
    expect(heroLayout('1,234,567.50', 'en', false).size).toBeGreaterThan(long.size);
  });

  it('never lets a long amount run under the stamp, in either language', async () => {
    for (const amount of ['25000', '125000', '1234567.50']) {
      const english = await paintPicture(thanks({ amount }));
      const [amt, stamp] = [english.layout['.amt']![0]!, english.layout['.stamp']![0]!];
      expect(amt.x + amt.w, amount).toBeLessThanOrEqual(stamp.x);

      // In Urdu the stamp is on the left, and the currency is the nearer to it.
      const urdu = await paintPicture(thanks({ amount, language: 'ur' }));
      const [cur, urduStamp] = [urdu.layout['.cur']![0]!, urdu.layout['.stamp']![0]!];
      expect(cur.x, amount).toBeGreaterThanOrEqual(urduStamp.x + urduStamp.w);
    }
  });
});

describe('the thank-you picture', () => {
  it('says what was received, how, when and by whom, what is left and what was owed before', async () => {
    expect(await says(thanks())).toEqual([
      'Payment receipt',
      '16 November 2026, 3:45 PM',
      'Received by Imran Yousaf',
      'Dear Ali Traders,',
      'Thank you for your payment',
      'Amount received',
      '25,000',
      'Rs',
      'Paid in cash on 16 November 2026',
      'NAIMAT TRADERS ★ PAYMENT RECEIVED ★',
      'RECEIVED',
      '16.11.2026',
      'Balance remaining',
      'Rs',
      '55,576',
      'Before this payment',
      'Rs 80,576',
      'Thank you for always being with us.',
    ]);
  });

  it('turns into the account-clear picture when nothing is left to pay', async () => {
    const text = await says(thanks({ balance: '0', before: '25000' }));

    expect(text).toContain('Your account is fully clear');
    expect(text).toContain('Nothing is left to pay.');
    expect(text).not.toContain('Balance remaining');
  });

  it('leaves out what was owed before when it is not known to add up', async () => {
    expect(await says(thanks({ before: null }))).not.toContain('Before this payment');
  });

  it('leaves out who received it when nobody was named, and still tells the time', async () => {
    const text = await says(thanks({ receivedBy: null }));

    expect(text.join(' ')).not.toContain('Received by');
    expect(text).toContain('16 November 2026, 3:45 PM');
  });

  it('names who received it under the date and time, in the letterhead, which keeps the logo’s height', async () => {
    for (const language of ['en', 'ur'] as const) {
      const named = await paintPicture(thanks({ language }));
      const unnamed = await paintPicture(thanks({ language, receivedBy: null }));
      const [date, received, logo] = [named.layout['.doc .d']![0]!, named.layout['.doc .r']![0]!, named.layout['.logo']![0]!];

      expect(received.y, language).toBeCloseTo(date.y + date.h, 5);
      expect(received.y + received.h).toBeLessThanOrEqual(logo.y + logo.h);
      // Nothing under the letterhead moves for it: the panel and the band are as designed.
      for (const part of ['.rule', '.sec', '.band']) expect(named.layout[part], `${language} ${part}`).toEqual(unnamed.layout[part]);
    }
  });

  it('shortens a booker’s name too long for the letterhead, keeping it clear of the logo', async () => {
    for (const language of ['en', 'ur'] as const) {
      const receivedBy = 'Muhammad Abdullah Khan Niazi of the Saddar Bazaar Round';
      const { layout, text } = await paintPicture(thanks({ language, receivedBy }));
      const [received, logo] = [layout['.doc .r']![0]!, layout['.logo']![0]!];

      expect(overlap(received, logo), language).toBe(false);
      expect(text.find((line) => line.includes('Muhammad'))).toMatch(/…$/);
    }
  });

  it('keeps the panel above the band, however tall the band runs', async () => {
    const cases: Partial<ThanksPicture>[] = [
      {},
      { balance: '0', before: '25000' },
      { amount: '1234567.50', balance: '98765432.10', before: '99999999.60' },
      { receivedBy: null, before: null },
    ];
    for (const language of ['en', 'ur'] as const) {
      for (const overrides of cases) {
        const { layout } = await paintPicture(thanks({ language, ...overrides }));
        const [panel, content, band] = [layout['.sec']![0]!, layout['.sec-in']![0]!, layout['.band']![0]!];

        expect(panel.y + panel.h, `${language} ${JSON.stringify(overrides)}`).toBeLessThanOrEqual(band.y);
        expect(content.y + content.h).toBeLessThanOrEqual(panel.y + panel.h);
      }
    }
  });

  it('keeps the date, time and booker clear of the logo or the shop’s name, giving the time its own line where they would meet', async () => {
    const late = { paidOn: '2026-09-30', paidAt: '12:45' };
    const marks = [
      { shop: business, lines: { en: 1, ur: 1 } },
      { shop: { ...business, logo: wideLogo() }, lines: { en: 2, ur: 1 } },
      // Urdu's date and time are the narrower: they still fit beside the shop's name.
      { shop: { ...business, logo: null, name: 'Muhammad Abdullah General Store' }, lines: { en: 2, ur: 1 } },
    ];
    for (const language of ['en', 'ur'] as const) {
      for (const { shop, lines } of marks) {
        const { layout, text } = await paintPicture(thanks({ ...late, language, business: shop }));
        const mark = (layout['.logo'] ?? layout['.brand'])!;
        const label = `${language} ${shop.logo ? 'logo' : 'name'}`;

        for (const line of [...layout['.doc .d']!, ...layout['.doc .r']!]) {
          for (const part of mark) {
            const gap = language === 'en' ? line.x - (part.x + part.w) : part.x - (line.x + line.w);
            expect(gap, label).toBeGreaterThanOrEqual(12);
          }
        }
        expect(layout['.doc .d'], label).toHaveLength(lines[language]);
        const time = language === 'en' ? '12:45 PM' : 'دوپہر 12:45';
        expect(text.some((line) => line.endsWith(time))).toBe(true);
      }
    }
  });

  it('names a method it does not know as it was recorded', async () => {
    expect(await says(thanks({ method: 'JazzCash', cash: false }))).toContain('Paid by JazzCash on 16 November 2026');
    expect(await says(thanks({ method: 'Bank', cash: false }))).toContain('Paid by bank transfer on 16 November 2026');
  });

  it('is written right to left in Urdu, keeping names and figures in Latin letters', async () => {
    const picture = thanks({ language: 'ur' });

    expect(await says(picture)).toEqual([
      'رسیدِ ادائیگی',
      '16 نومبر 2026، سہ پہر 3:45',
      'وصول کنندہ: Imran Yousaf',
      'محترم Ali Traders،',
      'ادائیگی کا بہت شکریہ',
      'وصول شدہ رقم',
      '25,000',
      'روپے',
      '16 نومبر 2026 کو نقد وصول ہوئے',
      'NAIMAT TRADERS ★ PAYMENT RECEIVED ★',
      'وصول',
      '16.11.2026',
      'باقی حساب',
      '55,576',
      'روپے',
      'اس ادائیگی سے پہلے',
      '80,576',
      'ہمیشہ ساتھ دینے کا شکریہ',
    ]);
    // Set against the right-hand margin.
    const hello = await box(picture, '.hello');
    expect(hello.x + hello.w).toBeCloseTo(338, 5);
    const amount = await box(picture, '.amt');
    expect(amount.x + amount.w).toBeCloseTo(338, 5);
  });

  it('puts the shop’s logo at the top', async () => {
    const logo = await box(thanks(), '.logo');

    expect(logo.y).toBe(16);
    expect(logo.h).toBe(62);
    expect(logo.x).toBe(22);
  });

  it('prints the shop’s name where the logo goes when there is no logo', async () => {
    const { text, layout } = await paintPicture(thanks({ business: { ...business, logo: null } }));

    expect(layout['.logo']).toBeUndefined();
    expect(text[0]).toBe('Naimat Traders');
  });

  it('never fetches a logo: only one carried in the picture itself is drawn', async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const { text, layout } = await paintPicture(thanks({ business: { ...business, logo: `http://127.0.0.1:${port}/logo.png` } }));

      expect(requests).toBe(0);
      expect(layout['.logo']).toBeUndefined();
      expect(text[0]).toBe('Naimat Traders');
    } finally {
      server.close();
    }
  });
});

describe('the reminder picture', () => {
  it('says what is open, since when, and who will call', async () => {
    expect(await says(reminder())).toEqual([
      'Balance reminder',
      '16 November 2026',
      'Dear Ali Traders,',
      'A gentle reminder',
      'Still open on your account',
      '80,576',
      'Rs',
      'Open since 26 October, 21 days',
      'IY',
      'Imran Yousaf will visit you soon.',
      'Please hand the payment to them.',
      'Already paid? Let us know and we will check.',
    ]);
  });

  it('gives the year of an older due date, and one day as a day', async () => {
    expect(await says(reminder({ due: { date: '2025-12-30', daysLate: 321 } }))).toContain('Open since 30 December 2025, 321 days');
    expect(await says(reminder({ due: { date: '2026-11-15', daysLate: 1 } }))).toContain('Open since 15 November, 1 day');
  });

  it('leaves out the date when nothing is late, and promises a representative when no booker is known', async () => {
    const text = await says(reminder({ due: null, booker: null }));

    expect(text.join(' ')).not.toContain('Open since');
    expect(text.join(' ')).toContain('Our representative will be in touch soon.');
  });

  it('is written right to left in Urdu', async () => {
    expect(await says(reminder({ language: 'ur' }))).toEqual([
      'یاد دہانی',
      '16 نومبر 2026',
      'السلام علیکم Ali Traders،',
      'ایک یاد دہانی',
      'آپ کے حساب میں ابھی باقی',
      '80,576',
      'روپے',
      '26 اکتوبر سے باقی، 21 دن',
      'IY',
      'Imran Yousaf جلد آپ سے ملیں گے',
      'ادائیگی انہیں دے دیجیے گا۔',
      'اگر بھیج چکے ہیں تو بتا دیجیے، ہم چیک کر لیتے ہیں۔',
    ]);
    expect(await says(reminder({ language: 'ur', booker: null }))).toContain('ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔');
  });
});

describe('the drawing', () => {
  it('is a JPEG of 1080 by 1350 pixels', async () => {
    const { jpeg } = await paintPicture(thanks());

    expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const image = await loadImage(jpeg);
    expect([image.width, image.height]).toEqual([1080, 1350]);
  });

  it('draws a name exactly as it is written, whatever it contains', async () => {
    expect(await says(reminder({ customer: '<script>alert(1)</script> & "Co"' }))).toContain('Dear <script>alert(1)</script> & "Co",');
  });

  it('shortens a name too long for its line, ending it with an ellipsis', async () => {
    const picture = thanks({ customer: 'Muhammad Abdullah General Store & Wholesale Karachi' });

    expect(await says(picture)).toContain('Dear Muhammad Abdullah General Store & Wholes…');
    expect((await box(picture, '.hello')).w).toBeLessThanOrEqual(316);
  });
});

describe('the logo', () => {
  it('becomes a data URL of its own type, told by its first bytes', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

    expect(logoDataUrl(png)).toBe(`data:image/png;base64,${png.toString('base64')}`);
    expect(logoDataUrl(jpeg)).toMatch(/^data:image\/jpeg;base64,/);
    expect(logoDataUrl(webp)).toMatch(/^data:image\/webp;base64,/);
  });

  it('is left out when it is not an image Business settings accepts', () => {
    expect(logoDataUrl(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
  });
});
