// /**
//  * Every customer-facing sentence the shop sends over WhatsApp lives here and nowhere else.
//  *
//  * The text is the wording in docs/superpowers/specs/2026-11-08-recovery-engine-design.md,
//  * copied verbatim, so change it there first. The module is pure: it reads no settings and no
//  * database, and is given amounts as decimal strings and dates as `YYYY-MM-DD` keys.
//  *
//  * Each group has two or three versions per language. The version sent is the number of earlier
//  * messages of that group, modulo the number of versions, so a customer never gets the same text
//  * twice in a row.
//  */

// export type MessageLanguage = 'ROMAN_URDU' | 'URDU';

// export type TemplateGroup =
//   | 'reminder1'
//   | 'reminder2'
//   | 'reminderShort'
//   | 'thanks'
//   | 'thanksClear'
//   | 'invoice'
//   | 'invoicePaid'
//   | 'bookerAlert';

// export interface Voice {
//   language: MessageLanguage;
//   /** Who the messages are signed by. Empty or null signs them with the shop name. */
//   sender: string | null;
//   shop: string;
//   currency: string;
// }

// export interface Rendered {
//   text: string;
//   group: TemplateGroup;
// }

// /** Reminder 1 and the new-invoice messages are signed with sender and shop; the rest, sender only. */
// const FULL_SIGNATURE: ReadonlySet<TemplateGroup> = new Set<TemplateGroup>(['reminder1', 'invoice', 'invoicePaid']);

// /** The booker's list stops here; the rest are left to the challan. */
// const MAX_ROUTE_LINES = 15;

// const MONTHS: Record<MessageLanguage, readonly string[]> = {
//   ROMAN_URDU: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
//   URDU: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
// };

// // ---------------------------------------------------------------------------------------------
// // Values
// // ---------------------------------------------------------------------------------------------

// const DECIMAL = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

// interface ParsedAmount {
//   negative: boolean;
//   whole: string;
//   /** Always two digits. */
//   fraction: string;
// }

// function parseAmount(value: string): ParsedAmount {
//   const match = DECIMAL.exec(value.trim());
//   if (!match) throw new Error(`Not a decimal amount: "${value}"`);
//   return {
//     negative: match[1] === '-',
//     whole: (match[2] as string).replace(/^0+(?=\d)/, ''),
//     fraction: (match[3] ?? '').padEnd(2, '0'),
//   };
// }

// /** -1, 0 or 1, from the decimal string alone. */
// function amountSign(value: string): -1 | 0 | 1 {
//   const { negative, whole, fraction } = parseAmount(value);
//   if (whole === '0' && fraction === '00') return 0;
//   return negative ? -1 : 1;
// }

// /** "12500.00" is "Rs 12,500" / "12,500 روپے"; paisa show only when they are not zero. */
// export function formatAmount(value: string, voice: Voice): string {
//   const { whole, fraction } = parseAmount(value);
//   const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
//   const number = `${amountSign(value) < 0 ? '-' : ''}${grouped}${fraction === '00' ? '' : `.${fraction}`}`;
//   const currency = voice.currency.trim();
//   if (currency.toUpperCase() === 'PKR') {
//     return voice.language === 'URDU' ? `${number} روپے` : `Rs ${number}`;
//   }
//   return voice.language === 'URDU' ? `${number} ${currency}` : `${currency} ${number}`;
// }

// /** "2026-10-08" is "8 October" / "8 اکتوبر". */
// export function formatDueDate(dateKey: string, language: MessageLanguage): string {
//   const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
//   const month = match ? MONTHS[language][Number(match[2]) - 1] : undefined;
//   if (!match || !month) throw new Error(`Not a date key: "${dateKey}"`);
//   return `${Number(match[3])} ${month}`;
// }

// /** The last line of a message: `— Naimat, Naimat Traders`, `— Naimat`, or `— Naimat Traders`. */
// export function signatureLine(voice: Voice, full: boolean): string {
//   const sender = voice.sender?.trim();
//   if (!sender) return `— ${voice.shop}`;
//   return full ? `— ${sender}, ${voice.shop}` : `— ${sender}`;
// }

// export function variantIndex(sentBefore: number, versions: number): number {
//   return ((sentBefore % versions) + versions) % versions;
// }

// // ---------------------------------------------------------------------------------------------
// // Rendering
// // ---------------------------------------------------------------------------------------------

// /** `signature` is the spec's {signature} token: a line break, then the signature line. */
// type Version<C> = (c: C, signature: string) => string;
// type Versions<C> = Record<MessageLanguage, readonly Version<C>[]>;

// function render<C>(group: TemplateGroup, versions: Versions<C>, ctx: C, voice: Voice, sentBefore: number): Rendered {
//   const list = versions[voice.language];
//   const version = list[variantIndex(sentBefore, list.length)];
//   if (!version) throw new Error(`No versions of ${group} in ${voice.language}`);
//   return { group, text: version(ctx, `\n${signatureLine(voice, FULL_SIGNATURE.has(group))}`) };
// }

// // ---------------------------------------------------------------------------------------------
// // Reminders
// // ---------------------------------------------------------------------------------------------

// interface ReminderCtx {
//   who: string;
//   amount: string;
//   due: string;
//   late: number;
//   booker: string | null;
// }

// const NO_BOOKER_ROMAN = 'Hamara numainda jald aap se raabta karega.';
// const NO_BOOKER_URDU = 'ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔';

// const REMINDER_1: Versions<ReminderCtx> = {
//   ROMAN_URDU: [
//     ({ who, amount, due }, s) =>
//       `Assalam o Alaikum ${who}, kaise hain aap? Bas yaad dilana tha ke aap ka ${amount} ka hisaab ${due} se baqi hai. Jab sahulat ho, ada kar dijiye ga. Agar bhej chuke hain to bata dijiye, hum check kar lete hain. Shukriya${s}`,
//     ({ who, amount, due }, s) =>
//       `Assalam o Alaikum ${who}, umeed hai sab khairiyat hai. Aap ka ${amount} ka payment ${due} ko due tha. Fursat mile to ada kar dein. Agar pehle hi de chuke hain to is message ko chhor dijiye.${s}`,
//     ({ who, amount, due }, s) =>
//       `${who}, Assalam o Alaikum. Ek chhoti si yaad dehani, aap ke ${amount} ${due} se baqi hain. Mumkin ho to is hafte ada kar dein. Bohat shukriya${s}`,
//   ],
//   URDU: [
//     ({ who, amount, due }, s) =>
//       `السلام علیکم ${who}، کیسے ہیں آپ؟ بس یاد دلانا تھا کہ آپ کا ${amount} کا حساب ${due} سے باقی ہے۔ جب سہولت ہو، ادا کر دیجیے گا۔ اگر بھیج چکے ہیں تو بتا دیجیے، ہم چیک کر لیتے ہیں۔ شکریہ${s}`,
//     ({ who, amount, due }, s) =>
//       `السلام علیکم ${who}، امید ہے سب خیریت ہے۔ آپ کی ${amount} کی ادائیگی ${due} کو واجب تھی۔ فرصت ملے تو ادا کر دیں۔ اگر پہلے ہی دے چکے ہیں تو اس پیغام کو چھوڑ دیجیے۔${s}`,
//     ({ who, amount, due }, s) =>
//       `${who}، السلام علیکم۔ ایک چھوٹی سی یاد دہانی، آپ کے ${amount} ${due} سے باقی ہیں۔ ممکن ہو تو اس ہفتے ادا کر دیں۔ بہت شکریہ${s}`,
//   ],
// };

// const REMINDER_2: Versions<ReminderCtx> = {
//   ROMAN_URDU: [
//     ({ who, amount, booker }, s) => {
//       const visit = booker
//         ? `Hamare numainde ${booker} is hafte aap ke paas aayenge, meherbani kar ke payment tayyar rakhiye ga.`
//         : NO_BOOKER_ROMAN;
//       return `Assalam o Alaikum ${who}, aap ka ${amount} ka payment kaafi din se ruka hua hai. ${visit} Koi masla ho to mujhe bata dein, mil kar hal nikal lete hain.${s}`;
//     },
//     ({ who, amount, due, late, booker }, s) => {
//       const visit = booker ? `${booker} jald aap se milenge, payment unhein de dijiye ga.` : NO_BOOKER_ROMAN;
//       return `${who}, Assalam o Alaikum. Aap ka ${amount} ka hisaab ${due} se baqi hai, ab ${late} din ho gaye hain. ${visit} Shukriya${s}`;
//     },
//   ],
//   URDU: [
//     ({ who, amount, booker }, s) => {
//       const visit = booker
//         ? `ہمارے نمائندے ${booker} اس ہفتے آپ کے پاس آئیں گے، مہربانی کر کے ادائیگی تیار رکھیے گا۔`
//         : NO_BOOKER_URDU;
//       return `السلام علیکم ${who}، آپ کی ${amount} کی ادائیگی کافی دن سے رکی ہوئی ہے۔ ${visit} کوئی مسئلہ ہو تو مجھے بتا دیں، مل کر حل نکال لیتے ہیں۔${s}`;
//     },
//     ({ who, amount, due, late, booker }, s) => {
//       const visit = booker ? `${booker} جلد آپ سے ملیں گے، ادائیگی انہیں دے دیجیے گا۔` : NO_BOOKER_URDU;
//       return `${who}، السلام علیکم۔ آپ کا ${amount} کا حساب ${due} سے باقی ہے، اب ${late} دن ہو گئے ہیں۔ ${visit} شکریہ${s}`;
//     },
//   ],
// };

// const REMINDER_SHORT: Versions<ReminderCtx> = {
//   ROMAN_URDU: [
//     ({ who, amount }, s) => `${who}, ${amount} abhi tak baqi hain. Aaj kal mein ada kar dein to bohat meherbani hogi.${s}`,
//     ({ who, amount }, s) =>
//       `Assalam o Alaikum ${who}, payment ka intezar hai (${amount}). Jitna ho sake aaj bhej dein, baqi baad mein dekh lete hain.${s}`,
//     ({ who, amount, late }, s) =>
//       `${who}, aap ka ${amount} ka hisaab ${late} din se ruka hai. Koi masla hai to bata dein, warna jald ada kar dein. Shukriya${s}`,
//   ],
//   URDU: [
//     ({ who, amount }, s) => `${who}، ${amount} ابھی تک باقی ہیں۔ آج کل میں ادا کر دیں تو بہت مہربانی ہوگی۔${s}`,
//     ({ who, amount }, s) =>
//       `السلام علیکم ${who}، ادائیگی کا انتظار ہے (${amount})۔ جتنا ہو سکے آج بھیج دیں، باقی بعد میں دیکھ لیتے ہیں۔${s}`,
//     ({ who, amount, late }, s) =>
//       `${who}، آپ کا ${amount} کا حساب ${late} دن سے رکا ہوا ہے۔ کوئی مسئلہ ہے تو بتا دیں، ورنہ جلد ادا کر دیں۔ شکریہ${s}`,
//   ],
// };

// /**
//  * Step 1 is the friendly reminder, step 2 the firm one that names the booker, step 3 and later
//  * (and a manual or bulk reminder, which has no step) the short ones.
//  *
//  * Reminders 1 and 2 name the day the money fell due; with no due date to name they fall back to
//  * the short reminder, which does not.
//  */
// export function reminderMessage(
//   step: number | null,
//   v: { addressAs: string; amount: string; dueDate: string | null; daysLate: number; booker: string | null },
//   voice: Voice,
//   sentBefore: number,
// ): Rendered {
//   const ctx: ReminderCtx = {
//     who: v.addressAs,
//     amount: formatAmount(v.amount, voice),
//     due: '',
//     late: v.daysLate,
//     booker: v.booker?.trim() || null,
//   };
//   if (v.dueDate !== null && (step === 1 || step === 2)) {
//     ctx.due = formatDueDate(v.dueDate, voice.language);
//     return step === 1
//       ? render('reminder1', REMINDER_1, ctx, voice, sentBefore)
//       : render('reminder2', REMINDER_2, ctx, voice, sentBefore);
//   }
//   return render('reminderShort', REMINDER_SHORT, ctx, voice, sentBefore);
// }

// // ---------------------------------------------------------------------------------------------
// // Thank-you
// // ---------------------------------------------------------------------------------------------

// interface ThanksCtx {
//   who: string;
//   amount: string;
//   balance: string;
// }

// const THANKS: Versions<ThanksCtx> = {
//   ROMAN_URDU: [
//     ({ who, amount, balance }, s) => `${who}, ${amount} mil gaye, bohat shukriya! Ab ${balance} baqi hain.${s}`,
//     ({ who, amount, balance }, s) => `Shukriya ${who}, aap ki payment ${amount} pohanch gayi hai. Baqi hisaab ${balance} hai.${s}`,
//   ],
//   URDU: [
//     ({ who, amount, balance }, s) => `${who}، ${amount} مل گئے، بہت شکریہ! اب ${balance} باقی ہیں۔${s}`,
//     ({ who, amount, balance }, s) => `شکریہ ${who}، آپ کی ادائیگی ${amount} پہنچ گئی ہے۔ باقی حساب ${balance} ہے۔${s}`,
//   ],
// };

// const THANKS_CLEAR: Versions<ThanksCtx> = {
//   ROMAN_URDU: [
//     ({ who, amount }, s) => `${who}, ${amount} mil gaye. Aap ka hisaab bilkul clear hai, hamesha saath dene ka shukriya!${s}`,
//     ({ who, amount }, s) =>
//       `Shukriya ${who}! ${amount} mil gaye aur aap ka poora hisaab clear ho gaya hai. Allah aap ke karobar mein barkat de.${s}`,
//   ],
//   URDU: [
//     ({ who, amount }, s) => `${who}، ${amount} مل گئے۔ آپ کا حساب بالکل صاف ہے، ہمیشہ ساتھ دینے کا شکریہ!${s}`,
//     ({ who, amount }, s) => `شکریہ ${who}! ${amount} مل گئے اور آپ کا پورا حساب صاف ہو گیا ہے۔ اللہ آپ کے کاروبار میں برکت دے۔${s}`,
//   ],
// };

// /** `balance` is what the customer owes after this payment; zero or less means the account is clear. */
// export function thankYouMessage(
//   v: { addressAs: string; amount: string; balance: string },
//   voice: Voice,
//   sentBefore: number,
// ): Rendered {
//   const ctx: ThanksCtx = {
//     who: v.addressAs,
//     amount: formatAmount(v.amount, voice),
//     balance: formatAmount(v.balance, voice),
//   };
//   return amountSign(v.balance) <= 0
//     ? render('thanksClear', THANKS_CLEAR, ctx, voice, sentBefore)
//     : render('thanks', THANKS, ctx, voice, sentBefore);
// }

// // ---------------------------------------------------------------------------------------------
// // New invoice
// // ---------------------------------------------------------------------------------------------

// interface InvoiceCtx {
//   who: string;
//   number: string;
//   total: string;
//   /** Null when nothing was paid on the sale. */
//   paid: string | null;
//   balance: string;
//   due: string;
// }

// const INVOICE: Versions<InvoiceCtx> = {
//   ROMAN_URDU: [
//     ({ who, total, paid, balance, due }, s) => {
//       const paidClause = paid ? `, aap ne ${paid} de diye` : '';
//       return `Assalam o Alaikum ${who}, aaj ki khareedari ka shukriya. Bill saath hai: ${total} ka${paidClause}. Ab kul hisaab ${balance} hai, ${due} tak clear kar dijiye ga.${s}`;
//     },
//     ({ who, number, total, balance, due }, s) =>
//       `${who}, aap ka aaj ka bill (${number}) saath bhej rahe hain. Bill ${total} ka hai aur ab tak ka kul hisaab ${balance} ban gaya hai. ${due} tak ada kar dein to meherbani. Shukriya${s}`,
//   ],
//   URDU: [
//     ({ who, total, paid, balance, due }, s) => {
//       const paidClause = paid ? `، آپ نے ${paid} دے دیے` : '';
//       return `السلام علیکم ${who}، آج کی خریداری کا شکریہ۔ بل ساتھ ہے: ${total} کا${paidClause}۔ اب کل حساب ${balance} ہے، ${due} تک صاف کر دیجیے گا۔${s}`;
//     },
//     ({ who, number, total, balance, due }, s) =>
//       `${who}، آپ کا آج کا بل (${number}) ساتھ بھیج رہے ہیں۔ بل ${total} کا ہے اور اب تک کا کل حساب ${balance} بن گیا ہے۔ ${due} تک ادا کر دیں تو مہربانی۔ شکریہ${s}`,
//   ],
// };

// const INVOICE_PAID: Versions<{ who: string; total: string }> = {
//   ROMAN_URDU: [
//     ({ who, total }, s) =>
//       `Assalam o Alaikum ${who}, aaj ki khareedari ka shukriya. Bill saath hai, ${total} ka, poora ada ho gaya. Phir khidmat ka mauqa dijiye ga.${s}`,
//   ],
//   URDU: [
//     ({ who, total }, s) => `السلام علیکم ${who}، آج کی خریداری کا شکریہ۔ بل ساتھ ہے، ${total} کا، پورا ادا ہو گیا۔ پھر خدمت کا موقع دیجیے گا۔${s}`,
//   ],
// };

// /**
//  * The caption on the invoice PDF. `balance` is the customer's whole balance after the sale; zero
//  * or less means nothing is owed, and then no due date is named (so `dueDate` is not read).
//  */
// export function invoiceMessage(
//   v: { addressAs: string; invoiceNumber: string; total: string; paid: string; balance: string; dueDate: string },
//   voice: Voice,
//   sentBefore: number,
// ): Rendered {
//   const total = formatAmount(v.total, voice);
//   if (amountSign(v.balance) <= 0) {
//     return render('invoicePaid', INVOICE_PAID, { who: v.addressAs, total }, voice, sentBefore);
//   }
//   const ctx: InvoiceCtx = {
//     who: v.addressAs,
//     number: v.invoiceNumber,
//     total,
//     paid: amountSign(v.paid) > 0 ? formatAmount(v.paid, voice) : null,
//     balance: formatAmount(v.balance, voice),
//     due: formatDueDate(v.dueDate, voice.language),
//   };
//   return render('invoice', INVOICE, ctx, voice, sentBefore);
// }

// // ---------------------------------------------------------------------------------------------
// // Order booker messages (sent from part 4)
// // ---------------------------------------------------------------------------------------------

// interface RouteWording {
//   header(v: { bookerName: string; routeDay: string; areas: string }): string;
//   line(n: number, name: string, amount: string, daysLate: number, serious: boolean): string;
//   rest(count: number): string;
//   closing(signature: string): string;
//   nothingLate(v: { bookerName: string; routeDay: string; areas: string }, signature: string): string;
// }

// const ROUTE: Record<MessageLanguage, RouteWording> = {
//   ROMAN_URDU: {
//     header: ({ bookerName, routeDay, areas }) =>
//       `${bookerName}, kal ${routeDay} ko ${areas} ka round hai. Challan upar bhej diya hai. In customers se khaas taur par wasooli karni hai:`,
//     line: (n, name, amount, daysLate, serious) =>
//       serious
//         ? `${n}. ${name}, ${amount}, ${daysLate} din se baqi. Is pe khaas zor dena, kaafi der ho gayi hai.`
//         : `${n}. ${name}, ${amount}, ${daysLate} din`,
//     rest: (count) => `Baqi ${count} customers challan mein dekh lein.`,
//     closing: (s) => `Shukriya${s}`,
//     nothingLate: ({ bookerName, routeDay, areas }, s) =>
//       `${bookerName}, kal ${routeDay} ko ${areas} ka round hai. Challan upar bhej diya hai. Mashallah is round mein koi late customer nahi. Shukriya${s}`,
//   },
//   URDU: {
//     header: ({ bookerName, routeDay, areas }) =>
//       `${bookerName}، کل ${routeDay} کو ${areas} کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ان گاہکوں سے خاص طور پر وصولی کرنی ہے:`,
//     line: (n, name, amount, daysLate, serious) =>
//       serious
//         ? `${n}. ${name}، ${amount}، ${daysLate} دن سے باقی۔ اس پر خاص زور دینا، کافی دیر ہو گئی ہے۔`
//         : `${n}. ${name}، ${amount}، ${daysLate} دن`,
//     rest: (count) => `باقی ${count} گاہک چالان میں دیکھ لیں۔`,
//     closing: (s) => `شکریہ${s}`,
//     nothingLate: ({ bookerName, routeDay, areas }, s) =>
//       `${bookerName}، کل ${routeDay} کو ${areas} کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ماشاءاللہ اس راؤنڈ میں کوئی تاخیر والا گاہک نہیں۔ شکریہ${s}`,
//   },
// };

// /**
//  * The 3 PM list the day before a route: the most-late customers first, at most 15 of them, the
//  * "khaas zor dena" sentence only on those marked `serious` (Warning or Needs a visit).
//  */
// export function bookerRouteList(
//   v: {
//     bookerName: string;
//     routeDay: string;
//     areas: string;
//     customers: { name: string; amount: string; daysLate: number; serious: boolean }[];
//   },
//   voice: Voice,
// ): string {
//   const words = ROUTE[voice.language];
//   const signature = `\n${signatureLine(voice, false)}`;
//   if (v.customers.length === 0) return words.nothingLate(v, signature);

//   const byLateness = [...v.customers].sort((a, b) => b.daysLate - a.daysLate);
//   const lines = byLateness
//     .slice(0, MAX_ROUTE_LINES)
//     .map((c, i) => words.line(i + 1, c.name, formatAmount(c.amount, voice), c.daysLate, c.serious));
//   if (byLateness.length > MAX_ROUTE_LINES) lines.push(words.rest(byLateness.length - MAX_ROUTE_LINES));
//   return [words.header(v), ...lines, words.closing(signature)].join('\n');
// }

// interface AlertCtx {
//   booker: string;
//   name: string;
//   area: string;
//   amount: string;
//   due: string;
//   late: number;
//   phone: string;
// }

// const BOOKER_ALERT: Versions<AlertCtx> = {
//   ROMAN_URDU: [
//     ({ booker, name, area, amount, due, phone }, s) =>
//       `${booker}, ${name} (${area}) ka ${amount} ${due} se baqi hai. Us taraf jayen to zaroor wasool kar lein. Phone: ${phone}. Shukriya${s}`,
//     ({ booker, name, area, amount, late, phone }, s) =>
//       `${booker}, ek zaroori wasooli: ${name}, ${area}. ${amount} ${late} din se ruka hua hai. Is hafte mil kar le lein. Phone ${phone}.${s}`,
//   ],
//   URDU: [
//     ({ booker, name, area, amount, due, phone }, s) =>
//       `${booker}، ${name} (${area}) کے ${amount} ${due} سے باقی ہیں۔ اس طرف جائیں تو ضرور وصول کر لیں۔ فون: ${phone}۔ شکریہ${s}`,
//     ({ booker, name, area, amount, late, phone }, s) =>
//       `${booker}، ایک ضروری وصولی: ${name}، ${area}۔ ${amount} ${late} دن سے رکا ہوا ہے۔ اس ہفتے مل کر لے لیں۔ فون ${phone}۔${s}`,
//   ],
// };

// /** The day-15 collection alert to the order booker. */
// export function bookerAlert(
//   v: { bookerName: string; name: string; area: string; amount: string; dueDate: string; daysLate: number; phone: string },
//   voice: Voice,
//   sentBefore: number,
// ): Rendered {
//   const ctx: AlertCtx = {
//     booker: v.bookerName,
//     name: v.name,
//     area: v.area,
//     amount: formatAmount(v.amount, voice),
//     due: formatDueDate(v.dueDate, voice.language),
//     late: v.daysLate,
//     phone: v.phone,
//   };
//   return render('bookerAlert', BOOKER_ALERT, ctx, voice, sentBefore);
// }


/**
 * Every customer-facing WhatsApp message template lives here.
 * Keep the wording in sync with docs/superpowers/specs/2026-11-08-recovery-engine-design.md.
 * The module is pure: it reads no settings and no database, and receives amounts as decimal
 * strings and dates as `YYYY-MM-DD` keys. Asterisks are intentional WhatsApp bold formatting.
 *
 * Each group has two or three versions per language. The version sent is the number of earlier
 * messages of that group, modulo the number of versions, so a customer never gets the same text
 * twice in a row.
 */

export type MessageLanguage = 'ROMAN_URDU' | 'URDU';

export type TemplateGroup =
  | 'reminder1'
  | 'reminder2'
  | 'reminderShort'
  | 'thanks'
  | 'thanksClear'
  | 'invoice'
  | 'invoicePaid'
  | 'bookerAlert';

export interface Voice {
  language: MessageLanguage;
  /** Who the messages are signed by. Empty or null signs them with the shop name. */
  sender: string | null;
  shop: string;
  currency: string;
}

export interface Rendered {
  text: string;
  group: TemplateGroup;
}

/** Reminder 1 and the new-invoice messages are signed with sender and shop; the rest, sender only. */
const FULL_SIGNATURE: ReadonlySet<TemplateGroup> = new Set<TemplateGroup>(['reminder1', 'invoice', 'invoicePaid']);

/** The booker's list stops here; the rest are left to the challan. */
const MAX_ROUTE_LINES = 15;

const MONTHS: Record<MessageLanguage, readonly string[]> = {
  ROMAN_URDU: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  URDU: ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'],
};

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

const DECIMAL = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

interface ParsedAmount {
  negative: boolean;
  whole: string;
  /** Always two digits. */
  fraction: string;
}

function parseAmount(value: string): ParsedAmount {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new Error(`Not a decimal amount: "${value}"`);
  return {
    negative: match[1] === '-',
    whole: (match[2] as string).replace(/^0+(?=\d)/, ''),
    fraction: (match[3] ?? '').padEnd(2, '0'),
  };
}

/** -1, 0 or 1, from the decimal string alone. */
function amountSign(value: string): -1 | 0 | 1 {
  const { negative, whole, fraction } = parseAmount(value);
  if (whole === '0' && fraction === '00') return 0;
  return negative ? -1 : 1;
}

/** "12500.00" is "Rs 12,500" / "12,500 روپے"; paisa show only when they are not zero. */
export function formatAmount(value: string, voice: Voice): string {
  const { whole, fraction } = parseAmount(value);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const number = `${amountSign(value) < 0 ? '-' : ''}${grouped}${fraction === '00' ? '' : `.${fraction}`}`;
  const currency = voice.currency.trim();
  if (currency.toUpperCase() === 'PKR') {
    return voice.language === 'URDU' ? `${number} روپے` : `Rs ${number}`;
  }
  return voice.language === 'URDU' ? `${number} ${currency}` : `${currency} ${number}`;
}

/** "2026-10-08" is "8 October" / "8 اکتوبر". */
export function formatDueDate(dateKey: string, language: MessageLanguage): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const month = match ? MONTHS[language][Number(match[2]) - 1] : undefined;
  if (!match || !month) throw new Error(`Not a date key: "${dateKey}"`);
  return `${Number(match[3])} ${month}`;
}

/** The last line of a message: `— Naimat, Naimat Traders`, `— Naimat`, or `— Naimat Traders`. */
export function signatureLine(voice: Voice, full: boolean): string {
  const sender = voice.sender?.trim();
  if (!sender) return `— ${voice.shop}`;
  return full ? `— ${sender}, ${voice.shop}` : `— ${sender}`;
}

export function variantIndex(sentBefore: number, versions: number): number {
  return ((sentBefore % versions) + versions) % versions;
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** `signature` is the spec's {signature} token: a line break, then the signature line. */
type Version<C> = (c: C, signature: string) => string;
type Versions<C> = Record<MessageLanguage, readonly Version<C>[]>;

/**
 * Drops spaces left at the end of a line. Wording such as "Shukriya! ${s}" puts one before the
 * signature's line break: WhatsApp does not show it, but it travels with a copied message and
 * makes two identical-looking texts differ.
 */
const tidy = (text: string): string => text.replace(/[ \t]+\n/g, '\n');

function render<C>(group: TemplateGroup, versions: Versions<C>, ctx: C, voice: Voice, sentBefore: number): Rendered {
  const list = versions[voice.language];
  const version = list[variantIndex(sentBefore, list.length)];
  if (!version) throw new Error(`No versions of ${group} in ${voice.language}`);
  return { group, text: tidy(version(ctx, `\n${signatureLine(voice, FULL_SIGNATURE.has(group))}`)) };
}

// ---------------------------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------------------------

interface ReminderCtx {
  amount: string;
  due: string;
  late: number;
  booker: string | null;
}

const NO_BOOKER_ROMAN = 'Hamara numainda jald aap se raabta karega.';
const NO_BOOKER_URDU = 'ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔';

const REMINDER_1: Versions<ReminderCtx> = {
  ROMAN_URDU: [
    ({ amount, due }, s) =>
      `👋 *Payment Reminder*\n\nAssalam o Alaikum!\n\nAap ki *${amount}* ki payment *${due}* se baqi hai. Jab sahulat ho, meherbani kar ke ada kar dein.\n\nAgar payment pehle hi bhej chuke hain to is message ko ignore kar dein ya humein bata dein taa-ke hum record check kar lein.\n\nBohat shukriya! ${s}`,
    ({ amount, due }, s) =>
      `🔔 *Payment Due*\n\nAssalam o Alaikum!\n\nAap ka *${amount}* ka hisaab *${due}* se baqi hai. Barah-e-karam apni sahulat ke mutabiq jald payment kar dein.\n\nAgar payment ho chuki hai to humein inform kar dein. Shukriya! ${s}`,
    ({ amount, due }, s) =>
      `📌 *Friendly Reminder*\n\nAssalam o Alaikum!\n\nYaad dehani ke liye message kar rahe hain: *${amount}* ki payment *${due}* se pending hai. Mumkin ho to is hafte ada kar dein.\n\nAap ke ta'awun ka shukriya! ${s}`,
  ],
  URDU: [
    ({ amount, due }, s) =>
      `👋 *ادائیگی کی یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *${amount}* کی ادائیگی *${due}* سے باقی ہے۔ جب سہولت ہو، مہربانی فرما کر ادا کر دیجیے۔\n\nاگر آپ پہلے ہی ادائیگی کر چکے ہیں تو اس پیغام کو نظر انداز کر دیں یا ہمیں بتا دیں تاکہ ہم ریکارڈ چیک کر لیں۔\n\nبہت شکریہ! ${s}`,
    ({ amount, due }, s) =>
      `🔔 *ادائیگی واجب ہے*\n\nالسلام علیکم!\n\nآپ کا *${amount}* کا حساب *${due}* سے باقی ہے۔ براہِ کرم اپنی سہولت کے مطابق جلد ادائیگی کر دیں۔\n\nاگر ادائیگی ہو چکی ہے تو ہمیں اطلاع دے دیں۔ شکریہ! ${s}`,
    ({ amount, due }, s) =>
      `📌 *یاد دہانی*\n\nالسلام علیکم!\n\nیاد دہانی کے لیے پیغام کر رہے ہیں کہ *${amount}* کی ادائیگی *${due}* سے باقی ہے۔ ممکن ہو تو اس ہفتے ادا کر دیں۔\n\nآپ کے تعاون کا شکریہ! ${s}`,
  ],
};

const REMINDER_2: Versions<ReminderCtx> = {
  ROMAN_URDU: [
    ({ amount, booker }, s) => {
      const visit = booker
        ? `Hamare numainde ${booker} is hafte aap ke paas aayenge. Meherbani kar ke payment tayyar rakhiye ga.`
        : NO_BOOKER_ROMAN;
      return `🔔 *Payment Follow-up*\n\nAssalam o Alaikum!\n\nAap ki *${amount}* ki payment kaafi arsay se baqi hai.\n\n${visit}\n\nAgar koi masla ya payment ka schedule ho to barah-e-karam humein bata dein taa-ke mil kar hal nikal saken.\n\nShukriya! ${s}`;
    },
    ({ amount, due, late, booker }, s) => {
      const visit = booker ? `${booker} jald aap se milenge. Meherbani kar ke payment unhein de dijiye ga.` : NO_BOOKER_ROMAN;
      return `📌 *Pending Payment*\n\nAssalam o Alaikum!\n\nAap ka *${amount}* ka hisaab *${due}* se baqi hai — *${late} din* ho gaye hain.\n\n${visit}\n\nMeherbani kar ke payment jald ada kar dein. Shukriya! ${s}`;
    },
  ],
  URDU: [
    ({ amount, booker }, s) => {
      const visit = booker
        ? `ہمارے نمائندے ${booker} اس ہفتے آپ کے پاس آئیں گے۔ مہربانی فرما کر ادائیگی تیار رکھیے گا۔`
        : NO_BOOKER_URDU;
      return `🔔 *ادائیگی کے بارے میں یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *${amount}* کی ادائیگی کافی عرصے سے باقی ہے۔\n\n${visit}\n\nاگر کوئی مسئلہ یا ادائیگی کا شیڈول ہو تو براہِ کرم ہمیں بتا دیں تاکہ مل کر حل نکال سکیں۔\n\nشکریہ! ${s}`;
    },
    ({ amount, due, late, booker }, s) => {
      const visit = booker ? `${booker} جلد آپ سے ملیں گے۔ مہربانی فرما کر ادائیگی انہیں دے دیجیے گا۔` : NO_BOOKER_URDU;
      return `📌 *باقی ادائیگی*\n\nالسلام علیکم!\n\nآپ کا *${amount}* کا حساب *${due}* سے باقی ہے — *${late} دن* ہو گئے ہیں۔\n\n${visit}\n\nبراہِ کرم جلد ادائیگی کر دیں۔ شکریہ! ${s}`;
    },
  ],
};

const REMINDER_SHORT: Versions<ReminderCtx> = {
  ROMAN_URDU: [
    ({ amount }, s) => `🔔 *Payment Reminder*\n\nAssalam o Alaikum!\n\nAap ki *${amount}* ki payment abhi baqi hai. Meherbani kar ke jald ada kar dein.\n\nBohat shukriya! ${s}`,
    ({ amount }, s) =>
      `💬 *Payment Update*\n\nAssalam o Alaikum!\n\n*${amount}* ki payment ka intezar hai. Jitni jaldi mumkin ho, payment bhej dein.\n\nAgar payment kar di hai to humein bata dein. Shukriya! ${s}`,
    ({ amount, late }, s) =>
      `📌 *Pending Balance*\n\nAssalam o Alaikum!\n\nAap ki *${amount}* ki payment *${late} din* se baqi hai. Agar koi masla hai to humein zaroor bata dein; warna meherbani kar ke jald ada kar dein.\n\nShukriya! ${s}`,
  ],
  URDU: [
    ({ amount }, s) => `🔔 *ادائیگی کی یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *${amount}* کی ادائیگی ابھی باقی ہے۔ مہربانی فرما کر جلد ادا کر دیں۔\n\nبہت شکریہ! ${s}`,
    ({ amount }, s) =>
      `💬 *ادائیگی کی معلومات*\n\nالسلام علیکم!\n\n*${amount}* کی ادائیگی کا انتظار ہے۔ براہِ کرم جتنی جلد ممکن ہو ادائیگی بھیج دیں۔\n\nاگر ادائیگی کر دی ہے تو ہمیں بتا دیں۔ شکریہ! ${s}`,
    ({ amount, late }, s) =>
      `📌 *باقی رقم*\n\nالسلام علیکم!\n\nآپ کی *${amount}* کی ادائیگی *${late} دن* سے باقی ہے۔ اگر کوئی مسئلہ ہے تو ہمیں ضرور بتائیں، ورنہ مہربانی فرما کر جلد ادا کر دیں۔\n\nشکریہ! ${s}`,
  ],
};

/**
 * Step 1 is the friendly reminder, step 2 the firm one that names the booker, step 3 and later
 * (and a manual or bulk reminder, which has no step) the short ones.
 *
 * Reminders 1 and 2 name the day the money fell due; with no due date to name they fall back to
 * the short reminder, which does not.
 */
export function reminderMessage(
  step: number | null,
  // addressAs is retained for caller compatibility; customer names are intentionally not sent.
  v: { addressAs?: string; amount: string; dueDate: string | null; daysLate: number; booker: string | null },
  voice: Voice,
  sentBefore: number,
): Rendered {
  const ctx: ReminderCtx = {
    amount: formatAmount(v.amount, voice),
    due: '',
    late: v.daysLate,
    booker: v.booker?.trim() || null,
  };
  if (v.dueDate !== null && (step === 1 || step === 2)) {
    ctx.due = formatDueDate(v.dueDate, voice.language);
    return step === 1
      ? render('reminder1', REMINDER_1, ctx, voice, sentBefore)
      : render('reminder2', REMINDER_2, ctx, voice, sentBefore);
  }
  return render('reminderShort', REMINDER_SHORT, ctx, voice, sentBefore);
}

// ---------------------------------------------------------------------------------------------
// Thank-you
// ---------------------------------------------------------------------------------------------

interface ThanksCtx {
  amount: string;
  balance: string;
}

const THANKS: Versions<ThanksCtx> = {
  ROMAN_URDU: [
    ({ amount, balance }, s) =>
      `✅ *Payment Received — Thank You*\n\nAap ki *${amount}* ki payment humein mil gayi hai. Bohat shukriya! \n\n*Remaining Balance:* *${balance}*\n\nAap ke ta'awun ka shukriya.${s}`,
    ({ amount, balance }, s) =>
      `💚 *Thank You for Your Payment*\n\n*${amount}* ki payment receive ho gayi hai.\n\n*Ab Baqi Hisaab:* *${balance}*\n\nBharosa karne aur saath dene ka bohat shukriya! ${s}`,
  ],
  URDU: [
    ({ amount, balance }, s) =>
      `✅ *ادائیگی موصول ہو گئی — شکریہ*\n\nآپ کی *${amount}* کی ادائیگی ہمیں موصول ہو گئی ہے۔ بہت شکریہ! \n\n*باقی رقم:* *${balance}*\n\nآپ کے تعاون کا شکریہ۔${s}`,
    ({ amount, balance }, s) =>
      `💚 *ادائیگی کرنے کا شکریہ*\n\n*${amount}* کی ادائیگی موصول ہو گئی ہے۔\n\n*اب باقی حساب:* *${balance}*\n\nآپ کے اعتماد اور ساتھ دینے کا بہت شکریہ! ${s}`,
  ],
};

const THANKS_CLEAR: Versions<ThanksCtx> = {
  ROMAN_URDU: [
    ({ amount }, s) =>
      `✅ *Payment Received — Account Clear*\n\nAap ki *${amount}* ki payment receive ho gayi hai aur aap ka poora hisaab clear hai.\n\nHamesha bharosa karne ka shukriya. Allah aap ke karobar mein barkat de! 🤲${s}`,
    ({ amount }, s) =>
      `🎉 *Thank You! No Outstanding Balance*\n\n*${amount}* receive ho gaye hain. Aap ka account bilkul clear hai — ab koi payment baqi nahi.\n\nAllah aap ke karobar mein barkat de. Bohat shukriya! 🤲${s}`,
  ],
  URDU: [
    ({ amount }, s) =>
      `✅ *ادائیگی موصول — حساب صاف*\n\nآپ کی *${amount}* کی ادائیگی موصول ہو گئی ہے اور آپ کا پورا حساب صاف ہے۔\n\nہم پر اعتماد کرنے کا شکریہ۔ اللہ آپ کے کاروبار میں برکت دے! 🤲${s}`,
    ({ amount }, s) =>
      `🎉 *شکریہ! کوئی رقم باقی نہیں*\n\n*${amount}* موصول ہو گئے ہیں۔ آپ کا اکاؤنٹ بالکل صاف ہے — اب کوئی ادائیگی باقی نہیں۔\n\nاللہ آپ کے کاروبار میں برکت دے۔ بہت شکریہ! 🤲${s}`,
  ],
};

/** `balance` is what the customer owes after this payment; zero or less means the account is clear. */
export function thankYouMessage(
  // addressAs is retained for caller compatibility; customer names are intentionally not sent.
  v: { addressAs?: string; amount: string; balance: string },
  voice: Voice,
  sentBefore: number,
): Rendered {
  const ctx: ThanksCtx = {
    amount: formatAmount(v.amount, voice),
    balance: formatAmount(v.balance, voice),
  };
  return amountSign(v.balance) <= 0
    ? render('thanksClear', THANKS_CLEAR, ctx, voice, sentBefore)
    : render('thanks', THANKS, ctx, voice, sentBefore);
}

// ---------------------------------------------------------------------------------------------
// New invoice
// ---------------------------------------------------------------------------------------------

interface InvoiceCtx {
  number: string;
  total: string;
  /** Null when nothing was paid on the sale. */
  paid: string | null;
  balance: string;
  due: string;
}

const INVOICE: Versions<InvoiceCtx> = {
  ROMAN_URDU: [
    ({ number, total, paid, balance, due }, s) => {
      const paidLine = paid ? `\n*Paid Today:* *${paid}*` : '';
      return `🧾 *New Invoice — Bill #${number}*\n\nAssalam o Alaikum!\n\nAaj ki khareedari ka shukriya. Aap ka bill saath attach hai.\n\n*Bill Amount:* *${total}*${paidLine}\n*Total Outstanding Balance:* *${balance}*\n*Payment Due Date:* *${due}*\n\nMeherbani kar ke due date tak payment ada kar dein. Shukriya! ${s}`;
    },
    ({ number, total, balance, due }, s) =>
      `🧾 *Your Invoice — #${number}*\n\nAssalam o Alaikum!\n\nAap ka bill saath bhej rahe hain.\n\n*Bill Amount:* *${total}*\n*Total Outstanding Balance:* *${balance}*\n*Due Date:* *${due}*\n\nBarah-e-karam due date tak adaigi kar dein. Bohat shukriya! ${s}`,
  ],
  URDU: [
    ({ number, total, paid, balance, due }, s) => {
      const paidLine = paid ? `\n*آج ادا کی گئی رقم:* *${paid}*` : '';
      return `🧾 *نیا بل — نمبر ${number}*\n\nالسلام علیکم!\n\nآج کی خریداری کا شکریہ۔ آپ کا بل ساتھ منسلک ہے۔\n\n*بل کی رقم:* *${total}*${paidLine}\n*کل باقی رقم:* *${balance}*\n*ادائیگی کی آخری تاریخ:* *${due}*\n\nبراہِ کرم آخری تاریخ تک ادائیگی کر دیں۔ شکریہ! ${s}`;
    },
    ({ number, total, balance, due }, s) =>
      `🧾 *آپ کا بل — نمبر ${number}*\n\nالسلام علیکم!\n\nآپ کا بل ساتھ بھیج رہے ہیں۔\n\n*بل کی رقم:* *${total}*\n*کل باقی رقم:* *${balance}*\n*ادائیگی کی آخری تاریخ:* *${due}*\n\nبراہِ کرم آخری تاریخ تک ادائیگی کر دیں۔ بہت شکریہ! ${s}`,
  ],
};

const INVOICE_PAID: Versions<{ total: string }> = {
  ROMAN_URDU: [
    ({ total }, s) =>
      `✅ *Invoice Paid in Full*\n\nAaj ki khareedari ka shukriya. *${total}* ka bill poori tarah ada ho chuka hai. Bill saath attach hai.\n\nDobara khidmat ka mauqa dene ka shukriya! ${s}`,
  ],
  URDU: [
    ({ total }, s) =>
      `✅ *بل مکمل ادا ہو گیا*\n\nآج کی خریداری کا شکریہ۔ *${total}* کا بل مکمل طور پر ادا ہو چکا ہے۔ بل ساتھ منسلک ہے۔\n\nدوبارہ خدمت کا موقع دینے کا شکریہ! ${s}`,
  ],
};

/**
 * The caption on the invoice PDF. `balance` is the customer's whole balance after the sale; zero
 * or less means nothing is owed, and then no due date is named (so `dueDate` is not read).
 */
export function invoiceMessage(
  // addressAs is retained for caller compatibility; customer names are intentionally not sent.
  v: { addressAs?: string; invoiceNumber: string; total: string; paid: string; balance: string; dueDate: string },
  voice: Voice,
  sentBefore: number,
): Rendered {
  const total = formatAmount(v.total, voice);
  if (amountSign(v.balance) <= 0) {
    return render('invoicePaid', INVOICE_PAID, { total }, voice, sentBefore);
  }
  const ctx: InvoiceCtx = {
    number: v.invoiceNumber,
    total,
    paid: amountSign(v.paid) > 0 ? formatAmount(v.paid, voice) : null,
    balance: formatAmount(v.balance, voice),
    due: formatDueDate(v.dueDate, voice.language),
  };
  return render('invoice', INVOICE, ctx, voice, sentBefore);
}

// ---------------------------------------------------------------------------------------------
// Order booker messages (sent from part 4)
// ---------------------------------------------------------------------------------------------

interface RouteWording {
  header(v: { bookerName: string; routeDay: string; areas: string }): string;
  line(n: number, name: string, amount: string, daysLate: number, serious: boolean): string;
  rest(count: number): string;
  closing(signature: string): string;
  nothingLate(v: { bookerName: string; routeDay: string; areas: string }, signature: string): string;
}

const ROUTE: Record<MessageLanguage, RouteWording> = {
  ROMAN_URDU: {
    header: ({ bookerName, routeDay, areas }) =>
      `📋 *Collection Route — ${routeDay}*\n\nAssalam o Alaikum ${bookerName}!\n\n📍 *Areas:* ${areas}\n📎 Challan upar bhej diya hai.\n\n⚠️ *Priority Collections:*`,
    line: (n, name, amount, daysLate, serious) =>
      serious
        ? `🔴 *${n}. ${name}* — *${amount}* — ${daysLate} din se baqi. Is customer se khaas taur par wasooli karni hai.`
        : `🟠 *${n}. ${name}* — ${amount} — ${daysLate} din se baqi`,
    rest: (count) => `📄 Baqi *${count}* customers challan mein dekh lein.`,
    closing: (s) => `Shukriya! ${s}`,
    nothingLate: ({ bookerName, routeDay, areas }, s) =>
      `📋 *Collection Route — ${routeDay}*\n\nAssalam o Alaikum ${bookerName}!\n\n📍 *Areas:* ${areas}\n📎 Challan upar bhej diya hai.\n\n✅ Is round mein koi late customer nahi. Mashallah!\n\nShukriya! ${s}`,
  },
  URDU: {
    header: ({ bookerName, routeDay, areas }) =>
      `📋 *وصولی کا روٹ — ${routeDay}*\n\nالسلام علیکم ${bookerName}!\n\n📍 *علاقے:* ${areas}\n📎 چالان اوپر بھیج دیا ہے۔\n\n⚠️ *اہم وصولیاں:*`,
    line: (n, name, amount, daysLate, serious) =>
      serious
        ? `🔴 *${n}. ${name}* — *${amount}* — ${daysLate} دن سے باقی۔ اس گاہک سے خاص طور پر وصولی کرنی ہے۔`
        : `🟠 *${n}. ${name}* — ${amount} — ${daysLate} دن سے باقی`,
    rest: (count) => `📄 باقی *${count}* گاہک چالان میں دیکھ لیں۔`,
    closing: (s) => `شکریہ! ${s}`,
    nothingLate: ({ bookerName, routeDay, areas }, s) =>
      `📋 *وصولی کا روٹ — ${routeDay}*\n\nالسلام علیکم ${bookerName}!\n\n📍 *علاقے:* ${areas}\n📎 چالان اوپر بھیج دیا ہے۔\n\n✅ اس روٹ میں کوئی تاخیر والا گاہک نہیں۔ ماشاءاللہ!\n\nشکریہ! ${s}`,
  },
};

/**
 * The 3 PM list the day before a route: the most-late customers first, at most 15 of them, the
 * "khaas zor dena" sentence only on those marked `serious` (Warning or Needs a visit).
 */
export function bookerRouteList(
  v: {
    bookerName: string;
    routeDay: string;
    areas: string;
    customers: { name: string; amount: string; daysLate: number; serious: boolean }[];
  },
  voice: Voice,
): string {
  const words = ROUTE[voice.language];
  const signature = `\n${signatureLine(voice, false)}`;
  if (v.customers.length === 0) return tidy(words.nothingLate(v, signature));

  const byLateness = [...v.customers].sort((a, b) => b.daysLate - a.daysLate);
  const lines = byLateness
    .slice(0, MAX_ROUTE_LINES)
    .map((c, i) => words.line(i + 1, c.name, formatAmount(c.amount, voice), c.daysLate, c.serious));
  if (byLateness.length > MAX_ROUTE_LINES) lines.push(words.rest(byLateness.length - MAX_ROUTE_LINES));
  return tidy([words.header(v), ...lines, words.closing(signature)].join('\n\n'));
}

interface AlertCtx {
  booker: string;
  name: string;
  area: string;
  amount: string;
  due: string;
  late: number;
  phone: string;
}

const BOOKER_ALERT: Versions<AlertCtx> = {
  ROMAN_URDU: [
    ({ booker, name, area, amount, due, phone }, s) =>
      `📞 *Collection Alert*\n\nAssalam o Alaikum ${booker}!\n\n*Customer:* ${name}\n*Area:* ${area}\n*Outstanding:* *${amount}*\n*Pending Since:* ${due}\n\nIs area mein jayen to meherbani kar ke payment collect kar lein.\n\n*Phone:* ${phone}\n\nShukriya! ${s}`,
    ({ booker, name, area, amount, late, phone }, s) =>
      `⚠️ *Priority Collection*\n\nAssalam o Alaikum ${booker}!\n\n*Customer:* ${name}\n*Area:* ${area}\n*Outstanding:* *${amount}*\n*Pending:* ${late} din se\n\nMeherbani kar ke is hafte payment collect kar lein.\n\n*Phone:* ${phone}\n\nShukriya! ${s}`,
  ],
  URDU: [
    ({ booker, name, area, amount, due, phone }, s) =>
      `📞 *وصولی کی اطلاع*\n\nالسلام علیکم ${booker}!\n\n*گاہک:* ${name}\n*علاقہ:* ${area}\n*باقی رقم:* *${amount}*\n*باقی ہونے کی تاریخ:* ${due}\n\nاس علاقے میں جائیں تو مہربانی فرما کر ادائیگی وصول کر لیں۔\n\n*فون نمبر:* ${phone}\n\nشکریہ! ${s}`,
    ({ booker, name, area, amount, late, phone }, s) =>
      `⚠️ *اہم وصولی*\n\nالسلام علیکم ${booker}!\n\n*گاہک:* ${name}\n*علاقہ:* ${area}\n*باقی رقم:* *${amount}*\n*باقی مدت:* ${late} دن\n\nمہربانی فرما کر اس ہفتے ادائیگی وصول کر لیں۔\n\n*فون نمبر:* ${phone}\n\nشکریہ! ${s}`,
  ],
};

/** The day-15 collection alert to the order booker. */
export function bookerAlert(
  v: { bookerName: string; name: string; area: string; amount: string; dueDate: string; daysLate: number; phone: string },
  voice: Voice,
  sentBefore: number,
): Rendered {
  const ctx: AlertCtx = {
    booker: v.bookerName,
    name: v.name,
    area: v.area,
    amount: formatAmount(v.amount, voice),
    due: formatDueDate(v.dueDate, voice.language),
    late: v.daysLate,
    phone: v.phone,
  };
  return render('bookerAlert', BOOKER_ALERT, ctx, voice, sentBefore);
}
