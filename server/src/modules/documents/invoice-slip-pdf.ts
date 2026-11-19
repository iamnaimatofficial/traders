import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import PDFDocument from 'pdfkit';
import { toDecimal } from '../../utils/numeric.js';
import { formatDate, formatMoney, formatQuantity } from './format.js';
import type { InvoiceDocument, InvoiceDocumentLine } from './invoice-document.service.js';
import { toBuffer } from './pdf.js';
import type { Pdf } from './pdf.js';

/**
 * The invoice as a thermal printer's slip: the approved design, printed 72 mm wide on an
 * 80 mm roll or 48 mm on a 58 mm one, and as long as its contents, no longer.
 *
 * Drawn from the same `InvoiceDocument` as the A4 invoice, so the two always agree: the same
 * figures, the same labels, the same standing note. Black only, as the printer prints. The
 * logo is turned black and white, and the one loud line, the invoice total, prints white out
 * of a black bar.
 *
 * A page's height is fixed before anything is drawn on it, so the slip is laid out twice in
 * one document: first only measured, then drawn on a page cut to that height.
 *
 * Text is Sora with equal-width figures, so amounts line up. pdfkit cannot shape Urdu, so a
 * name or note written in Urdu is set by Skia, as the WhatsApp pictures are, and placed as
 * an image of itself.
 */

export type SlipWidth = 80 | 58;

interface Paper {
  /** The roll, in millimetres. */
  width: number;
  /** The margin left unprinted on each side. */
  side: number;
  /** Body text, in millimetres to the em. */
  body: number;
  logo: number;
  /** The invoice total and the outstanding balance, in ems. */
  total: number;
  due: number;
  /** Room above the signature line. */
  sign: number;
}

const PAPER: Record<SlipWidth, Paper> = {
  80: { width: 80, side: 4, body: 2.75, logo: 34, total: 1.18, due: 1.12, sign: 7.5 },
  58: { width: 58, side: 5, body: 2.55, logo: 28, total: 1.12, due: 1.04, sign: 7 },
};

/** Points to the millimetre. */
const mm = (value: number): number => (value * 72) / 25.4;
const TOP = 5;
const BOTTOM = 8;
/** Line height, in ems; Sora's own ascent and descent come to 1.26. */
const LEADING = 1.38;
const SORA_LINE = 1.26;

const URDU = /\p{Script=Arabic}/u;

type Weight = 400 | 600 | 700 | 800;

interface Style {
  /** In points. */
  size: number;
  weight: Weight;
  align?: 'left' | 'center' | 'right';
  leading?: number;
  /** Letter-spacing, in points. */
  spacing?: number;
  color?: string;
}

// --- Fonts ---------------------------------------------------------------------------------

const require = createRequire(import.meta.url);
const WEIGHTS: Weight[] = [400, 600, 700, 800];
/**
 * Sora's files. The PDF embeds the WOFF: pdfkit builds its subset of a WOFF2 into a font that
 * PDF readers draw as nothing, every word missing from the page. Skia reads the WOFF2.
 */
const soraFile = (weight: Weight, format: 'woff' | 'woff2'): string =>
  require.resolve(`@fontsource/sora/files/sora-latin-${weight}-normal.${format}`);
let soraBytes: Map<Weight, Buffer> | null = null;

async function loadSora(): Promise<Map<Weight, Buffer>> {
  if (soraBytes) return soraBytes;
  const { readFile } = await import('node:fs/promises');
  const entries = await Promise.all(WEIGHTS.map(async (weight) => [weight, await readFile(soraFile(weight, 'woff'))] as const));
  soraBytes = new Map(entries);
  return soraBytes;
}

const face = (weight: Weight): string => `Sora-${weight}`;

/** Nastaliq for Urdu and Sora for the Latin inside it, for Skia; once per thread. */
let canvasFontsReady = false;
function registerCanvasFonts(): void {
  if (canvasFontsReady) return;
  for (const weight of [400, 600, 700] as const) {
    GlobalFonts.registerFromPath(
      require.resolve(`@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${weight}-normal.woff2`),
      'Noto Nastaliq Urdu',
    );
  }
  for (const weight of WEIGHTS) GlobalFonts.registerFromPath(soraFile(weight, 'woff2'), 'Sora');
  canvasFontsReady = true;
}

// --- Pictures inside the slip --------------------------------------------------------------

interface Picture {
  png: Buffer;
  /** In points. */
  width: number;
  height: number;
}

/** What both layout passes share, so nothing is drawn twice to be measured. */
interface Art {
  logo: Picture | null;
  urdu: Map<string, Picture>;
}

/** The black-and-white logos made so far, by the logo's own bytes: it is the same file on every slip. */
const blackLogos = new Map<string, { png: Buffer; width: number; height: number } | null>();

/** The logo as the printer prints it: every mark black on white, so it comes out crisp rather than speckled. */
async function blackLogo(bytes: Buffer | null, paper: Paper): Promise<Picture | null> {
  if (!bytes) return null;
  const key = createHash('sha1').update(bytes).digest('hex');
  if (!blackLogos.has(key)) {
    if (blackLogos.size >= 4) blackLogos.clear();
    blackLogos.set(key, await toBlackAndWhite(bytes));
  }
  const logo = blackLogos.get(key);
  if (!logo) return null;
  // As wide as the design has it, unless that would make a tall logo taller than 30 mm.
  const width = Math.min(mm(paper.logo), (mm(30) * logo.width) / logo.height);
  return { png: logo.png, width, height: (width * logo.height) / logo.width };
}

async function toBlackAndWhite(bytes: Buffer): Promise<{ png: Buffer; width: number; height: number } | null> {
  try {
    const image = await loadImage(bytes);
    const canvas = createCanvas(image.width, image.height);
    const g = canvas.getContext('2d');
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, image.width, image.height);
    g.drawImage(image, 0, 0);
    const pixels = g.getImageData(0, 0, image.width, image.height);
    const { data } = pixels;
    for (let index = 0; index < data.length; index += 4) {
      const light = 0.2126 * (data[index] ?? 255) + 0.7152 * (data[index + 1] ?? 255) + 0.0722 * (data[index + 2] ?? 255);
      const value = light < 238 ? 0 : 255;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
    g.putImageData(pixels, 0, 0);
    return { png: canvas.toBuffer('image/png'), width: image.width, height: image.height };
  } catch {
    return null;
  }
}

/** Pixels to the point for Urdu set by Skia: about 576 dots to the inch, well past the printer's. */
const URDU_SCALE = 8;

/**
 * Urdu set by Skia, wrapped to a width, each line right to left. Drawn between right-to-left
 * marks so a stray comma or space lands on the correct side, as the pictures do.
 */
function urduPicture(text: string, style: Style, maxWidth: number): Picture {
  registerCanvasFonts();
  const px = style.size * URDU_SCALE;
  const weight = Math.min(style.weight, 700);
  const font = `${weight} ${px}px "Noto Nastaliq Urdu", "Sora"`;
  const probe = createCanvas(1, 1).getContext('2d');
  probe.font = font;
  probe.direction = 'rtl';
  const marked = (line: string): string => `‏${line}‏`;
  const limit = maxWidth * URDU_SCALE;

  const lines: string[] = [];
  let current = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (current && probe.measureText(marked(next)).width > limit) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);

  const metrics = lines.map((line) => probe.measureText(marked(line)));
  const pad = px * 0.12;
  const heights = metrics.map((m) => m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 2 * pad);
  const width = Math.min(limit, Math.max(...metrics.map((m) => m.width)));
  const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(heights.reduce((a, b) => a + b, 0))));
  const g = canvas.getContext('2d');
  g.font = font;
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = style.color ?? '#000000';
  let top = 0;
  lines.forEach((line, index) => {
    const m = metrics[index]!;
    g.fillText(marked(line), canvas.width, top + pad + m.actualBoundingBoxAscent);
    top += heights[index]!;
  });
  return { png: canvas.toBuffer('image/png'), width: canvas.width / URDU_SCALE, height: canvas.height / URDU_SCALE };
}

// --- The pen -------------------------------------------------------------------------------

/**
 * Lays the slip out from the top down, keeping the line it is on. Measuring, it only works out
 * where everything goes; drawing, it also puts it on the page.
 */
class Slip {
  y = mm(TOP);
  /** Every piece of text set, in order: what the slip says. */
  readonly said: string[] = [];

  constructor(
    readonly doc: Pdf,
    readonly paper: Paper,
    private readonly art: Art,
    readonly drawing: boolean,
  ) {}

  get left(): number {
    return mm(this.paper.side);
  }

  get width(): number {
    return mm(this.paper.width - 2 * this.paper.side);
  }

  get right(): number {
    return this.left + this.width;
  }

  /** A size in ems of the body text, in points. */
  em(scale = 1): number {
    return mm(this.paper.body) * scale;
  }

  style(scale: number, weight: Weight, extra: Partial<Style> = {}): Style {
    return { size: this.em(scale), weight, ...extra };
  }

  space(millimetres: number): void {
    this.y += mm(millimetres);
  }

  private options(style: Style, width: number): PDFKit.Mixins.TextOptions {
    this.doc.font(face(style.weight)).fontSize(style.size);
    return {
      width,
      align: style.align ?? 'left',
      lineGap: style.size * ((style.leading ?? LEADING) - SORA_LINE),
      characterSpacing: style.spacing ?? 0,
      features: ['tnum'],
    };
  }

  private urdu(text: string, style: Style, width: number): Picture {
    const key = `${style.size}|${style.weight}|${width}|${text}`;
    let picture = this.art.urdu.get(key);
    if (!picture) {
      picture = urduPicture(text, style, width);
      this.art.urdu.set(key, picture);
    }
    return picture;
  }

  /** How wide a single line of text sets. */
  widthOf(text: string, style: Style): number {
    if (URDU.test(text)) return this.urdu(text, style, this.width).width;
    return this.doc.widthOfString(text, this.options(style, this.width));
  }

  /** How tall text sets, wrapped to a width. */
  heightOf(text: string, style: Style, width: number): number {
    if (URDU.test(text)) return this.urdu(text, style, width).height;
    return this.doc.heightOfString(text, this.options(style, width));
  }

  /**
   * Text with its top at `top`, wrapped to `width` from `x`, in the style's alignment. Returns
   * its height. The leading is shared above and below each line, as the design spaces lines.
   */
  put(text: string, style: Style, x: number, top: number, width: number): number {
    this.said.push(text);
    if (URDU.test(text)) {
      const picture = this.urdu(text, style, width);
      const align = style.align ?? 'left';
      const at = align === 'left' ? x : align === 'right' ? x + width - picture.width : x + (width - picture.width) / 2;
      if (this.drawing) this.doc.image(picture.png, at, top, { width: picture.width, height: picture.height });
      return picture.height;
    }
    const options = this.options(style, width);
    const height = this.doc.heightOfString(text, options);
    if (this.drawing) {
      this.doc.fillColor(style.color ?? '#000000');
      this.doc.text(text, x, top + (options.lineGap ?? 0) / 2, options);
    }
    return height;
  }

  /** Text across the line, moving down past it. */
  paragraph(text: string, style: Style, indent = 0): void {
    this.y += this.put(text, style, this.left + indent, this.y, this.width - indent);
  }

  /**
   * A label on the left and its value on the right, on one line. The value never breaks; a
   * long label wraps beside it. `bottom` lines the value up with the label's last line.
   */
  row(label: string, value: string, labelStyle: Style, valueStyle: Style, options: { indent?: number; bottom?: boolean } = {}): void {
    const indent = options.indent ?? 0;
    const room = this.width - indent;
    const valueWidth = Math.min(this.widthOf(value, valueStyle) + 0.5, room * 0.72);
    const labelWidth = room - valueWidth - mm(2);
    const labelHeight = this.heightOf(label, labelStyle, labelWidth);
    const valueHeight = this.heightOf(value, valueStyle, valueWidth);
    const valueTop = options.bottom ? this.y + Math.max(0, labelHeight - valueHeight) : this.y;
    this.put(label, labelStyle, this.left + indent, this.y, labelWidth);
    this.put(value, { ...valueStyle, align: 'right' }, this.right - valueWidth, valueTop, valueWidth);
    this.y += Math.max(labelHeight, valueHeight);
  }

  /** The dashed rule between sections. */
  dashed(): void {
    this.space(2.4);
    if (this.drawing) {
      this.doc
        .save()
        .moveTo(this.left, this.y)
        .lineTo(this.right, this.y)
        .lineWidth(mm(0.3))
        .dash(mm(0.9), { space: mm(0.6) })
        .strokeColor('#000000')
        .stroke()
        .restore();
    }
    this.space(2.4);
  }

  line(top: number, thickness: number): void {
    if (this.drawing) this.doc.save().rect(this.left, top, this.width, mm(thickness)).fill('#000000').restore();
  }

  image(picture: Picture): void {
    if (this.drawing) {
      this.doc.image(picture.png, this.left + (this.width - picture.width) / 2, this.y, {
        width: picture.width,
        height: picture.height,
      });
    }
    this.y += picture.height;
  }

  /** A black bar a little wider than the text, with white words in it. */
  bar(label: string, value: string, style: Style, align: 'split' | 'center' = 'split'): void {
    const bleed = mm(1.2);
    const pad = { x: mm(1.6), y: mm(1.3) };
    const white: Style = { ...style, color: '#FFFFFF' };
    const inner = this.width + 2 * bleed - 2 * pad.x;
    const height = Math.max(this.heightOf(label, white, inner), value ? this.heightOf(value, white, inner) : 0) + 2 * pad.y;
    if (this.drawing) this.doc.save().rect(this.left - bleed, this.y, this.width + 2 * bleed, height).fill('#000000').restore();
    const x = this.left - bleed + pad.x;
    if (align === 'center') {
      this.put(label, { ...white, align: 'center' }, x, this.y + pad.y, inner);
    } else {
      this.put(label, white, x, this.y + pad.y, inner);
      this.put(value, { ...white, align: 'right' }, x, this.y + pad.y, inner);
    }
    this.y += height;
  }

  /** A word in a thin rounded box, set against the right edge, its top at `top`. */
  tag(text: string, style: Style, top: number, lineHeight: number): void {
    const textWidth = this.widthOf(text, style);
    const boxWidth = textWidth + mm(1.8);
    const boxHeight = style.size * 1.3;
    const boxTop = top + (lineHeight - boxHeight) / 2;
    if (this.drawing) {
      this.doc
        .save()
        .roundedRect(this.right - boxWidth, boxTop, boxWidth, boxHeight, mm(0.8))
        .lineWidth(mm(0.25))
        .strokeColor('#000000')
        .stroke()
        .restore();
    }
    this.put(text, { ...style, align: 'center', leading: 1.3 }, this.right - boxWidth, boxTop, boxWidth);
  }
}

// --- The slip ------------------------------------------------------------------------------

const clocks = new Map<string, Intl.DateTimeFormat>();

/** "19 Nov 2026, 3:45 PM" in the shop's time zone. */
function slipDate(date: Date, timeZone: string): string {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone });
    clocks.set(timeZone, clock);
  }
  return `${formatDate(date, timeZone)}, ${clock.format(date)}`;
}

const currencyMark = (currency: string): string => (currency.toUpperCase() === 'PKR' ? 'Rs' : currency.toUpperCase());

function layout(slip: Slip, document: InvoiceDocument, art: Art): void {
  const { business, customer } = document;
  const body = slip.style(1, 400);
  const strong = slip.style(1, 600);
  const cur = currencyMark(business.currency);

  // A draft or a cancelled sale says so before anything else, so it cannot pass as a bill.
  if (document.voidLabel) {
    slip.bar(`${document.voidLabel}: NOT A VALID INVOICE`, '', slip.style(1.02, 800), 'center');
    slip.space(3);
  }

  // The letterhead: the logo, or the shop's name where there is none, then how to reach it.
  if (art.logo) {
    slip.image(art.logo);
    slip.space(2.2);
  } else {
    slip.paragraph(business.name, slip.style(1.5, 800, { align: 'center', leading: 1.2 }));
    slip.space(1.2);
  }
  const contact = slip.style(0.9, 400, { align: 'center', leading: 1.35 });
  if (business.address) slip.paragraph(business.address, contact);
  if (business.phones.length > 0) slip.paragraph(business.phones.join(', '), contact);

  slip.dashed();
  slip.paragraph('Sales Invoice', slip.style(1.3, 800, { align: 'center', spacing: slip.em(1.3) * 0.01 }));
  slip.space(1.6);
  const facts: [string, string][] = [
    ['Invoice #', document.invoiceNumber],
    ['Date', slipDate(document.date, business.timezone)],
    ...(document.orderBookerName ? [['Order Booker', document.orderBookerName] as [string, string]] : []),
    ['Prepared by', document.preparedBy],
  ];
  facts.forEach(([label, value], index) => {
    if (index > 0) slip.space(0.35);
    slip.row(label, value, body, strong);
  });

  // Who it is for: the name, with their customer number in a box, then phone and address.
  slip.dashed();
  const nameStyle = slip.style(1.12, 700);
  const code = slip.style(0.8, 600);
  const codeWidth = slip.widthOf(customer.code, code) + mm(1.8) + mm(2);
  const nameTop = slip.y;
  const nameHeight = slip.put(customer.name, nameStyle, slip.left, nameTop, slip.width - codeWidth);
  slip.tag(customer.code, code, nameTop, Math.min(nameHeight, nameStyle.size * LEADING));
  slip.y += nameHeight;
  for (const detail of [customer.phone, customer.address]) {
    if (!detail) continue;
    slip.space(0.2);
    slip.paragraph(detail, body);
  }

  // The items: each on its own line, then how many at what rate, and what that comes to.
  slip.dashed();
  slip.row('Item', 'Amount', slip.style(0.9, 700), slip.style(0.9, 700));
  slip.space(1.2);
  slip.line(slip.y, 0.3);
  slip.space(0.3 + 2.4);
  const indexStyle = slip.style(1, 700);
  const indent = Math.max(mm(4), slip.widthOf(String(document.lines.length), indexStyle) + mm(1.4));
  if (document.lines.length === 0) slip.paragraph('No items.', body);
  document.lines.forEach((line, position) => {
    if (position > 0) slip.space(1.7);
    item(slip, line, indent, document.business.showSku);
  });

  // The figures, as the A4 invoice gives them.
  slip.dashed();
  slip.paragraph(`${document.lines.length} ${document.lines.length === 1 ? 'item' : 'items'}`, slip.style(0.85, 600));
  slip.space(1.4);
  slip.row('Subtotal', formatMoney(document.subtotal), body, body);
  slip.space(0.45);
  slip.row('Discount', formatMoney(document.totalDiscount), body, body);
  slip.space(1.8);
  slip.bar('Invoice Total', `${cur} ${formatMoney(document.total)}`, slip.style(slip.paper.total, 800));
  slip.space(1.8);
  slip.row('Previous Balance', formatMoney(document.previousBalance), body, body);
  slip.space(0.45);
  slip.row('Payment Received', formatMoney(document.paidAmount), body, body);

  // What is left to pay, under a double rule, and the same figure in words.
  slip.space(1.4);
  slip.line(slip.y, 0.3);
  slip.line(slip.y + mm(0.6), 0.3);
  slip.space(0.9 + 1.1);
  const due = slip.style(slip.paper.due, 800);
  slip.row('Outstanding Balance', `${cur} ${formatMoney(document.balanceDue)}`, due, due, { bottom: true });
  slip.space(1);
  slip.paragraph(`Amount in Words: ${document.amountInWords} Only`, slip.style(0.85, 600));

  // The standing note, any note on this sale, the customer's signature, and thanks.
  if (business.note || document.notes) slip.dashed();
  const small = slip.style(0.8, 400, { align: 'center', leading: 1.4 });
  if (business.note) {
    if (URDU.test(business.note)) {
      slip.paragraph('Note:', { ...small, weight: 700 });
      slip.paragraph(business.note, small);
    } else {
      note(slip, business.note, small);
    }
  }
  if (document.notes) {
    if (business.note) slip.space(1);
    slip.paragraph(document.notes, small);
  }
  slip.space(slip.paper.sign);
  slip.line(slip.y, 0.25);
  slip.space(0.25 + 0.8);
  slip.paragraph('Received by', slip.style(0.85, 400, { align: 'center' }));
  slip.space(3.2);
  slip.paragraph('Thank you for always being with us.', slip.style(1, 700, { align: 'center' }));
}

/**
 * "Note:" in bold, running straight on into the note, each line centred. Wrapped here word by
 * word: pdfkit places the second style of a centred line as if it were a line of its own,
 * over the first.
 */
function note(slip: Slip, text: string, style: Style): void {
  const doc = slip.doc;
  const measure = (word: string, weight: Weight): number => {
    doc.font(face(weight)).fontSize(style.size);
    return doc.widthOfString(word, { features: ['tnum'] });
  };
  const space = measure(' ', 400);
  const words = [
    { text: 'Note:', weight: 700 as Weight },
    ...text.trim().split(/\s+/).map((word) => ({ text: word, weight: style.weight })),
  ].map((word) => ({ ...word, width: measure(word.text, word.weight) }));

  const lines: (typeof words)[] = [];
  let current: typeof words = [];
  let used = 0;
  for (const word of words) {
    const next = current.length > 0 ? used + space + word.width : word.width;
    if (current.length > 0 && next > slip.width) {
      lines.push(current);
      current = [word];
      used = word.width;
    } else {
      current.push(word);
      used = next;
    }
  }
  if (current.length > 0) lines.push(current);

  const leading = style.leading ?? LEADING;
  const lineGap = style.size * (leading - SORA_LINE);
  for (const line of lines) {
    if (slip.drawing) {
      const total = line.reduce((sum, word, at) => sum + word.width + (at > 0 ? space : 0), 0);
      let x = slip.left + (slip.width - total) / 2;
      line.forEach((word, at) => {
        if (at > 0) x += space;
        doc.font(face(word.weight)).fontSize(style.size).fillColor('#000000');
        doc.text(word.text, x, slip.y + lineGap / 2, { lineBreak: false, features: ['tnum'] });
        x += word.width;
      });
    }
    slip.y += style.size * leading;
  }
  slip.said.push(`Note: ${text}`);
}

function item(slip: Slip, line: InvoiceDocumentLine, indent: number, showSku: boolean): void {
  const top = slip.y;
  slip.put(String(line.index), slip.style(1, 700), slip.left, top, indent);
  slip.y += slip.put(line.productName, slip.style(1, 600), slip.left + indent, top, slip.width - indent);
  slip.row(
    `${formatQuantity(line.quantity)} ${line.unit} × ${formatMoney(line.unitPrice)}`,
    formatMoney(line.lineSubtotal),
    slip.style(1, 400),
    slip.style(1, 700),
    { indent },
  );
  if (toDecimal(line.discount).gt(0)) slip.paragraph(`less discount ${formatMoney(line.discount)}`, slip.style(0.9, 400), indent);
  if (showSku && line.sku) slip.paragraph(line.sku, slip.style(0.8, 400, { spacing: slip.em(0.8) * 0.02 }), indent);
}

// --- Rendering -----------------------------------------------------------------------------

export interface RenderedSlip {
  pdf: Buffer;
  /** The page, in millimetres: the roll's width, and the slip's length. */
  widthMm: number;
  heightMm: number;
  /** Every piece of text set, in order. */
  text: string[];
  filename: string;
}

/** The slip as a PDF the width of the roll and the length of its contents. */
export async function renderInvoiceSlip(document: InvoiceDocument, width: SlipWidth): Promise<RenderedSlip> {
  const paper = PAPER[width];
  const art: Art = { logo: await blackLogo(document.business.logo, paper), urdu: new Map() };

  // One document, so its fonts are read once. Measured before it has a page, then drawn on
  // a page cut to fit.
  const doc = new PDFDocument({
    autoFirstPage: false,
    margin: 0,
    info: { Title: `Invoice ${document.invoiceNumber}`, Author: document.business.name, Creator: 'Naimat Traders' },
  });
  for (const [weight, bytes] of await loadSora()) doc.registerFont(face(weight), bytes);

  const measure = new Slip(doc, paper, art, false);
  layout(measure, document, art);
  const height = measure.y + mm(BOTTOM);

  doc.addPage({ size: [mm(paper.width), height], margin: 0 });
  const slip = new Slip(doc, paper, art, true);
  layout(slip, document, art);

  return {
    pdf: await toBuffer(slip.doc),
    widthMm: paper.width,
    heightMm: (height * 25.4) / 72,
    text: slip.said,
    filename: document.filename.replace(/\.pdf$/, '-slip.pdf'),
  };
}
