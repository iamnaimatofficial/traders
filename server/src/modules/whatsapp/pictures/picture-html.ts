import {
  currencyLabel,
  dateParts,
  initials,
  isClear,
  methodKind,
  monthName,
  pictureAmount,
  pictureDate,
  stampDate,
} from './picture.js';
import type { PictureLanguage, PictureSpec, ReminderPicture, ThanksPicture } from './picture.js';

/**
 * A picture as a page: the approved design, filled in.
 *
 * The page is 360 x 450 CSS pixels and is photographed at three times that, so the
 * picture is 1080 x 1350, the portrait size WhatsApp shows whole on a phone. It loads
 * nothing: the fonts arrive as `fontCss` and the logo as a data URL, so drawing it
 * needs no network and cannot be steered by anything a customer's name contains, as
 * every value is escaped on the way in.
 *
 * Pure: no database, no clock, no browser.
 */

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value: string): string => value.replace(/[&<>"']/g, (char) => escapes[char] ?? char);

/** Figures inside Urdu text, set in the Latin face so every number on the picture matches. */
const num = (value: string | number): string => `<span class="num">${esc(String(value))}</span>`;
/** A name in Latin letters inside Urdu text: kept whole, and in the Latin face. */
const lat = (value: string): string => `<span class="lat">${esc(value)}</span>`;

function dateHtml(key: string, language: PictureLanguage, withYear = true): string {
  if (language === 'en') return esc(pictureDate(key, 'en', withYear));
  const { day, month, year } = dateParts(key);
  return `${num(day)} ${monthName(month, 'ur')}${withYear ? ` ${num(year)}` : ''}`;
}

const COPY = {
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
    stamp: 'وصول',
    noBooker: 'ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔',
    visitNote: 'ادائیگی انہیں دے دیجیے گا۔',
  },
} as const;

/** How the payment came, said the way each language says it. */
function paidLine(picture: ThanksPicture): string {
  const date = dateHtml(picture.paidOn, picture.language);
  const kind = methodKind(picture.method, picture.cash);
  if (picture.language === 'en') {
    if (kind === 'cash') return `Paid in cash on ${date}`;
    if (kind === 'bank') return `Paid by bank transfer on ${date}`;
    if (kind === 'cheque') return `Paid by cheque on ${date}`;
    return `Paid by ${esc(picture.method)} on ${date}`;
  }
  if (kind === 'cash') return `${date} کو نقد وصول ہوئے`;
  if (kind === 'bank') return `${date} کو بینک کے ذریعے وصول ہوئے`;
  if (kind === 'cheque') return `${date} کو چیک کے ذریعے وصول ہوئے`;
  return `${date} کو ${lat(picture.method)} کے ذریعے وصول ہوئے`;
}

/**
 * How wide a figure is in the hero's Sora ExtraBold, in ems: a digit 0.63 and a comma or
 * point 0.23, the tightened letter-spacing included. Measured from drawn pictures.
 */
function figureEms(figure: string): number {
  let ems = 0;
  for (const char of figure) ems += char >= '0' && char <= '9' ? 0.63 : 0.23;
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
export function heroLayout(figure: string, language: PictureLanguage, stamped: boolean): HeroLayout {
  // A little slack over the measured widths, for the browser's own rounding.
  const ems = figureEms(figure) * 1.02;
  const room = LINE - CURRENCY_ROOM[language];
  const fit = (space: number): number => Math.min(HERO_MAX, Math.floor(space / ems));
  if (!stamped) return { size: fit(room), stamp: null };
  if (fit(room - STAMP_ROOM.large) === HERO_MAX) return { size: HERO_MAX, stamp: 'large' };
  return { size: fit(room - STAMP_ROOM.small), stamp: 'small' };
}

/** The amount, at the size its layout gives it. */
function hero(figure: string, currency: string, language: PictureLanguage, size: number, due: boolean): string {
  const cur = `<span class="cur">${esc(currencyLabel(currency, language))}</span>`;
  const amt = `<span class="amt">${esc(figure)}</span>`;
  // Right to left, the first child sits on the right: the figure, then "روپے" to its left.
  return `<div class="hero${due ? ' due' : ''}" style="--hero:${size}px">${language === 'ur' ? amt + cur : cur + amt}</div>`;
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

/** The shop's rubber stamp, inked, over the amount received. */
function stamp(picture: ThanksPicture, small: boolean): string {
  const ring = stampRing(picture.business.name);
  const center =
    picture.language === 'ur'
      ? `<text x="60" y="61" text-anchor="middle" class="st-ur">${COPY.ur.stamp}</text><path d="M41 66h38" stroke-width=".9"/><text x="60" y="76" text-anchor="middle" class="st-date">${stampDate(picture.paidOn)}</text>`
      : `<text x="60" y="57" text-anchor="middle" class="st-en">${COPY.en.stamp}</text><path d="M41 62.5h38" stroke-width=".9"/><text x="60" y="73" text-anchor="middle" class="st-date">${stampDate(picture.paidOn)}</text>`;
  return `<svg class="stamp${small ? ' stamp-s' : ''}" viewBox="0 0 120 120" aria-hidden="true">
    <g filter="url(#ink)" fill="none" stroke="currentColor">
      <circle cx="60" cy="60" r="57" stroke-width="2.6"/>
      <circle cx="60" cy="60" r="53.2" stroke-width=".9"/>
      <circle cx="60" cy="60" r="33" stroke-width="1.3"/>
      <text class="st-ring"><textPath href="#ring" textLength="266" lengthAdjust="spacing">${esc(ring)}</textPath></text>
      ${center}
    </g>
  </svg>`;
}

function letterhead(picture: PictureSpec, title: string, dateKey: string): string {
  const { logo, name } = picture.business;
  const mark = logo ? `<img class="logo" src="${esc(logo)}" alt="">` : `<div class="brand">${esc(name)}</div>`;
  return `<div class="head">${mark}<div class="doc"><span class="t">${title}</span><span class="d">${dateHtml(dateKey, picture.language)}</span></div></div><div class="rule"></div>`;
}

function thanksBody(picture: ThanksPicture): string {
  const copy = COPY[picture.language];
  const ur = picture.language === 'ur';
  const hello = ur ? `محترم ${lat(picture.customer)}،` : `Dear ${esc(picture.customer)},`;
  const cur = esc(currencyLabel(picture.business.currency, picture.language));

  const band = isClear(picture)
    ? `<div class="band clear">
        <div class="clear-row">
          <div class="tick"><svg width="17" height="17" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.2 4.2L19 7"/></svg></div>
          <div><span class="ct">${copy.clear}</span><span class="k">${copy.clearNote}</span></div>
        </div>
        <div class="band-rule"></div>
        <div class="sign">${copy.thanksSign}</div>
      </div>`
    : `<div class="band">
        <div class="split">
          <div><span class="k">${copy.remaining}</span><span class="v">${
            ur ? `${esc(pictureAmount(picture.balance))} <small class="v-ur">${cur}</small>` : `<small>${cur}</small>${esc(pictureAmount(picture.balance))}`
          }</span></div>
          ${
            picture.before === null
              ? ''
              : `<div class="side"><span class="k">${copy.before}</span><span class="s">${
                  ur ? esc(pictureAmount(picture.before)) : `${cur} ${esc(pictureAmount(picture.before))}`
                }</span></div>`
          }
        </div>
        <div class="band-rule"></div>
        <div class="sign">${copy.thanksSign}</div>
      </div>`;

  const figure = pictureAmount(picture.amount);
  const layout = heroLayout(figure, picture.language, true);
  return `${letterhead(picture, copy.thanksDoc, picture.paidOn)}
    <div class="body">
      <div class="hello">${hello}</div>
      <div class="title">${copy.thanksTitle}</div>
      <div class="sec"><div class="sec-in">
        <span class="lbl">${copy.received}</span>
        ${hero(figure, picture.business.currency, picture.language, layout.size, false)}
        <div class="meta">${paidLine(picture)}</div>
        ${stamp(picture, layout.stamp === 'small')}
      </div></div>
    </div>
    ${band}`;
}

function reminderBody(picture: ReminderPicture): string {
  const copy = COPY[picture.language];
  const ur = picture.language === 'ur';
  const hello = ur ? `السلام علیکم ${lat(picture.customer)}،` : `Dear ${esc(picture.customer)},`;

  let tag = '';
  if (picture.due) {
    const sameYear = dateParts(picture.due.date).year === dateParts(picture.today).year;
    const date = dateHtml(picture.due.date, picture.language, !sameYear);
    const days = picture.due.daysLate;
    const text = ur ? `${date} سے باقی، ${num(days)} دن` : `Open since ${date}, ${days} ${days === 1 ? 'day' : 'days'}`;
    tag = `<div class="tag"><svg width="11" height="11" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></g></svg><span>${text}</span></div>`;
  }

  const visit = picture.booker
    ? `<div class="av">${esc(initials(picture.booker))}</div>
       <div><span class="bn">${ur ? `${lat(picture.booker)} جلد آپ سے ملیں گے` : `${esc(picture.booker)} will visit you soon.`}</span><span class="bs">${copy.visitNote}</span></div>`
    : `<div class="av"><svg width="17" height="17" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.6-3.6 4.4-5.4 8-5.4s6.4 1.8 8 5.4"/></g></svg></div>
       <div><span class="bn">${copy.noBooker}</span></div>`;

  const figure = pictureAmount(picture.amount);
  return `${letterhead(picture, copy.reminderDoc, picture.today)}
    <div class="body">
      <div class="hello">${hello}</div>
      <div class="title">${copy.reminderTitle}</div>
      <div class="sec"><div class="sec-in">
        <span class="lbl">${copy.open}</span>
        ${hero(figure, picture.business.currency, picture.language, heroLayout(figure, picture.language, false).size, true)}
        ${tag}
      </div></div>
    </div>
    <div class="band">
      <div class="booker">${visit}</div>
      <div class="band-rule"></div>
      <div class="sign gold">${copy.reminderSign}</div>
    </div>`;
}

/** The whole page for a picture. `fontCss` carries the @font-face rules for Sora and Noto Nastaliq Urdu. */
export function pictureHtml(picture: PictureSpec, fontCss: string): string {
  const ur = picture.language === 'ur';
  const content = picture.kind === 'thanks' ? thanksBody(picture) : reminderBody(picture);
  return `<!doctype html>
<html lang="${ur ? 'ur' : 'en'}" dir="${ur ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
<style>${fontCss}${CSS}</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <path id="ring" d="M17,60 a43,43 0 1,1 86,0 a43,43 0 1,1 -86,0"/>
  <filter id="ink" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="7" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.5 1.55" result="mask"/>
    <feComposite in="SourceGraphic" in2="mask" operator="in"/>
  </filter>
</defs></svg>
<main class="pic ${ur ? 'ur' : 'en'}">${content}</main>
</body>
</html>`;
}

const CSS = `
:root { --navy:#13306F; --navy-deep:#0A1C46; --ink:#172036; --muted:#5D6679; --gold:#C9962E; --gold-hi:#EBC966; --gold-soft:#E9D59A;
  --em:#04785A; --em-ink:#0A8A5F; --amber:#8A5206; --amber-bg:#FCEFD2; }
* { margin:0; padding:0; box-sizing:border-box; }
html, body { width:360px; height:450px; overflow:hidden; background:#fff; -webkit-font-smoothing:antialiased; }
.pic { position:relative; width:360px; height:450px; overflow:hidden; display:flex; flex-direction:column; background:#fff; color:var(--ink);
  font-family:'Sora', sans-serif; text-align:left; }
.pic.ur { font-family:'Noto Nastaliq Urdu', 'Sora', serif; text-align:right; }
.num, .lat { font-family:'Sora', 'Noto Nastaliq Urdu', sans-serif; unicode-bidi:isolate; }
.lat { font-weight:600; color:var(--navy); }

.head { flex:none; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 22px 12px; }
/* Multiply lets a logo's own white or near-white backing melt into the paper. */
.logo { height:62px; max-width:170px; width:auto; object-fit:contain; object-position:left center; display:block; mix-blend-mode:multiply; }
.ur .logo { object-position:right center; }
.brand { font-family:'Sora', sans-serif; font-weight:800; font-size:17px; letter-spacing:-.02em; color:var(--navy); max-width:190px; }
.doc { text-align:right; flex:none; }
.ur .doc { text-align:left; }
.doc .t { display:block; font-size:11.5px; font-weight:600; color:var(--navy); }
.doc .d { display:block; font-size:10px; color:var(--muted); margin-top:2px; font-variant-numeric:tabular-nums; }
.ur .doc .t { font-size:13px; line-height:1.9; }
.ur .doc .d { font-size:10.5px; line-height:1.6; margin-top:0; }
.rule { flex:none; margin:0 22px; height:5px; border-top:2px solid var(--gold); border-bottom:.75px solid var(--gold-soft);
  border-image:linear-gradient(90deg, var(--gold), var(--gold-hi) 50%, var(--gold)) 1; border-image-width:2px 0 .75px 0; }

/* The space above and below gives way first when a long balance makes the band taller. */
.body { flex:1; position:relative; min-height:0; padding:0 22px; display:flex; flex-direction:column; }
.body::before { content:''; flex:0 1 15px; }
.body::after { content:''; flex:0 1 16px; }
.hello { flex:none; font-size:12px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.title { flex:none; font-size:21px; line-height:1.22; font-weight:700; letter-spacing:-.015em; color:var(--navy); margin-top:2px; }
.ur .hello { font-size:12.5px; line-height:2; }
/* Nastaliq's final letters sweep left under the next word; the name needs clear room after "محترم". */
.ur .hello .lat { margin-inline-start:.35em; }
.ur .title { font-size:22px; line-height:1.75; margin-top:0; }

/* The security print takes whatever height is left, with the amount centred on it as a cheque's is. */
.sec { flex:1 1 auto; display:flex; flex-direction:column; justify-content:center;
  margin:14px -22px 0; padding:11px 22px 12px; border-top:.75px solid var(--gold-soft); border-bottom:.75px solid var(--gold-soft);
  background:
    repeating-radial-gradient(circle at 0% 120%, transparent 0 4.4px, rgba(201,150,46,.16) 4.4px 5px),
    repeating-radial-gradient(circle at 100% -20%, transparent 0 4.4px, rgba(19,48,111,.07) 4.4px 5px),
    linear-gradient(180deg, #FCF9F0, #FFFFFF); }
.ur .sec { padding:7px 22px 9px; margin-top:8px; }
.sec-in { position:relative; }
.lbl { display:block; font-size:10.5px; color:var(--muted); }
.ur .lbl { font-size:11.5px; line-height:1.9; }
.hero { display:flex; align-items:flex-start; gap:5px; color:var(--em); margin-top:2px; }
.hero.due { color:var(--navy); }
/* --hero is the amount's size, set per picture so a long amount still fits; the currency keeps its place against it. */
.cur { font-family:'Sora', sans-serif; font-size:16px; font-weight:600; margin-top:calc(var(--hero) * .135); }
.ur .cur { font-family:'Noto Nastaliq Urdu', serif; font-size:18px; margin-top:calc(var(--hero) * .077); }
.amt { font-family:'Sora', sans-serif; font-size:var(--hero); line-height:1; font-weight:800; letter-spacing:-.04em; font-variant-numeric:tabular-nums; white-space:nowrap; }
.meta { font-size:10.5px; color:var(--muted); margin-top:6px; }
.ur .meta { font-size:11px; line-height:1.9; margin-top:0; }
.tag { display:inline-flex; align-items:center; gap:6px; margin-top:8px; padding:4px 10px 4px 9px; border-radius:999px;
  background:var(--amber-bg); color:var(--amber); font-size:10px; font-weight:600; box-shadow:inset 0 0 0 .75px rgba(138,82,6,.18); }
.ur .tag { font-size:10.5px; line-height:1.85; padding:0 9px 0 10px; }

/* Placed against the amount it certifies, a hair inside the picture's edge. */
.stamp { position:absolute; right:-21px; top:-19px; width:104px; height:104px; transform:rotate(-13deg); color:var(--em-ink); opacity:.9; direction:ltr; }
.stamp.stamp-s { width:86px; height:86px; top:-25px; }
.ur .stamp { right:auto; left:-21px; top:-15px; transform:rotate(11deg); }
.ur .stamp.stamp-s { top:-21px; }
.st-ring { font-family:'Sora', sans-serif; font-size:8.6px; font-weight:700; fill:currentColor; stroke:none; }
.st-en { font-family:'Sora', sans-serif; font-size:11.5px; font-weight:800; letter-spacing:.5px; fill:currentColor; stroke:none; }
.st-ur { font-family:'Noto Nastaliq Urdu', serif; font-size:15px; font-weight:700; fill:currentColor; stroke:none; }
.st-date { font-family:'Sora', sans-serif; font-size:8px; font-weight:600; fill:currentColor; stroke:none; }

.band { flex:none; position:relative; color:#fff; padding:14px 22px 13px; border-top:2px solid var(--gold);
  background:radial-gradient(120% 140% at 0% 0%, #1A3E8A 0%, var(--navy) 38%, var(--navy-deep) 100%); }
.ur .band { padding:10px 22px; background:radial-gradient(120% 140% at 100% 0%, #1A3E8A 0%, var(--navy) 38%, var(--navy-deep) 100%); }
.band.clear { background:radial-gradient(120% 140% at 0% 0%, #0BA578 0%, #078561 45%, #05543F 100%); }
/* Side by side; a very large balance pushes "before this payment" onto its own line rather than off the picture. */
.split { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:6px 12px; }
.band .k { display:block; font-size:10.5px; color:rgba(255,255,255,.72); }
.band .v { display:block; font-family:'Sora', sans-serif; font-size:28px; line-height:1.1; font-weight:700; letter-spacing:-.025em; font-variant-numeric:tabular-nums; white-space:nowrap; }
.band .v small { font-size:13px; font-weight:600; margin-inline-end:3px; }
.band .v small.v-ur { font-family:'Noto Nastaliq Urdu', serif; font-size:15px; margin:0; }
.side { text-align:right; padding-bottom:3px; margin-inline-start:auto; }
.ur .side { text-align:left; }
.side .k { color:var(--gold-hi); font-size:9.5px; }
.side .s { display:block; font-family:'Sora', sans-serif; font-size:13px; line-height:1.3; font-weight:600; color:rgba(255,255,255,.88); font-variant-numeric:tabular-nums; }
.band-rule { height:.75px; background:rgba(255,255,255,.16); margin:11px 0 9px; }
.sign { font-size:10.5px; color:rgba(255,255,255,.82); }
.sign.gold { color:var(--gold-hi); }
.tick { flex:none; width:34px; height:34px; border-radius:50%; display:grid; place-items:center; background:rgba(255,255,255,.16); box-shadow:inset 0 0 0 1px rgba(255,255,255,.25); }
.clear-row { display:flex; align-items:center; gap:12px; }
.ct { display:block; font-size:16px; font-weight:700; letter-spacing:-.01em; }
.booker { display:flex; align-items:center; gap:12px; }
.av { flex:none; width:38px; height:38px; border-radius:50%; display:grid; place-items:center; background:#fff; color:var(--navy);
  font-family:'Sora', sans-serif; font-weight:700; font-size:12.5px; box-shadow:0 0 0 2px var(--navy-deep), 0 0 0 3.5px var(--gold); }
.bn { display:block; font-size:13px; font-weight:600; text-wrap:balance; }
.bn .lat { color:#fff; }
.bs { display:block; font-size:10.5px; color:rgba(255,255,255,.75); margin-top:1px; }
.ur .band .k { font-size:11.5px; line-height:1.8; }
.ur .side .k { font-size:10.5px; line-height:1.8; }
.ur .side .s { margin-top:4px; }
.ur .sign { font-size:11.5px; line-height:1.9; }
.ur .ct { font-size:16px; line-height:1.9; }
.ur .bn { font-size:12.5px; line-height:1.9; }
.ur .bs { font-size:11px; line-height:1.8; margin-top:0; }
.ur .band-rule { margin:8px 0 4px; }
`;
