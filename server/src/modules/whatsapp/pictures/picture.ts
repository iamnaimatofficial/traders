import { toDecimal } from '../../../utils/numeric.js';

/**
 * What a WhatsApp picture shows: everything it prints, and nothing it has to look up.
 *
 * Two pictures, each in English and in Urdu. The thank-you for a payment (and its
 * account-clear form, when nothing is left to pay), and the reminder of a balance.
 * Built by `render.ts` from the same figures as the message text, which goes with the
 * picture as its caption, so the two always say the same thing.
 */

export type PictureLanguage = 'en' | 'ur';

/** The shop as the pictures show it. */
export interface PictureBusiness {
  name: string;
  currency: string;
  /** The IANA zone the shop trades in, for the local day a payment fell on. */
  timezone: string;
  /** The logo set in Business settings, as a data URL; null prints the shop's name instead. */
  logo: string | null;
}

export interface ThanksPicture {
  kind: 'thanks';
  language: PictureLanguage;
  business: PictureBusiness;
  /** The customer as they are addressed: their "address as" name, or their name. */
  customer: string;
  /** The local day the payment was made, `YYYY-MM-DD`. */
  paidOn: string;
  /** The local time it was made, `HH:mm` on the 24-hour clock. */
  paidAt: string;
  /** The payment method's name, as recorded with the payment. */
  method: string;
  /** Whether the method is one that puts money in the drawer, as set in Payment methods. */
  cash: boolean;
  amount: string;
  /** What is still owed. Zero or less is an account fully clear. */
  balance: string;
  /** What was owed just before this payment, when nothing else has touched the account since; otherwise null. */
  before: string | null;
  /** The order booker who collected the money, by name; null when nobody was named. */
  receivedBy: string | null;
}

export interface ReminderPicture {
  kind: 'reminder';
  language: PictureLanguage;
  business: PictureBusiness;
  customer: string;
  /** The local day the reminder goes, `YYYY-MM-DD`. */
  today: string;
  amount: string;
  /** The day the money fell due and how many days late it is; null when it is not late. */
  due: { date: string; daysLate: number } | null;
  /** The order booker who will call, by name; null when nobody is known. */
  booker: string | null;
}

export type PictureSpec = ThanksPicture | ReminderPicture;

/** The picture language for the shop's message language: Urdu script for Urdu, English for Roman Urdu. */
export const pictureLanguage = (messageLanguage: 'ROMAN_URDU' | 'URDU'): PictureLanguage =>
  messageLanguage === 'URDU' ? 'ur' : 'en';

const MONTHS: Record<PictureLanguage, readonly string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ur: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
};

/** The parts of a `YYYY-MM-DD` key. */
export function dateParts(key: string): { day: number; month: number; year: number } {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  return { day, month, year };
}

/** A month's name in the picture's language. */
export const monthName = (month: number, language: PictureLanguage): string => MONTHS[language][month - 1] ?? '';

/** A date key as a picture prints it: "16 November 2026", or "16 November" without the year. */
export function pictureDate(key: string, language: PictureLanguage, withYear = true): string {
  const { day, month, year } = dateParts(key);
  return `${day} ${monthName(month, language)}${withYear ? ` ${year}` : ''}`;
}

function timeParts(key: string): { hour: number; minute: number } {
  const [hour = 0, minute = 0] = key.split(':').map(Number);
  return { hour, minute };
}

/** A `HH:mm` key on the twelve-hour clock, as both pictures print its figures: "3:45", "12:05". */
export function clockTime(key: string): string {
  const { hour, minute } = timeParts(key);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, '0')}`;
}

/** A `HH:mm` key as the English picture prints it: "3:45 PM". */
export const pictureTime = (key: string): string => `${clockTime(key)} ${timeParts(key).hour < 12 ? 'AM' : 'PM'}`;

/**
 * The part of the day an Urdu reader gives a time on the twelve-hour clock: صبح from four in
 * the morning, دوپہر from noon, سہ پہر from three, شام from five and رات from eight.
 */
export function dayPart(key: string): string {
  const { hour } = timeParts(key);
  if (hour >= 4 && hour < 12) return 'صبح';
  if (hour >= 12 && hour < 15) return 'دوپہر';
  if (hour >= 15 && hour < 17) return 'سہ پہر';
  if (hour >= 17 && hour < 20) return 'شام';
  return 'رات';
}

/** A date key as a stamp prints it: "16.11.2026". */
export function stampDate(key: string): string {
  const { day, month, year } = dateParts(key);
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;
}

/** An amount with its thousands marked and no ".00": "25,000", "1,250.50". Never signed. */
export function pictureAmount(value: string): string {
  const [whole = '0', fraction = '00'] = toDecimal(value).abs().toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === '00' ? grouped : `${grouped}.${fraction}`;
}

/** The currency as the picture names it: "Rs" and "روپے" for rupees, the code for anything else. */
export function currencyLabel(currency: string, language: PictureLanguage): string {
  if (currency.toUpperCase() !== 'PKR') return currency;
  return language === 'ur' ? 'روپے' : 'Rs';
}

/**
 * The usual ways a shop is paid, so each language can say them its own way: cash by the
 * method's cash setting or its name, a bank or a cheque by name. Null for anything else,
 * which the picture names as it is recorded.
 */
export function methodKind(method: string, cash = false): 'cash' | 'bank' | 'cheque' | null {
  const name = method.trim().toLowerCase();
  if (cash || name === 'cash' || name === 'naqd') return 'cash';
  if (name.startsWith('bank')) return 'bank';
  if (name === 'cheque' || name === 'check') return 'cheque';
  return null;
}

/** True when a thank-you leaves nothing to pay. */
export const isClear = (picture: ThanksPicture): boolean => !toDecimal(picture.balance).gt(0);

/** A person's initials for an avatar: the first letter of their first two names. */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase();
}
