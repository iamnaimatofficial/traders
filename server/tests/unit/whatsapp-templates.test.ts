import { describe, expect, it } from 'vitest';
import {
  bookerAlert,
  bookerRouteList,
  formatAmount,
  formatDueDate,
  invoiceMessage,
  reminderMessage,
  signatureLine,
  thankYouMessage,
  variantIndex,
} from '../../src/modules/whatsapp/templates.js';
import type { Voice } from '../../src/modules/whatsapp/templates.js';

// Every whole message in this file is the wording in templates.ts as the shop rewrote it on
// 14 November 2026, with the example values filled in, copied verbatim: emoji, WhatsApp's
// *bold* asterisks and the Urdu punctuation included. Change the wording there, then here. The
// signature token becomes a line break and the signature line.
const ROMAN: Voice = { language: 'ROMAN_URDU', sender: 'Naimat', shop: 'Naimat Traders', currency: 'PKR' };
const URDU: Voice = { ...ROMAN, language: 'URDU' };

const NO_BOOKER = [
  [0, '🔔 *Payment Follow-up*\n\nAssalam o Alaikum!\n\nAap ki *Rs 12,500* ki payment kaafi arsay se baqi hai.\n\nHamara numainda jald aap se raabta karega.\n\nAgar koi masla ya payment ka schedule ho to barah-e-karam humein bata dein taa-ke mil kar hal nikal saken.\n\nShukriya!\n— Naimat', '🔔 *ادائیگی کے بارے میں یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *12,500 روپے* کی ادائیگی کافی عرصے سے باقی ہے۔\n\nہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔\n\nاگر کوئی مسئلہ یا ادائیگی کا شیڈول ہو تو براہِ کرم ہمیں بتا دیں تاکہ مل کر حل نکال سکیں۔\n\nشکریہ!\n— Naimat'],
  [1, '📌 *Pending Payment*\n\nAssalam o Alaikum!\n\nAap ka *Rs 12,500* ka hisaab *8 October* se baqi hai — *15 din* ho gaye hain.\n\nHamara numainda jald aap se raabta karega.\n\nMeherbani kar ke payment jald ada kar dein. Shukriya!\n— Naimat', '📌 *باقی ادائیگی*\n\nالسلام علیکم!\n\nآپ کا *12,500 روپے* کا حساب *8 اکتوبر* سے باقی ہے — *15 دن* ہو گئے ہیں۔\n\nہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔\n\nبراہِ کرم جلد ادائیگی کر دیں۔ شکریہ!\n— Naimat'],
] as const;

const INVOICE_NOTHING_PAID = ['🧾 *New Invoice — Bill #INV-0042*\n\nAssalam o Alaikum!\n\nAaj ki khareedari ka shukriya. Aap ka bill saath attach hai.\n\n*Bill Amount:* *Rs 18,000*\n*Total Outstanding Balance:* *Rs 18,000*\n*Payment Due Date:* *15 October*\n\nMeherbani kar ke due date tak payment ada kar dein. Shukriya!\n— Naimat, Naimat Traders', '🧾 *نیا بل — نمبر INV-0042*\n\nالسلام علیکم!\n\nآج کی خریداری کا شکریہ۔ آپ کا بل ساتھ منسلک ہے۔\n\n*بل کی رقم:* *18,000 روپے*\n*کل باقی رقم:* *18,000 روپے*\n*ادائیگی کی آخری تاریخ:* *15 اکتوبر*\n\nبراہِ کرم آخری تاریخ تک ادائیگی کر دیں۔ شکریہ!\n— Naimat, Naimat Traders'] as const;

const ROUTE_LIST = [
  '📋 *Collection Route — Tuesday*\n\nAssalam o Alaikum Bilal!\n\n📍 *Areas:* Saddar, Garden\n📎 Challan upar bhej diya hai.\n\n⚠️ *Priority Collections:*\n\n🔴 *1. Haji Rafiq* — *Rs 12,500* — 25 din se baqi. Is customer se khaas taur par wasooli karni hai.\n\n🟠 *2. Asif Store* — Rs 4,200.50 — 12 din se baqi\n\nShukriya!\n— Naimat',
  '📋 *وصولی کا روٹ — Tuesday*\n\nالسلام علیکم Bilal!\n\n📍 *علاقے:* Saddar, Garden\n📎 چالان اوپر بھیج دیا ہے۔\n\n⚠️ *اہم وصولیاں:*\n\n🔴 *1. Haji Rafiq* — *12,500 روپے* — 25 دن سے باقی۔ اس گاہک سے خاص طور پر وصولی کرنی ہے۔\n\n🟠 *2. Asif Store* — 4,200.50 روپے — 12 دن سے باقی\n\nشکریہ!\n— Naimat',
] as const;

const TAIL_3 = ['📄 Baqi *3* customers challan mein dekh lein.', '📄 باقی *3* گاہک چالان میں دیکھ لیں۔'] as const;

const NO_LATE = ['📋 *Collection Route — Tuesday*\n\nAssalam o Alaikum Bilal!\n\n📍 *Areas:* Saddar, Garden\n📎 Challan upar bhej diya hai.\n\n✅ Is round mein koi late customer nahi. Mashallah!\n\nShukriya!\n— Naimat', '📋 *وصولی کا روٹ — Tuesday*\n\nالسلام علیکم Bilal!\n\n📍 *علاقے:* Saddar, Garden\n📎 چالان اوپر بھیج دیا ہے۔\n\n✅ اس روٹ میں کوئی تاخیر والا گاہک نہیں۔ ماشاءاللہ!\n\nشکریہ!\n— Naimat'] as const;

describe('reminder 1', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', '👋 *Payment Reminder*\n\nAssalam o Alaikum!\n\nAap ki *Rs 12,500* ki payment *8 October* se baqi hai. Jab sahulat ho, meherbani kar ke ada kar dein.\n\nAgar payment pehle hi bhej chuke hain to is message ko ignore kar dein ya humein bata dein taa-ke hum record check kar lein.\n\nBohat shukriya!\n— Naimat, Naimat Traders', '👋 *ادائیگی کی یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *12,500 روپے* کی ادائیگی *8 اکتوبر* سے باقی ہے۔ جب سہولت ہو، مہربانی فرما کر ادا کر دیجیے۔\n\nاگر آپ پہلے ہی ادائیگی کر چکے ہیں تو اس پیغام کو نظر انداز کر دیں یا ہمیں بتا دیں تاکہ ہم ریکارڈ چیک کر لیں۔\n\nبہت شکریہ!\n— Naimat, Naimat Traders'],
    [1, 'b', '🔔 *Payment Due*\n\nAssalam o Alaikum!\n\nAap ka *Rs 12,500* ka hisaab *8 October* se baqi hai. Barah-e-karam apni sahulat ke mutabiq jald payment kar dein.\n\nAgar payment ho chuki hai to humein inform kar dein. Shukriya!\n— Naimat, Naimat Traders', '🔔 *ادائیگی واجب ہے*\n\nالسلام علیکم!\n\nآپ کا *12,500 روپے* کا حساب *8 اکتوبر* سے باقی ہے۔ براہِ کرم اپنی سہولت کے مطابق جلد ادائیگی کر دیں۔\n\nاگر ادائیگی ہو چکی ہے تو ہمیں اطلاع دے دیں۔ شکریہ!\n— Naimat, Naimat Traders'],
    [2, 'c', '📌 *Friendly Reminder*\n\nAssalam o Alaikum!\n\nYaad dehani ke liye message kar rahe hain: *Rs 12,500* ki payment *8 October* se pending hai. Mumkin ho to is hafte ada kar dein.\n\nAap ke ta\'awun ka shukriya!\n— Naimat, Naimat Traders', '📌 *یاد دہانی*\n\nالسلام علیکم!\n\nیاد دہانی کے لیے پیغام کر رہے ہیں کہ *12,500 روپے* کی ادائیگی *8 اکتوبر* سے باقی ہے۔ ممکن ہو تو اس ہفتے ادا کر دیں۔\n\nآپ کے تعاون کا شکریہ!\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(1, input, ROMAN, sentBefore)).toEqual({ group: 'reminder1', text: roman });
    expect(reminderMessage(1, input, URDU, sentBefore)).toEqual({ group: 'reminder1', text: urdu });
  });
});

describe('reminder 2', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', '🔔 *Payment Follow-up*\n\nAssalam o Alaikum!\n\nAap ki *Rs 12,500* ki payment kaafi arsay se baqi hai.\n\nHamare numainde Bilal is hafte aap ke paas aayenge. Meherbani kar ke payment tayyar rakhiye ga.\n\nAgar koi masla ya payment ka schedule ho to barah-e-karam humein bata dein taa-ke mil kar hal nikal saken.\n\nShukriya!\n— Naimat', '🔔 *ادائیگی کے بارے میں یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *12,500 روپے* کی ادائیگی کافی عرصے سے باقی ہے۔\n\nہمارے نمائندے Bilal اس ہفتے آپ کے پاس آئیں گے۔ مہربانی فرما کر ادائیگی تیار رکھیے گا۔\n\nاگر کوئی مسئلہ یا ادائیگی کا شیڈول ہو تو براہِ کرم ہمیں بتا دیں تاکہ مل کر حل نکال سکیں۔\n\nشکریہ!\n— Naimat'],
    [1, 'b', '📌 *Pending Payment*\n\nAssalam o Alaikum!\n\nAap ka *Rs 12,500* ka hisaab *8 October* se baqi hai — *15 din* ho gaye hain.\n\nBilal jald aap se milenge. Meherbani kar ke payment unhein de dijiye ga.\n\nMeherbani kar ke payment jald ada kar dein. Shukriya!\n— Naimat', '📌 *باقی ادائیگی*\n\nالسلام علیکم!\n\nآپ کا *12,500 روپے* کا حساب *8 اکتوبر* سے باقی ہے — *15 دن* ہو گئے ہیں۔\n\nBilal جلد آپ سے ملیں گے۔ مہربانی فرما کر ادائیگی انہیں دے دیجیے گا۔\n\nبراہِ کرم جلد ادائیگی کر دیں۔ شکریہ!\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(2, input, ROMAN, sentBefore)).toEqual({ group: 'reminder2', text: roman });
    expect(reminderMessage(2, input, URDU, sentBefore)).toEqual({ group: 'reminder2', text: urdu });
  });
});

describe('short reminders (step 3)', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', '🔔 *Payment Reminder*\n\nAssalam o Alaikum!\n\nAap ki *Rs 12,500* ki payment abhi baqi hai. Meherbani kar ke jald ada kar dein.\n\nBohat shukriya!\n— Naimat', '🔔 *ادائیگی کی یاد دہانی*\n\nالسلام علیکم!\n\nآپ کی *12,500 روپے* کی ادائیگی ابھی باقی ہے۔ مہربانی فرما کر جلد ادا کر دیں۔\n\nبہت شکریہ!\n— Naimat'],
    [1, 'b', '💬 *Payment Update*\n\nAssalam o Alaikum!\n\n*Rs 12,500* ki payment ka intezar hai. Jitni jaldi mumkin ho, payment bhej dein.\n\nAgar payment kar di hai to humein bata dein. Shukriya!\n— Naimat', '💬 *ادائیگی کی معلومات*\n\nالسلام علیکم!\n\n*12,500 روپے* کی ادائیگی کا انتظار ہے۔ براہِ کرم جتنی جلد ممکن ہو ادائیگی بھیج دیں۔\n\nاگر ادائیگی کر دی ہے تو ہمیں بتا دیں۔ شکریہ!\n— Naimat'],
    [2, 'c', '📌 *Pending Balance*\n\nAssalam o Alaikum!\n\nAap ki *Rs 12,500* ki payment *15 din* se baqi hai. Agar koi masla hai to humein zaroor bata dein; warna meherbani kar ke jald ada kar dein.\n\nShukriya!\n— Naimat', '📌 *باقی رقم*\n\nالسلام علیکم!\n\nآپ کی *12,500 روپے* کی ادائیگی *15 دن* سے باقی ہے۔ اگر کوئی مسئلہ ہے تو ہمیں ضرور بتائیں، ورنہ مہربانی فرما کر جلد ادا کر دیں۔\n\nشکریہ!\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(3, input, ROMAN, sentBefore)).toEqual({ group: 'reminderShort', text: roman });
    expect(reminderMessage(3, input, URDU, sentBefore)).toEqual({ group: 'reminderShort', text: urdu });
  });
});

describe('thank-you', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '5000.00', balance: '7500.50' };

  it.each([
    [0, 'a', '✅ *Payment Received — Thank You*\n\nAap ki *Rs 5,000* ki payment humein mil gayi hai. Bohat shukriya!\n\n*Remaining Balance:* *Rs 7,500.50*\n\nAap ke ta\'awun ka shukriya.\n— Naimat', '✅ *ادائیگی موصول ہو گئی — شکریہ*\n\nآپ کی *5,000 روپے* کی ادائیگی ہمیں موصول ہو گئی ہے۔ بہت شکریہ!\n\n*باقی رقم:* *7,500.50 روپے*\n\nآپ کے تعاون کا شکریہ۔\n— Naimat'],
    [1, 'b', '💚 *Thank You for Your Payment*\n\n*Rs 5,000* ki payment receive ho gayi hai.\n\n*Ab Baqi Hisaab:* *Rs 7,500.50*\n\nBharosa karne aur saath dene ka bohat shukriya!\n— Naimat', '💚 *ادائیگی کرنے کا شکریہ*\n\n*5,000 روپے* کی ادائیگی موصول ہو گئی ہے۔\n\n*اب باقی حساب:* *7,500.50 روپے*\n\nآپ کے اعتماد اور ساتھ دینے کا بہت شکریہ!\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(thankYouMessage(input, ROMAN, sentBefore)).toEqual({ group: 'thanks', text: roman });
    expect(thankYouMessage(input, URDU, sentBefore)).toEqual({ group: 'thanks', text: urdu });
  });
});

describe('thank-you, account clear', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '5000.00', balance: '0.00' };

  it.each([
    [0, 'a', '✅ *Payment Received — Account Clear*\n\nAap ki *Rs 5,000* ki payment receive ho gayi hai aur aap ka poora hisaab clear hai.\n\nHamesha bharosa karne ka shukriya. Allah aap ke karobar mein barkat de! 🤲\n— Naimat', '✅ *ادائیگی موصول — حساب صاف*\n\nآپ کی *5,000 روپے* کی ادائیگی موصول ہو گئی ہے اور آپ کا پورا حساب صاف ہے۔\n\nہم پر اعتماد کرنے کا شکریہ۔ اللہ آپ کے کاروبار میں برکت دے! 🤲\n— Naimat'],
    [1, 'b', '🎉 *Thank You! No Outstanding Balance*\n\n*Rs 5,000* receive ho gaye hain. Aap ka account bilkul clear hai — ab koi payment baqi nahi.\n\nAllah aap ke karobar mein barkat de. Bohat shukriya! 🤲\n— Naimat', '🎉 *شکریہ! کوئی رقم باقی نہیں*\n\n*5,000 روپے* موصول ہو گئے ہیں۔ آپ کا اکاؤنٹ بالکل صاف ہے — اب کوئی ادائیگی باقی نہیں۔\n\nاللہ آپ کے کاروبار میں برکت دے۔ بہت شکریہ! 🤲\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(thankYouMessage(input, ROMAN, sentBefore)).toEqual({ group: 'thanksClear', text: roman });
    expect(thankYouMessage(input, URDU, sentBefore)).toEqual({ group: 'thanksClear', text: urdu });
  });
});

describe('new invoice', () => {
  const input = { addressAs: 'Ahmed bhai', invoiceNumber: 'INV-0042', total: '18000.00', paid: '5000.00', balance: '13000.00', dueDate: '2026-10-15' };

  it.each([
    [0, 'a', '🧾 *New Invoice — Bill #INV-0042*\n\nAssalam o Alaikum!\n\nAaj ki khareedari ka shukriya. Aap ka bill saath attach hai.\n\n*Bill Amount:* *Rs 18,000*\n*Paid Today:* *Rs 5,000*\n*Total Outstanding Balance:* *Rs 13,000*\n*Payment Due Date:* *15 October*\n\nMeherbani kar ke due date tak payment ada kar dein. Shukriya!\n— Naimat, Naimat Traders', '🧾 *نیا بل — نمبر INV-0042*\n\nالسلام علیکم!\n\nآج کی خریداری کا شکریہ۔ آپ کا بل ساتھ منسلک ہے۔\n\n*بل کی رقم:* *18,000 روپے*\n*آج ادا کی گئی رقم:* *5,000 روپے*\n*کل باقی رقم:* *13,000 روپے*\n*ادائیگی کی آخری تاریخ:* *15 اکتوبر*\n\nبراہِ کرم آخری تاریخ تک ادائیگی کر دیں۔ شکریہ!\n— Naimat, Naimat Traders'],
    [1, 'b', '🧾 *Your Invoice — #INV-0042*\n\nAssalam o Alaikum!\n\nAap ka bill saath bhej rahe hain.\n\n*Bill Amount:* *Rs 18,000*\n*Total Outstanding Balance:* *Rs 13,000*\n*Due Date:* *15 October*\n\nBarah-e-karam due date tak adaigi kar dein. Bohat shukriya!\n— Naimat, Naimat Traders', '🧾 *آپ کا بل — نمبر INV-0042*\n\nالسلام علیکم!\n\nآپ کا بل ساتھ بھیج رہے ہیں۔\n\n*بل کی رقم:* *18,000 روپے*\n*کل باقی رقم:* *13,000 روپے*\n*ادائیگی کی آخری تاریخ:* *15 اکتوبر*\n\nبراہِ کرم آخری تاریخ تک ادائیگی کر دیں۔ بہت شکریہ!\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(invoiceMessage(input, ROMAN, sentBefore)).toEqual({ group: 'invoice', text: roman });
    expect(invoiceMessage(input, URDU, sentBefore)).toEqual({ group: 'invoice', text: urdu });
  });
});

describe('new invoice, paid in full', () => {
  const input = { addressAs: 'Ahmed bhai', invoiceNumber: 'INV-0042', total: '18000.00', paid: '18000.00', balance: '0.00', dueDate: '2026-10-15' };

  it.each([
    [0, 'a', '✅ *Invoice Paid in Full*\n\nAaj ki khareedari ka shukriya. *Rs 18,000* ka bill poori tarah ada ho chuka hai. Bill saath attach hai.\n\nDobara khidmat ka mauqa dene ka shukriya!\n— Naimat, Naimat Traders', '✅ *بل مکمل ادا ہو گیا*\n\nآج کی خریداری کا شکریہ۔ *18,000 روپے* کا بل مکمل طور پر ادا ہو چکا ہے۔ بل ساتھ منسلک ہے۔\n\nدوبارہ خدمت کا موقع دینے کا شکریہ!\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(invoiceMessage(input, ROMAN, sentBefore)).toEqual({ group: 'invoicePaid', text: roman });
    expect(invoiceMessage(input, URDU, sentBefore)).toEqual({ group: 'invoicePaid', text: urdu });
  });
});

describe('booker alert', () => {
  const input = { bookerName: 'Bilal', name: 'Haji Rafiq', area: 'Saddar', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, phone: '0300-1234567' };

  it.each([
    [0, 'a', '📞 *Collection Alert*\n\nAssalam o Alaikum Bilal!\n\n*Customer:* Haji Rafiq\n*Area:* Saddar\n*Outstanding:* *Rs 12,500*\n*Pending Since:* 8 October\n\nIs area mein jayen to meherbani kar ke payment collect kar lein.\n\n*Phone:* 0300-1234567\n\nShukriya!\n— Naimat', '📞 *وصولی کی اطلاع*\n\nالسلام علیکم Bilal!\n\n*گاہک:* Haji Rafiq\n*علاقہ:* Saddar\n*باقی رقم:* *12,500 روپے*\n*باقی ہونے کی تاریخ:* 8 اکتوبر\n\nاس علاقے میں جائیں تو مہربانی فرما کر ادائیگی وصول کر لیں۔\n\n*فون نمبر:* 0300-1234567\n\nشکریہ!\n— Naimat'],
    [1, 'b', '⚠️ *Priority Collection*\n\nAssalam o Alaikum Bilal!\n\n*Customer:* Haji Rafiq\n*Area:* Saddar\n*Outstanding:* *Rs 12,500*\n*Pending:* 15 din se\n\nMeherbani kar ke is hafte payment collect kar lein.\n\n*Phone:* 0300-1234567\n\nShukriya!\n— Naimat', '⚠️ *اہم وصولی*\n\nالسلام علیکم Bilal!\n\n*گاہک:* Haji Rafiq\n*علاقہ:* Saddar\n*باقی رقم:* *12,500 روپے*\n*باقی مدت:* 15 دن\n\nمہربانی فرما کر اس ہفتے ادائیگی وصول کر لیں۔\n\n*فون نمبر:* 0300-1234567\n\nشکریہ!\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(bookerAlert(input, ROMAN, sentBefore)).toEqual({ group: 'bookerAlert', text: roman });
    expect(bookerAlert(input, URDU, sentBefore)).toEqual({ group: 'bookerAlert', text: urdu });
  });
});

// The cases below are about the rules around the wording, not the wording itself.

const REMINDER = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };
const THANKS = { addressAs: 'Ahmed bhai', amount: '5000.00', balance: '7500.50' };
const INVOICE = {
  addressAs: 'Ahmed bhai',
  invoiceNumber: 'INV-0042',
  total: '18000.00',
  paid: '5000.00',
  balance: '13000.00',
  dueDate: '2026-10-15',
};
const ALERT = {
  bookerName: 'Bilal',
  name: 'Haji Rafiq',
  area: 'Saddar',
  amount: '12500.00',
  dueDate: '2026-10-08',
  daysLate: 15,
  phone: '0300-1234567',
};
const ROUTE = { bookerName: 'Bilal', routeDay: 'Tuesday', areas: 'Saddar, Garden' };
const LATE_CUSTOMER = { name: 'Haji Rafiq', amount: '12500.00', daysLate: 25, serious: true };

function everyMessage(voice: Voice): Record<string, string> {
  return {
    reminder1: reminderMessage(1, REMINDER, voice, 0).text,
    reminder2: reminderMessage(2, REMINDER, voice, 0).text,
    reminderShort: reminderMessage(3, REMINDER, voice, 0).text,
    thanks: thankYouMessage(THANKS, voice, 0).text,
    thanksClear: thankYouMessage({ ...THANKS, balance: '0.00' }, voice, 0).text,
    invoice: invoiceMessage(INVOICE, voice, 0).text,
    invoicePaid: invoiceMessage({ ...INVOICE, paid: '18000.00', balance: '0.00' }, voice, 0).text,
    bookerAlert: bookerAlert(ALERT, voice, 0).text,
    routeList: bookerRouteList({ ...ROUTE, customers: [LATE_CUSTOMER] }, voice),
    routeListNoLate: bookerRouteList({ ...ROUTE, customers: [] }, voice),
  };
}

function lastLines(messages: Record<string, string>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(messages).map(([group, text]) => [group, text.split('\n').pop()]));
}

describe('signatures', () => {
  it('signs reminder 1 and the invoice with sender and shop, others with sender only, and falls back to the shop', () => {
    const expected = {
      reminder1: '— Naimat, Naimat Traders',
      reminder2: '— Naimat',
      reminderShort: '— Naimat',
      thanks: '— Naimat',
      thanksClear: '— Naimat',
      invoice: '— Naimat, Naimat Traders',
      invoicePaid: '— Naimat, Naimat Traders',
      bookerAlert: '— Naimat',
      routeList: '— Naimat',
      routeListNoLate: '— Naimat',
    };
    expect(lastLines(everyMessage(ROMAN))).toEqual(expected);
    expect(lastLines(everyMessage(URDU))).toEqual(expected);

    const shopOnly = Object.fromEntries(Object.keys(expected).map((group) => [group, '— Naimat Traders']));
    for (const sender of [null, '', '   ']) {
      expect(lastLines(everyMessage({ ...ROMAN, sender }))).toEqual(shopOnly);
      expect(lastLines(everyMessage({ ...URDU, sender }))).toEqual(shopOnly);
    }
  });

  it('puts the signature on its own line, with no space left before the line break', () => {
    for (const voice of [ROMAN, URDU]) {
      for (const text of Object.values(everyMessage(voice))) {
        expect(text).not.toMatch(/[ \t]\n/);
        expect(text).toMatch(/\n— [^\n]+$/);
      }
    }
  });

  it('builds the three signature lines', () => {
    expect(signatureLine(ROMAN, true)).toBe('— Naimat, Naimat Traders');
    expect(signatureLine(ROMAN, false)).toBe('— Naimat');
    expect(signatureLine({ ...ROMAN, sender: null }, true)).toBe('— Naimat Traders');
    expect(signatureLine({ ...ROMAN, sender: null }, false)).toBe('— Naimat Traders');
  });
});

describe('the customer’s name', () => {
  // The shop chose on 14 November 2026 to greet every customer with a plain "Assalam o
  // Alaikum": whatever "address as" says, it is not written into a message.
  it('is never written into a message', () => {
    for (const voice of [ROMAN, URDU]) {
      for (const text of Object.values(everyMessage(voice))) expect(text).not.toContain('Ahmed bhai');
    }
  });
});

describe('reminder 2 without a booker', () => {
  it('replaces the booker sentence and keeps the rest of the version', () => {
    for (const [sentBefore, roman, urdu] of NO_BOOKER) {
      expect(reminderMessage(2, { ...REMINDER, booker: null }, ROMAN, sentBefore)).toEqual({ group: 'reminder2', text: roman });
      expect(reminderMessage(2, { ...REMINDER, booker: null }, URDU, sentBefore)).toEqual({ group: 'reminder2', text: urdu });
    }
  });

  it('treats a blank booker like no booker', () => {
    expect(reminderMessage(2, { ...REMINDER, booker: '  ' }, ROMAN, 0).text).toBe(NO_BOOKER[0][1]);
  });
});

describe('new invoice, nothing paid', () => {
  it.each(['0', '0.0', '0.00'])('leaves the "Paid Today" line out of version a when paid is %s', (paid) => {
    const input = { ...INVOICE, paid, balance: '18000.00' };
    expect(invoiceMessage(input, ROMAN, 0).text).toBe(INVOICE_NOTHING_PAID[0]);
    expect(invoiceMessage(input, URDU, 0).text).toBe(INVOICE_NOTHING_PAID[1]);
  });

  it('goes straight from the bill amount to the balance, with no empty line between them', () => {
    expect(INVOICE_NOTHING_PAID[0]).toContain('*Bill Amount:* *Rs 18,000*\n*Total Outstanding Balance:* *Rs 18,000*');
    expect(INVOICE_NOTHING_PAID[1]).toContain('*بل کی رقم:* *18,000 روپے*\n*کل باقی رقم:* *18,000 روپے*');
  });

  it('does not change version b, which never mentions what was paid', () => {
    const nothingPaid = invoiceMessage({ ...INVOICE, paid: '0.00' }, ROMAN, 1);
    expect(nothingPaid).toEqual(invoiceMessage(INVOICE, ROMAN, 1));
  });
});

describe('formatting', () => {
  it.each([
    ['12500.00', 'Rs 12,500', '12,500 روپے'],
    ['12500.50', 'Rs 12,500.50', '12,500.50 روپے'],
    ['12500.5', 'Rs 12,500.50', '12,500.50 روپے'],
    ['12500', 'Rs 12,500', '12,500 روپے'],
    ['1234567.00', 'Rs 1,234,567', '1,234,567 روپے'],
    ['999.99', 'Rs 999.99', '999.99 روپے'],
    ['0.05', 'Rs 0.05', '0.05 روپے'],
    ['0.00', 'Rs 0', '0 روپے'],
  ])('formats the amount %s', (value, roman, urdu) => {
    expect(formatAmount(value, ROMAN)).toBe(roman);
    expect(formatAmount(value, URDU)).toBe(urdu);
  });

  it('uses the currency code when it is not PKR', () => {
    expect(formatAmount('12500.00', { ...ROMAN, currency: 'USD' })).toBe('USD 12,500');
    expect(formatAmount('12500.00', { ...URDU, currency: 'USD' })).toBe('12,500 USD');
    expect(formatAmount('12500.50', { ...ROMAN, currency: 'USD' })).toBe('USD 12,500.50');
  });

  it('refuses a value that is not a decimal amount rather than printing nonsense', () => {
    expect(() => formatAmount('twelve', ROMAN)).toThrow();
    expect(() => formatAmount('', ROMAN)).toThrow();
    expect(() => formatAmount('12,500', ROMAN)).toThrow();
  });

  it('writes the due date as day and month, in both languages', () => {
    expect(formatDueDate('2026-10-08', 'ROMAN_URDU')).toBe('8 October');
    expect(formatDueDate('2026-10-08', 'URDU')).toBe('8 اکتوبر');
    expect(formatDueDate('2026-12-31', 'ROMAN_URDU')).toBe('31 December');
  });

  it('knows all twelve months in both languages', () => {
    const roman = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const urdu = ['جنوری', 'فروری', 'مارچ', 'اپریل', 'مئی', 'جون', 'جولائی', 'اگست', 'ستمبر', 'اکتوبر', 'نومبر', 'دسمبر'];
    roman.forEach((month, index) => {
      const key = `2026-${String(index + 1).padStart(2, '0')}-15`;
      expect(formatDueDate(key, 'ROMAN_URDU')).toBe(`15 ${month}`);
      expect(formatDueDate(key, 'URDU')).toBe(`15 ${urdu[index]}`);
    });
  });

  it('refuses a date key that is not a date', () => {
    expect(() => formatDueDate('08/10/2026', 'ROMAN_URDU')).toThrow();
    expect(() => formatDueDate('2026-13-01', 'URDU')).toThrow();
  });
});

describe('rotation', () => {
  it('rotates versions by the number sent before', () => {
    const texts = [0, 1, 2, 3, 4, 5].map((sentBefore) => reminderMessage(1, REMINDER, ROMAN, sentBefore).text);
    expect(texts[0]).toContain('👋 *Payment Reminder*');
    expect(texts[1]).toContain('🔔 *Payment Due*');
    expect(texts[2]).toContain('📌 *Friendly Reminder*');
    expect(texts[3]).toBe(texts[0]);
    expect(texts[4]).toBe(texts[1]);
    expect(texts[5]).toBe(texts[2]);
  });

  it('computes the index as sentBefore modulo the number of versions', () => {
    expect(variantIndex(0, 3)).toBe(0);
    expect(variantIndex(2, 3)).toBe(2);
    expect(variantIndex(3, 3)).toBe(0);
    expect(variantIndex(7, 2)).toBe(1);
    expect(variantIndex(5, 1)).toBe(0);
  });

  it.each([
    ['reminder 1', 3, (n: number) => reminderMessage(1, REMINDER, ROMAN, n).text],
    ['reminder 2', 2, (n: number) => reminderMessage(2, REMINDER, ROMAN, n).text],
    ['short reminders', 3, (n: number) => reminderMessage(3, REMINDER, ROMAN, n).text],
    ['thank-you', 2, (n: number) => thankYouMessage(THANKS, ROMAN, n).text],
    ['thank-you, account clear', 2, (n: number) => thankYouMessage({ ...THANKS, balance: '0.00' }, ROMAN, n).text],
    ['new invoice', 2, (n: number) => invoiceMessage(INVOICE, ROMAN, n).text],
    ['new invoice, paid in full', 1, (n: number) => invoiceMessage({ ...INVOICE, balance: '0.00' }, ROMAN, n).text],
    ['booker alert', 2, (n: number) => bookerAlert(ALERT, ROMAN, n).text],
  ])('%s has %i versions and never repeats back to back', (_group, versions, render) => {
    for (let n = 0; n < versions * 2 + 1; n++) {
      expect(render(n)).toBe(render(n % versions));
      if (versions > 1) expect(render(n + 1)).not.toBe(render(n));
    }
  });
});

describe('which group a reminder belongs to', () => {
  it.each([
    [1, 'reminder1'],
    [2, 'reminder2'],
    [3, 'reminderShort'],
    [6, 'reminderShort'],
    [null, 'reminderShort'],
  ] as const)('step %s is %s', (step, group) => {
    expect(reminderMessage(step, REMINDER, ROMAN, 0).group).toBe(group);
    expect(reminderMessage(step, REMINDER, URDU, 0).group).toBe(group);
  });

  it('uses the short reminder when step 1 or 2 has no due date to name', () => {
    const noDate = { ...REMINDER, dueDate: null };
    const short = reminderMessage(3, REMINDER, ROMAN, 0);
    expect(reminderMessage(1, noDate, ROMAN, 0)).toEqual(short);
    expect(reminderMessage(2, noDate, ROMAN, 0)).toEqual(short);
  });

  it('names no due date in a manual or bulk reminder', () => {
    expect(reminderMessage(null, { ...REMINDER, dueDate: null, booker: null }, ROMAN, 0).text).toBe(
      reminderMessage(3, REMINDER, ROMAN, 0).text,
    );
  });
});

describe('the thank-you and invoice choices', () => {
  it.each([
    ['7500.50', 'thanks'],
    ['0.01', 'thanks'],
    ['0.00', 'thanksClear'],
    ['-200.00', 'thanksClear'],
  ])('thank-you with a balance of %s is %s', (balance, group) => {
    expect(thankYouMessage({ ...THANKS, balance }, ROMAN, 0).group).toBe(group);
  });

  it.each([
    ['13000.00', 'invoice'],
    ['0.01', 'invoice'],
    ['0.00', 'invoicePaid'],
    ['-5.00', 'invoicePaid'],
  ])('an invoice with a balance of %s is %s', (balance, group) => {
    expect(invoiceMessage({ ...INVOICE, balance }, ROMAN, 0).group).toBe(group);
  });
});

describe('booker route list', () => {
  /** The numbered customer lines, each starting with its marker: red for the serious ones. */
  const customerLines = (text: string) => text.split('\n').filter((line) => /^(🔴|🟠) /u.test(line));

  it('lists customers most days late first, and adds the stress sentence only for serious ones', () => {
    const asif = { name: 'Asif Store', amount: '4200.50', daysLate: 12, serious: false };
    // Given in the wrong order on purpose: the list sorts them itself.
    const customers = [asif, LATE_CUSTOMER];
    expect(bookerRouteList({ ...ROUTE, customers }, ROMAN)).toBe(ROUTE_LIST[0]);
    expect(bookerRouteList({ ...ROUTE, customers }, URDU)).toBe(ROUTE_LIST[1]);
  });

  it('keeps the given order between customers who are equally late', () => {
    const first = { name: 'First', amount: '100.00', daysLate: 9, serious: false };
    const second = { name: 'Second', amount: '100.00', daysLate: 9, serious: false };
    expect(customerLines(bookerRouteList({ ...ROUTE, customers: [first, second] }, ROMAN))).toEqual([
      '🟠 *1. First* — Rs 100 — 9 din se baqi',
      '🟠 *2. Second* — Rs 100 — 9 din se baqi',
    ]);
  });

  const many = Array.from({ length: 18 }, (_, i) => ({
    name: `Customer ${i + 1}`,
    amount: '1000.00',
    daysLate: 100 - i,
    serious: false,
  }));

  it('lists at most 15 customers, then a line for the rest', () => {
    const roman = bookerRouteList({ ...ROUTE, customers: many }, ROMAN);
    expect(customerLines(roman)).toEqual(
      Array.from({ length: 15 }, (_, i) => `🟠 *${i + 1}. Customer ${i + 1}* — Rs 1,000 — ${100 - i} din se baqi`),
    );
    expect(roman.split('\n').slice(-4)).toEqual([TAIL_3[0], '', 'Shukriya!', '— Naimat']);

    const urdu = bookerRouteList({ ...ROUTE, customers: many }, URDU);
    expect(customerLines(urdu)).toEqual(
      Array.from({ length: 15 }, (_, i) => `🟠 *${i + 1}. Customer ${i + 1}* — 1,000 روپے — ${100 - i} دن سے باقی`),
    );
    expect(urdu.split('\n').slice(-4)).toEqual([TAIL_3[1], '', 'شکریہ!', '— Naimat']);
  });

  it('adds no tail line when there are exactly 15', () => {
    const lines = bookerRouteList({ ...ROUTE, customers: many.slice(0, 15) }, ROMAN).split('\n');
    expect(lines.slice(-4)).toEqual(['🟠 *15. Customer 15* — Rs 1,000 — 86 din se baqi', '', 'Shukriya!', '— Naimat']);
  });

  it('has a no-late version when the list is empty', () => {
    expect(bookerRouteList({ ...ROUTE, customers: [] }, ROMAN)).toBe(NO_LATE[0]);
    expect(bookerRouteList({ ...ROUTE, customers: [] }, URDU)).toBe(NO_LATE[1]);
  });
});
