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

// Every whole string in this file marked as "from the spec" is the spec's table text with the
// example values filled in, copied verbatim, including the Urdu punctuation. The signature token
// becomes a line break and the signature line.
const ROMAN: Voice = { language: 'ROMAN_URDU', sender: 'Naimat', shop: 'Naimat Traders', currency: 'PKR' };
const URDU: Voice = { ...ROMAN, language: 'URDU' };

const NO_BOOKER = [
  [0, 'Assalam o Alaikum Ahmed bhai, aap ka Rs 12,500 ka payment kaafi din se ruka hua hai. Hamara numainda jald aap se raabta karega. Koi masla ho to mujhe bata dein, mil kar hal nikal lete hain.\n— Naimat', 'السلام علیکم Ahmed bhai، آپ کی 12,500 روپے کی ادائیگی کافی دن سے رکی ہوئی ہے۔ ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔ کوئی مسئلہ ہو تو مجھے بتا دیں، مل کر حل نکال لیتے ہیں۔\n— Naimat'],
  [1, 'Ahmed bhai, Assalam o Alaikum. Aap ka Rs 12,500 ka hisaab 8 October se baqi hai, ab 15 din ho gaye hain. Hamara numainda jald aap se raabta karega. Shukriya\n— Naimat', 'Ahmed bhai، السلام علیکم۔ آپ کا 12,500 روپے کا حساب 8 اکتوبر سے باقی ہے، اب 15 دن ہو گئے ہیں۔ ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔ شکریہ\n— Naimat'],
] as const;

const INVOICE_NOTHING_PAID = ['Assalam o Alaikum Ahmed bhai, aaj ki khareedari ka shukriya. Bill saath hai: Rs 18,000 ka. Ab kul hisaab Rs 18,000 hai, 15 October tak clear kar dijiye ga.\n— Naimat, Naimat Traders', 'السلام علیکم Ahmed bhai، آج کی خریداری کا شکریہ۔ بل ساتھ ہے: 18,000 روپے کا۔ اب کل حساب 18,000 روپے ہے، 15 اکتوبر تک صاف کر دیجیے گا۔\n— Naimat, Naimat Traders'] as const;

const ROUTE_LIST = [
  'Bilal, kal Tuesday ko Saddar, Garden ka round hai. Challan upar bhej diya hai. In customers se khaas taur par wasooli karni hai:\n1. Haji Rafiq, Rs 12,500, 25 din se baqi. Is pe khaas zor dena, kaafi der ho gayi hai.\n2. Asif Store, Rs 4,200.50, 12 din\nShukriya\n— Naimat',
  'Bilal، کل Tuesday کو Saddar, Garden کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ان گاہکوں سے خاص طور پر وصولی کرنی ہے:\n1. Haji Rafiq، 12,500 روپے، 25 دن سے باقی۔ اس پر خاص زور دینا، کافی دیر ہو گئی ہے۔\n2. Asif Store، 4,200.50 روپے، 12 دن\nشکریہ\n— Naimat',
] as const;

const TAIL_3 = ['Baqi 3 customers challan mein dekh lein.', 'باقی 3 گاہک چالان میں دیکھ لیں۔'] as const;

const NO_LATE = ['Bilal, kal Tuesday ko Saddar, Garden ka round hai. Challan upar bhej diya hai. Mashallah is round mein koi late customer nahi. Shukriya\n— Naimat', 'Bilal، کل Tuesday کو Saddar, Garden کا راؤنڈ ہے۔ چالان اوپر بھیج دیا ہے۔ ماشاءاللہ اس راؤنڈ میں کوئی تاخیر والا گاہک نہیں۔ شکریہ\n— Naimat'] as const;

describe('reminder 1', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', 'Assalam o Alaikum Ahmed bhai, kaise hain aap? Bas yaad dilana tha ke aap ka Rs 12,500 ka hisaab 8 October se baqi hai. Jab sahulat ho, ada kar dijiye ga. Agar bhej chuke hain to bata dijiye, hum check kar lete hain. Shukriya\n— Naimat, Naimat Traders', 'السلام علیکم Ahmed bhai، کیسے ہیں آپ؟ بس یاد دلانا تھا کہ آپ کا 12,500 روپے کا حساب 8 اکتوبر سے باقی ہے۔ جب سہولت ہو، ادا کر دیجیے گا۔ اگر بھیج چکے ہیں تو بتا دیجیے، ہم چیک کر لیتے ہیں۔ شکریہ\n— Naimat, Naimat Traders'],
    [1, 'b', 'Assalam o Alaikum Ahmed bhai, umeed hai sab khairiyat hai. Aap ka Rs 12,500 ka payment 8 October ko due tha. Fursat mile to ada kar dein. Agar pehle hi de chuke hain to is message ko chhor dijiye.\n— Naimat, Naimat Traders', 'السلام علیکم Ahmed bhai، امید ہے سب خیریت ہے۔ آپ کی 12,500 روپے کی ادائیگی 8 اکتوبر کو واجب تھی۔ فرصت ملے تو ادا کر دیں۔ اگر پہلے ہی دے چکے ہیں تو اس پیغام کو چھوڑ دیجیے۔\n— Naimat, Naimat Traders'],
    [2, 'c', 'Ahmed bhai, Assalam o Alaikum. Ek chhoti si yaad dehani, aap ke Rs 12,500 8 October se baqi hain. Mumkin ho to is hafte ada kar dein. Bohat shukriya\n— Naimat, Naimat Traders', 'Ahmed bhai، السلام علیکم۔ ایک چھوٹی سی یاد دہانی، آپ کے 12,500 روپے 8 اکتوبر سے باقی ہیں۔ ممکن ہو تو اس ہفتے ادا کر دیں۔ بہت شکریہ\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(1, input, ROMAN, sentBefore)).toEqual({ group: 'reminder1', text: roman });
    expect(reminderMessage(1, input, URDU, sentBefore)).toEqual({ group: 'reminder1', text: urdu });
  });
});

describe('reminder 2', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', 'Assalam o Alaikum Ahmed bhai, aap ka Rs 12,500 ka payment kaafi din se ruka hua hai. Hamare numainde Bilal is hafte aap ke paas aayenge, meherbani kar ke payment tayyar rakhiye ga. Koi masla ho to mujhe bata dein, mil kar hal nikal lete hain.\n— Naimat', 'السلام علیکم Ahmed bhai، آپ کی 12,500 روپے کی ادائیگی کافی دن سے رکی ہوئی ہے۔ ہمارے نمائندے Bilal اس ہفتے آپ کے پاس آئیں گے، مہربانی کر کے ادائیگی تیار رکھیے گا۔ کوئی مسئلہ ہو تو مجھے بتا دیں، مل کر حل نکال لیتے ہیں۔\n— Naimat'],
    [1, 'b', 'Ahmed bhai, Assalam o Alaikum. Aap ka Rs 12,500 ka hisaab 8 October se baqi hai, ab 15 din ho gaye hain. Bilal jald aap se milenge, payment unhein de dijiye ga. Shukriya\n— Naimat', 'Ahmed bhai، السلام علیکم۔ آپ کا 12,500 روپے کا حساب 8 اکتوبر سے باقی ہے، اب 15 دن ہو گئے ہیں۔ Bilal جلد آپ سے ملیں گے، ادائیگی انہیں دے دیجیے گا۔ شکریہ\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(2, input, ROMAN, sentBefore)).toEqual({ group: 'reminder2', text: roman });
    expect(reminderMessage(2, input, URDU, sentBefore)).toEqual({ group: 'reminder2', text: urdu });
  });
});

describe('short reminders (step 3)', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, booker: 'Bilal' };

  it.each([
    [0, 'a', 'Ahmed bhai, Rs 12,500 abhi tak baqi hain. Aaj kal mein ada kar dein to bohat meherbani hogi.\n— Naimat', 'Ahmed bhai، 12,500 روپے ابھی تک باقی ہیں۔ آج کل میں ادا کر دیں تو بہت مہربانی ہوگی۔\n— Naimat'],
    [1, 'b', 'Assalam o Alaikum Ahmed bhai, payment ka intezar hai (Rs 12,500). Jitna ho sake aaj bhej dein, baqi baad mein dekh lete hain.\n— Naimat', 'السلام علیکم Ahmed bhai، ادائیگی کا انتظار ہے (12,500 روپے)۔ جتنا ہو سکے آج بھیج دیں، باقی بعد میں دیکھ لیتے ہیں۔\n— Naimat'],
    [2, 'c', 'Ahmed bhai, aap ka Rs 12,500 ka hisaab 15 din se ruka hai. Koi masla hai to bata dein, warna jald ada kar dein. Shukriya\n— Naimat', 'Ahmed bhai، آپ کا 12,500 روپے کا حساب 15 دن سے رکا ہوا ہے۔ کوئی مسئلہ ہے تو بتا دیں، ورنہ جلد ادا کر دیں۔ شکریہ\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(reminderMessage(3, input, ROMAN, sentBefore)).toEqual({ group: 'reminderShort', text: roman });
    expect(reminderMessage(3, input, URDU, sentBefore)).toEqual({ group: 'reminderShort', text: urdu });
  });
});

describe('thank-you', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '5000.00', balance: '7500.50' };

  it.each([
    [0, 'a', 'Ahmed bhai, Rs 5,000 mil gaye, bohat shukriya! Ab Rs 7,500.50 baqi hain.\n— Naimat', 'Ahmed bhai، 5,000 روپے مل گئے، بہت شکریہ! اب 7,500.50 روپے باقی ہیں۔\n— Naimat'],
    [1, 'b', 'Shukriya Ahmed bhai, aap ki payment Rs 5,000 pohanch gayi hai. Baqi hisaab Rs 7,500.50 hai.\n— Naimat', 'شکریہ Ahmed bhai، آپ کی ادائیگی 5,000 روپے پہنچ گئی ہے۔ باقی حساب 7,500.50 روپے ہے۔\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(thankYouMessage(input, ROMAN, sentBefore)).toEqual({ group: 'thanks', text: roman });
    expect(thankYouMessage(input, URDU, sentBefore)).toEqual({ group: 'thanks', text: urdu });
  });
});

describe('thank-you, account clear', () => {
  const input = { addressAs: 'Ahmed bhai', amount: '5000.00', balance: '0.00' };

  it.each([
    [0, 'a', 'Ahmed bhai, Rs 5,000 mil gaye. Aap ka hisaab bilkul clear hai, hamesha saath dene ka shukriya!\n— Naimat', 'Ahmed bhai، 5,000 روپے مل گئے۔ آپ کا حساب بالکل صاف ہے، ہمیشہ ساتھ دینے کا شکریہ!\n— Naimat'],
    [1, 'b', 'Shukriya Ahmed bhai! Rs 5,000 mil gaye aur aap ka poora hisaab clear ho gaya hai. Allah aap ke karobar mein barkat de.\n— Naimat', 'شکریہ Ahmed bhai! 5,000 روپے مل گئے اور آپ کا پورا حساب صاف ہو گیا ہے۔ اللہ آپ کے کاروبار میں برکت دے۔\n— Naimat'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(thankYouMessage(input, ROMAN, sentBefore)).toEqual({ group: 'thanksClear', text: roman });
    expect(thankYouMessage(input, URDU, sentBefore)).toEqual({ group: 'thanksClear', text: urdu });
  });
});

describe('new invoice', () => {
  const input = { addressAs: 'Ahmed bhai', invoiceNumber: 'INV-0042', total: '18000.00', paid: '5000.00', balance: '13000.00', dueDate: '2026-10-15' };

  it.each([
    [0, 'a', 'Assalam o Alaikum Ahmed bhai, aaj ki khareedari ka shukriya. Bill saath hai: Rs 18,000 ka, aap ne Rs 5,000 de diye. Ab kul hisaab Rs 13,000 hai, 15 October tak clear kar dijiye ga.\n— Naimat, Naimat Traders', 'السلام علیکم Ahmed bhai، آج کی خریداری کا شکریہ۔ بل ساتھ ہے: 18,000 روپے کا، آپ نے 5,000 روپے دے دیے۔ اب کل حساب 13,000 روپے ہے، 15 اکتوبر تک صاف کر دیجیے گا۔\n— Naimat, Naimat Traders'],
    [1, 'b', 'Ahmed bhai, aap ka aaj ka bill (INV-0042) saath bhej rahe hain. Bill Rs 18,000 ka hai aur ab tak ka kul hisaab Rs 13,000 ban gaya hai. 15 October tak ada kar dein to meherbani. Shukriya\n— Naimat, Naimat Traders', 'Ahmed bhai، آپ کا آج کا بل (INV-0042) ساتھ بھیج رہے ہیں۔ بل 18,000 روپے کا ہے اور اب تک کا کل حساب 13,000 روپے بن گیا ہے۔ 15 اکتوبر تک ادا کر دیں تو مہربانی۔ شکریہ\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(invoiceMessage(input, ROMAN, sentBefore)).toEqual({ group: 'invoice', text: roman });
    expect(invoiceMessage(input, URDU, sentBefore)).toEqual({ group: 'invoice', text: urdu });
  });
});

describe('new invoice, paid in full', () => {
  const input = { addressAs: 'Ahmed bhai', invoiceNumber: 'INV-0042', total: '18000.00', paid: '18000.00', balance: '0.00', dueDate: '2026-10-15' };

  it.each([
    [0, 'a', 'Assalam o Alaikum Ahmed bhai, aaj ki khareedari ka shukriya. Bill saath hai, Rs 18,000 ka, poora ada ho gaya. Phir khidmat ka mauqa dijiye ga.\n— Naimat, Naimat Traders', 'السلام علیکم Ahmed bhai، آج کی خریداری کا شکریہ۔ بل ساتھ ہے، 18,000 روپے کا، پورا ادا ہو گیا۔ پھر خدمت کا موقع دیجیے گا۔\n— Naimat, Naimat Traders'],
  ])('sent before %i uses version %s', (sentBefore, _version, roman, urdu) => {
    expect(invoiceMessage(input, ROMAN, sentBefore)).toEqual({ group: 'invoicePaid', text: roman });
    expect(invoiceMessage(input, URDU, sentBefore)).toEqual({ group: 'invoicePaid', text: urdu });
  });
});

describe('booker alert', () => {
  const input = { bookerName: 'Bilal', name: 'Haji Rafiq', area: 'Saddar', amount: '12500.00', dueDate: '2026-10-08', daysLate: 15, phone: '0300-1234567' };

  it.each([
    [0, 'a', 'Bilal, Haji Rafiq (Saddar) ka Rs 12,500 8 October se baqi hai. Us taraf jayen to zaroor wasool kar lein. Phone: 0300-1234567. Shukriya\n— Naimat', 'Bilal، Haji Rafiq (Saddar) کے 12,500 روپے 8 اکتوبر سے باقی ہیں۔ اس طرف جائیں تو ضرور وصول کر لیں۔ فون: 0300-1234567۔ شکریہ\n— Naimat'],
    [1, 'b', 'Bilal, ek zaroori wasooli: Haji Rafiq, Saddar. Rs 12,500 15 din se ruka hua hai. Is hafte mil kar le lein. Phone 0300-1234567.\n— Naimat', 'Bilal، ایک ضروری وصولی: Haji Rafiq، Saddar۔ 12,500 روپے 15 دن سے رکا ہوا ہے۔ اس ہفتے مل کر لے لیں۔ فون 0300-1234567۔\n— Naimat'],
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
    for (const text of Object.values(everyMessage(ROMAN))) {
      expect(text).not.toMatch(/ \n/);
      expect(text).toMatch(/\n— [^\n]+$/);
    }
  });

  it('builds the three signature lines', () => {
    expect(signatureLine(ROMAN, true)).toBe('— Naimat, Naimat Traders');
    expect(signatureLine(ROMAN, false)).toBe('— Naimat');
    expect(signatureLine({ ...ROMAN, sender: null }, true)).toBe('— Naimat Traders');
    expect(signatureLine({ ...ROMAN, sender: null }, false)).toBe('— Naimat Traders');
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
  it.each(['0', '0.0', '0.00'])('leaves out "aap ne {paid} de diye" from version a when paid is %s', (paid) => {
    const input = { ...INVOICE, paid, balance: '18000.00' };
    expect(invoiceMessage(input, ROMAN, 0).text).toBe(INVOICE_NOTHING_PAID[0]);
    expect(invoiceMessage(input, URDU, 0).text).toBe(INVOICE_NOTHING_PAID[1]);
  });

  it('ends the sentence after the total, with no dangling comma', () => {
    expect(INVOICE_NOTHING_PAID[0]).toContain('Bill saath hai: Rs 18,000 ka. Ab kul hisaab');
    expect(INVOICE_NOTHING_PAID[1]).toContain('بل ساتھ ہے: 18,000 روپے کا۔ اب کل حساب');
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
    expect(texts[0]).toContain('kaise hain aap?');
    expect(texts[1]).toContain('umeed hai sab khairiyat hai.');
    expect(texts[2]).toContain('Ek chhoti si yaad dehani');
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
    const lines = bookerRouteList({ ...ROUTE, customers: [first, second] }, ROMAN).split('\n');
    expect(lines.slice(1, 3)).toEqual(['1. First, Rs 100, 9 din', '2. Second, Rs 100, 9 din']);
  });

  const many = Array.from({ length: 18 }, (_, i) => ({
    name: `Customer ${i + 1}`,
    amount: '1000.00',
    daysLate: 100 - i,
    serious: false,
  }));

  it('lists at most 15 customers, then a line for the rest', () => {
    const roman = bookerRouteList({ ...ROUTE, customers: many }, ROMAN).split('\n');
    expect(roman.slice(1, 16)).toEqual(
      Array.from({ length: 15 }, (_, i) => `${i + 1}. Customer ${i + 1}, Rs 1,000, ${100 - i} din`),
    );
    expect(roman.slice(16)).toEqual([TAIL_3[0], 'Shukriya', '— Naimat']);

    const urdu = bookerRouteList({ ...ROUTE, customers: many }, URDU).split('\n');
    expect(urdu.slice(1, 16)).toEqual(
      Array.from({ length: 15 }, (_, i) => `${i + 1}. Customer ${i + 1}، 1,000 روپے، ${100 - i} دن`),
    );
    expect(urdu.slice(16)).toEqual([TAIL_3[1], 'شکریہ', '— Naimat']);
  });

  it('adds no tail line when there are exactly 15', () => {
    const lines = bookerRouteList({ ...ROUTE, customers: many.slice(0, 15) }, ROMAN).split('\n');
    expect(lines.slice(16)).toEqual(['Shukriya', '— Naimat']);
  });

  it('has a no-late version when the list is empty', () => {
    expect(bookerRouteList({ ...ROUTE, customers: [] }, ROMAN)).toBe(NO_LATE[0]);
    expect(bookerRouteList({ ...ROUTE, customers: [] }, URDU)).toBe(NO_LATE[1]);
  });
});
