import { describe, expect, it } from 'vitest';
import {
  currencyLabel,
  initials,
  isClear,
  methodKind,
  pictureAmount,
  pictureDate,
  pictureLanguage,
  stampDate,
} from '../../src/modules/whatsapp/pictures/picture.js';
import type { PictureBusiness, ReminderPicture, ThanksPicture } from '../../src/modules/whatsapp/pictures/picture.js';
import { heroLayout, pictureHtml, stampRing } from '../../src/modules/whatsapp/pictures/picture-html.js';
import { browserCandidates } from '../../src/modules/whatsapp/pictures/picture-browser.js';
import { logoDataUrl } from '../../src/modules/whatsapp/pictures/pictures.js';

/**
 * The WhatsApp pictures without a browser: what each one says, in both languages, and
 * the rules that keep long names and amounts inside the picture. What they look like
 * is checked by drawing them; what they say is checked here.
 */

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const business: PictureBusiness = { name: 'Naimat Traders', currency: 'PKR', timezone: 'Asia/Karachi', logo: LOGO };

const thanks = (overrides: Partial<ThanksPicture> = {}): ThanksPicture => ({
  kind: 'thanks',
  language: 'en',
  business,
  customer: 'Ali Traders',
  paidOn: '2026-11-16',
  method: 'Cash',
  cash: true,
  amount: '25000',
  balance: '55576',
  before: '80576',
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

/** The words on the page, without its markup, styles or fonts. */
const words = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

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

  it('makes room for a longer amount with the smaller stamp, then a smaller figure, never past the stamp', () => {
    expect(heroLayout('125,000', 'en', true)).toEqual({ size: 52, stamp: 'small' });
    const long = heroLayout('1,234,567.50', 'en', true);
    expect(long.stamp).toBe('small');
    expect(long.size).toBeLessThan(40);
    expect(long.size).toBeGreaterThanOrEqual(28);
    // Without a stamp, the same amount has the whole line.
    expect(heroLayout('1,234,567.50', 'en', false).size).toBeGreaterThan(long.size);
  });
});

describe('the thank-you picture', () => {
  it('says what was received, how and when, what is left and what was owed before, under the shop’s logo', () => {
    const html = pictureHtml(thanks(), '');
    const text = words(html);

    expect(html).toContain(`<img class="logo" src="${LOGO}"`);
    expect(text).toContain('Payment receipt 16 November 2026');
    expect(text).toContain('Dear Ali Traders,');
    expect(text).toContain('Thank you for your payment');
    expect(text).toContain('Amount received Rs 25,000');
    expect(text).toContain('Paid in cash on 16 November 2026');
    expect(text).toContain('Balance remaining Rs 55,576');
    expect(text).toContain('Before this payment Rs 80,576');
    expect(text).toContain('Thank you for always being with us.');
    expect(text).toContain('NAIMAT TRADERS ★ PAYMENT RECEIVED ★');
    expect(text).toContain('16.11.2026');
  });

  it('turns into the account-clear picture when nothing is left to pay', () => {
    const text = words(pictureHtml(thanks({ balance: '0', before: '25000' }), ''));

    expect(text).toContain('Your account is fully clear');
    expect(text).toContain('Nothing is left to pay.');
    expect(text).not.toContain('Balance remaining');
  });

  it('leaves out what was owed before when it is not known to add up', () => {
    expect(words(pictureHtml(thanks({ before: null }), ''))).not.toContain('Before this payment');
  });

  it('names a method it does not know as it was recorded', () => {
    expect(words(pictureHtml(thanks({ method: 'JazzCash', cash: false }), ''))).toContain('Paid by JazzCash on 16 November 2026');
    expect(words(pictureHtml(thanks({ method: 'Bank', cash: false }), ''))).toContain('Paid by bank transfer on');
  });

  it('is written right to left in Urdu, keeping names and figures in Latin letters', () => {
    const html = pictureHtml(thanks({ language: 'ur' }), '');
    const text = words(html);

    expect(html).toContain('<html lang="ur" dir="rtl">');
    expect(text).toContain('رسیدِ ادائیگی');
    expect(text).toContain('محترم Ali Traders ،');
    expect(text).toContain('وصول شدہ رقم 25,000 روپے');
    expect(text).toContain('16 نومبر 2026 کو نقد وصول ہوئے');
    expect(text).toContain('باقی حساب');
    expect(html).toContain('<span class="lat">Ali Traders</span>');
  });

  it('prints the shop’s name where the logo goes when there is no logo', () => {
    const html = pictureHtml(thanks({ business: { ...business, logo: null } }), '');

    expect(html).not.toContain('<img');
    expect(html).toContain('<div class="brand">Naimat Traders</div>');
  });
});

describe('the reminder picture', () => {
  it('says what is open, since when, and who will call', () => {
    const text = words(pictureHtml(reminder(), ''));

    expect(text).toContain('Balance reminder 16 November 2026');
    expect(text).toContain('A gentle reminder');
    expect(text).toContain('Still open on your account Rs 80,576');
    expect(text).toContain('Open since 26 October, 21 days');
    expect(text).toContain('IY Imran Yousaf will visit you soon. Please hand the payment to them.');
    expect(text).toContain('Already paid? Let us know and we will check.');
  });

  it('gives the year of an older due date, and one day as a day', () => {
    expect(words(pictureHtml(reminder({ due: { date: '2025-12-30', daysLate: 321 } }), ''))).toContain('Open since 30 December 2025, 321 days');
    expect(words(pictureHtml(reminder({ due: { date: '2026-11-15', daysLate: 1 } }), ''))).toContain('Open since 15 November, 1 day');
  });

  it('leaves out the date when nothing is late, and promises a representative when no booker is known', () => {
    const text = words(pictureHtml(reminder({ due: null, booker: null }), ''));

    expect(text).not.toContain('Open since');
    expect(text).toContain('Our representative will be in touch soon.');
  });

  it('is written right to left in Urdu', () => {
    const text = words(pictureHtml(reminder({ language: 'ur' }), ''));

    expect(text).toContain('السلام علیکم Ali Traders ،');
    expect(text).toContain('ایک یاد دہانی');
    expect(text).toContain('26 اکتوبر سے باقی، 21 دن');
    expect(text).toContain('Imran Yousaf جلد آپ سے ملیں گے');
    expect(text).toContain('ادائیگی انہیں دے دیجیے گا۔');
    expect(words(pictureHtml(reminder({ language: 'ur', booker: null }), ''))).toContain('ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔');
  });
});

describe('the page', () => {
  it('cannot be steered by a name: every value is escaped', () => {
    const html = pictureHtml(
      thanks({ customer: '<script>alert(1)</script> & "Co"', method: '<b>x</b>', cash: false, business: { ...business, name: '<i>Shop</i>', logo: null } }),
      '',
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<i>Shop</i>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Co&quot;');
  });

  it('may load nothing: no scripts, no network, only its own styles, fonts and logo', () => {
    const html = pictureHtml(thanks(), '');

    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"`);
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('carries the fonts it is given', () => {
    expect(pictureHtml(thanks(), '@font-face{font-family:Sora}')).toContain('@font-face{font-family:Sora}');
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

describe('finding a browser', () => {
  it('looks for Chrome, then Edge, where Windows installs them', () => {
    const found = browserCandidates('win32', {
      PROGRAMFILES: 'C:\\Program Files',
      'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
      LOCALAPPDATA: 'C:\\Users\\shop\\AppData\\Local',
    });

    expect(found[0]).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
    expect(found).toContain('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
    expect(found.findIndex((item) => item.includes('Edge'))).toBeGreaterThan(found.findLastIndex((item) => item.includes('Chrome')));
  });

  it('knows the usual places on Linux and macOS', () => {
    expect(browserCandidates('linux', {})).toContain('/usr/bin/google-chrome-stable');
    expect(browserCandidates('darwin', {})).toContain('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  });
});
