import {
  clockTime,
  currencyLabel,
  dateParts,
  dayPart,
  initials,
  methodKind,
  monthName,
  pictureAmount,
  pictureDate,
  pictureTime,
  stampDate,
} from './picture.js';
import type { PictureLanguage, ReminderPicture, ThanksPicture } from './picture.js';

/**
 * What a picture says, word for word, in both languages: the approved wording, split
 * into the pieces a line is drawn from.
 *
 * A plain string is set in the picture's own face, Sora for English and Noto Nastaliq
 * Urdu for Urdu. A `{ latin }` piece is a name or a figure: inside Urdu text it is set in
 * Sora, as the design has it, so every number on the picture matches, and a line may set
 * it apart in weight and colour in either language. A name written in Urdu script stays
 * in Nastaliq.
 *
 * Also the two sizing rules the design depends on: how large the amount may be beside
 * the stamp, and what goes round the stamp's ring.
 *
 * Pure: no canvas, no clock.
 */

export type Piece = string | { latin: string };
export type Pieces = Piece[];

export const COPY = {
  en: {
    thanksDoc: 'Payment receipt',
    reminderDoc: 'Balance reminder',
    thanksTitle: 'Thank you for your payment',
    reminderTitle: 'A gentle reminder',
    received: 'Amount received',
    open: 'Still open on your account',
    remaining: 'Balance remaining',
    before: 'Before this payment',
    clear: 'Your account is fully clear',
    clearNote: 'Nothing is left to pay.',
    thanksSign: 'Thank you for always being with us.',
    reminderSign: 'Already paid? Let us know and we will check.',
    receivedBy: 'Received by',
    stamp: 'RECEIVED',
    noBooker: 'Our representative will be in touch soon.',
    visitNote: 'Please hand the payment to them.',
  },
  ur: {
    thanksDoc: 'رسیدِ ادائیگی',
    reminderDoc: 'یاد دہانی',
    thanksTitle: 'ادائیگی کا بہت شکریہ',
    reminderTitle: 'ایک یاد دہانی',
    received: 'وصول شدہ رقم',
    open: 'آپ کے حساب میں ابھی باقی',
    remaining: 'باقی حساب',
    before: 'اس ادائیگی سے پہلے',
    clear: 'آپ کا حساب بالکل صاف ہے',
    clearNote: 'اب کوئی رقم باقی نہیں',
    thanksSign: 'ہمیشہ ساتھ دینے کا شکریہ',
    reminderSign: 'اگر بھیج چکے ہیں تو بتا دیجیے، ہم چیک کر لیتے ہیں۔',
    receivedBy: 'وصول کنندہ:',
    stamp: 'وصول',
    noBooker: 'ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔',
    visitNote: 'ادائیگی انہیں دے دیجیے گا۔',
  },
} as const;

/** Urdu, Arabic and Persian letters: a name written in them stays in Nastaliq. */
const URDU_SCRIPT = /\p{Script=Arabic}/u;

/** A name inside a line: in Sora inside Urdu text, unless it is itself written in Urdu script. */
export function namePiece(name: string, language: PictureLanguage): Piece {
  return language === 'ur' && !URDU_SCRIPT.test(name) ? { latin: name } : name;
}

/** A figure inside a line: always in Sora. */
const figure = (value: string | number, language: PictureLanguage): Piece =>
  language === 'ur' ? { latin: String(value) } : String(value);

/** A date: "16 November 2026", or "16 نومبر 2026" with the day and year in Sora. */
export function datePieces(key: string, language: PictureLanguage, withYear = true): Pieces {
  if (language === 'en') return [pictureDate(key, 'en', withYear)];
  const { day, month, year } = dateParts(key);
  return withYear
    ? [figure(day, 'ur'), ` ${monthName(month, 'ur')} `, figure(year, 'ur')]
    : [figure(day, 'ur'), ` ${monthName(month, 'ur')}`];
}

/** The greeting: "Dear Ali Traders," or "محترم Ali Traders،" (a thank-you), "السلام علیکم …،" (a reminder). */
export function greeting(customer: string, language: PictureLanguage, kind: 'thanks' | 'reminder'): Pieces {
  if (language === 'en') return [`Dear ${customer},`];
  return [kind === 'thanks' ? 'محترم ' : 'السلام علیکم ', namePiece(customer, 'ur'), '،'];
}

/** How the payment came, said the way each language says it. */
export function paidLine(picture: ThanksPicture): Pieces {
  const kind = methodKind(picture.method, picture.cash);
  if (picture.language === 'en') {
    const date = pictureDate(picture.paidOn, 'en');
    if (kind === 'cash') return [`Paid in cash on ${date}`];
    if (kind === 'bank') return [`Paid by bank transfer on ${date}`];
    if (kind === 'cheque') return [`Paid by cheque on ${date}`];
    return [`Paid by ${picture.method} on ${date}`];
  }
  const date = datePieces(picture.paidOn, 'ur');
  if (kind === 'cash') return [...date, ' کو نقد وصول ہوئے'];
  if (kind === 'bank') return [...date, ' کو بینک کے ذریعے وصول ہوئے'];
  if (kind === 'cheque') return [...date, ' کو چیک کے ذریعے وصول ہوئے'];
  return [...date, ' کو ', namePiece(picture.method, 'ur'), ' کے ذریعے وصول ہوئے'];
}

/**
 * When a payment was made, as the receipt's letterhead prints it: "16 November 2026, 3:45 PM",
 * or "16 نومبر 2026، سہ پہر 3:45"; and the date and time apart, for a line too narrow for both.
 */
export function receiptWhen(picture: ThanksPicture): { both: Pieces; date: Pieces; time: Pieces } {
  if (picture.language === 'en') {
    const [date, time] = [pictureDate(picture.paidOn, 'en'), pictureTime(picture.paidAt)];
    return { both: [`${date}, ${time}`], date: [date], time: [time] };
  }
  const date = datePieces(picture.paidOn, 'ur');
  const time = [`${dayPart(picture.paidAt)} `, figure(clockTime(picture.paidAt), 'ur')];
  return { both: [...date, '، ', ...time], date, time };
}

/** Who collected the money: "Received by Imran Yousaf", or "وصول کنندہ: …"; null when nobody was named. */
export function receivedLine(picture: ThanksPicture): Pieces | null {
  const name = picture.receivedBy?.trim();
  if (!name) return null;
  const copy = COPY[picture.language];
  return [`${copy.receivedBy} `, picture.language === 'en' ? { latin: name } : namePiece(name, 'ur')];
}

/** Since when a reminder's amount has been late: "Open since 26 October, 21 days". */
export function lateTag(picture: ReminderPicture): Pieces | null {
  if (!picture.due) return null;
  const sameYear = dateParts(picture.due.date).year === dateParts(picture.today).year;
  const date = datePieces(picture.due.date, picture.language, !sameYear);
  const days = picture.due.daysLate;
  if (picture.language === 'ur') return [...date, ' سے باقی، ', figure(days, 'ur'), ' دن'];
  return [`Open since ${(date[0] as string)}, ${days} ${days === 1 ? 'day' : 'days'}`];
}

/** Who will call: "Imran Yousaf will visit you soon." with the note under it, or the representative line. */
export function visitLines(picture: ReminderPicture): { initials: string | null; name: Pieces; note: string | null } {
  const copy = COPY[picture.language];
  if (!picture.booker) return { initials: null, name: [copy.noBooker], note: null };
  const name =
    picture.language === 'ur'
      ? [namePiece(picture.booker, 'ur'), ' جلد آپ سے ملیں گے']
      : [`${picture.booker} will visit you soon.`];
  return { initials: initials(picture.booker), name, note: copy.visitNote };
}

/** The currency as the hero and the band print it. */
export const currency = (picture: { business: { currency: string }; language: PictureLanguage }): string =>
  currencyLabel(picture.business.currency, picture.language);

export { pictureAmount, stampDate };

/**
 * How wide a figure is in the hero's Sora ExtraBold, in ems: a digit 0.63 and a comma or
 * point 0.23, the tightened letter-spacing included. Measured from drawn pictures.
 */
function figureEms(text: string): number {
  let ems = 0;
  for (const char of text) ems += char >= '0' && char <= '9' ? 0.63 : 0.23;
  return ems;
}

const HERO_MAX = 52;
/** The line the amount sits on: the picture's width less its margins, in CSS pixels. */
const LINE = 316;
/** The currency beside the amount, with the gap after it. */
const CURRENCY_ROOM: Record<PictureLanguage, number> = { en: 24, ur: 47 };
/** How far each stamp reaches into the line, with a little air kept clear. */
const STAMP_ROOM = { large: 87, small: 69 } as const;

export interface HeroLayout {
  /** The amount's size in CSS pixels. */
  size: number;
  stamp: keyof typeof STAMP_ROOM | null;
}

/**
 * The amount's size, and the stamp's, so a long amount never runs under the stamp or off
 * the page: the full size where it fits, then the smaller stamp, then a smaller figure.
 */
export function heroLayout(amount: string, language: PictureLanguage, stamped: boolean): HeroLayout {
  // A little slack over the measured widths, for rounding.
  const ems = figureEms(amount) * 1.02;
  const room = LINE - CURRENCY_ROOM[language];
  const fit = (space: number): number => Math.min(HERO_MAX, Math.floor(space / ems));
  if (!stamped) return { size: fit(room), stamp: null };
  if (fit(room - STAMP_ROOM.large) === HERO_MAX) return { size: HERO_MAX, stamp: 'large' };
  return { size: fit(room - STAMP_ROOM.small), stamp: 'small' };
}

/**
 * The words round the stamp's ring: the shop's name when it fits the ring and is written in
 * Latin letters (a name in Urdu script would run backwards round a circle), otherwise the
 * phrase twice, which fills the ring the same way.
 */
export function stampRing(businessName: string): string {
  const name = businessName.trim().replace(/\s+/g, ' ');
  const fits = name.length > 0 && name.length <= 18 && /^[\p{Script=Latin}\p{Nd}\s&.,'-]+$/u.test(name);
  return fits ? `${name.toUpperCase()} ★ PAYMENT RECEIVED ★` : 'PAYMENT RECEIVED ★ PAYMENT RECEIVED ★';
}
