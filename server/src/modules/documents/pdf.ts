import PDFDocument from 'pdfkit';
import { APP_NAME } from '../../config/brand.js';

/**
 * Shared PDF primitives.
 *
 * pdfkit is a streaming API, but an HTTP response wants a finished buffer with a
 * known length, and a report is small enough to hold in memory. Collecting here
 * keeps every renderer free of stream plumbing and, more importantly, means a
 * render that throws halfway produces a rejected promise rather than a truncated
 * download that looks like a valid file.
 */

export type Pdf = InstanceType<typeof PDFDocument>;

/**
 * Print-first document styling.
 *
 * The recovery challan proved that pure black text/rules and white bands survive
 * office printers, browser print pipelines and toner-saving modes more reliably
 * than light gray UI colours. Keep every printable PDF on the same baseline.
 */
export const PRINT = {
  black: '#000000',
  white: '#FFFFFF',
  tableRuleWidth: 1,
  outerRuleWidth: 1.15,
  footerRuleWidth: 0.8,
  footerReserve: 24,
} as const;

/** Semantic PDF palette, intentionally mapped to the print-safe baseline. */
export const INK = {
  text: PRINT.black,
  muted: PRINT.black,
  hairline: PRINT.black,
  line: PRINT.black,
  band: PRINT.white,
  /** Behind the notes: light enough that black text on it stays crisp in print. */
  panel: '#F3F5F7',
  /** Reserved for the cancelled watermark, the one place colour carries meaning. */
  warning: '#B03434',
} as const;

export const PAGE = {
  size: 'A4' as const,
  margin: 42,
  /** Usable width: A4 is 595.28pt wide. */
  width: 595.28 - 42 * 2,
};

export function createPdf(title: string, author: string, layout: 'portrait' | 'landscape' = 'portrait'): Pdf {
  return new PDFDocument({
    size: PAGE.size,
    layout,
    margin: PAGE.margin,
    bufferPages: true,
    info: { Title: title, Author: author, Creator: APP_NAME },
  });
}

/** Usable width of the current page — differs between portrait and landscape. */
export function contentWidth(doc: Pdf): number {
  return doc.page.width - PAGE.margin * 2;
}

export function toBuffer(doc: Pdf): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** A solid print-safe rule that remains visible after photocopying/scanning. */
export function rule(
  doc: Pdf,
  y: number,
  from = PAGE.margin,
  to = PAGE.margin + PAGE.width,
  width: number = PRINT.footerRuleWidth,
): void {
  doc.save().lineWidth(width).strokeColor(PRINT.black).moveTo(from, y).lineTo(to, y).stroke().restore();
}

/**
 * Stamps a print-safe footer on every buffered page.
 *
 * The footer is deliberately kept INSIDE PDFKit's printable content box. That
 * is the same rule used by the working recovery challan and avoids the classic
 * PDFKit failure where footer text written below the bottom limit silently adds
 * a footer-only page. A black rule and black text also stay crisp in print.
 */
export function paginate(doc: Pdf, footerNote: string): void {
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const pageNumberWidth = 58;
  const footerTextHeight = 9;

  for (let index = 0; index < totalPages; index += 1) {
    doc.switchToPage(range.start + index);

    const width = contentWidth(doc);
    const right = PAGE.margin + width;
    const bottomLimit = doc.page.height - PAGE.margin;
    const footerRuleY = bottomLimit - 17;
    const footerTextY = footerRuleY + 4;

    rule(doc, footerRuleY, PAGE.margin, right, PRINT.footerRuleWidth);

    doc.save();
    doc.font('Helvetica').fontSize(7.5).fillColor(PRINT.black);
    doc.text(footerNote, PAGE.margin, footerTextY, {
      width: width - pageNumberWidth - 8,
      height: footerTextHeight,
      align: 'left',
      lineBreak: false,
      ellipsis: true,
    });
    doc.text(`Page ${index + 1}/${totalPages}`, right - pageNumberWidth, footerTextY, {
      width: pageNumberWidth,
      height: footerTextHeight,
      align: 'right',
      lineBreak: false,
    });
    doc.restore();
  }
}

/**
 * Legacy guard for callers that intentionally write inside the bottom margin.
 *
 * New printable documents should prefer the shared `paginate` layout, which
 * keeps footer content inside the normal printable box and does not need this.
 */
export function withoutBottomMargin(doc: Pdf, draw: () => void): void {
  const bottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  try {
    draw();
  } finally {
    doc.page.margins.bottom = bottom;
  }
}

/**
 * A large diagonal word across every page — used for CANCELLED, so a reprint
 * of a voided invoice cannot be passed off as a valid one.
 */
export function watermark(doc: Pdf, label: string): void {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const centreX = doc.page.width / 2;
    const centreY = doc.page.height / 2;
    doc.save();
    doc.rotate(-32, { origin: [centreX, centreY] });
    doc.font('Helvetica-Bold').fontSize(88).fillColor(INK.warning).fillOpacity(0.14);
    // Wide enough that the rotated text cannot wrap, and it starts well inside
    // the page so the overflow check has no reason to add one.
    const width = doc.page.width * 1.5;
    doc.text(label, centreX - width / 2, centreY - 44, { width, align: 'center', lineBreak: false });
    doc.restore();
  }
}

/** Counts the pages of a finished PDF. Exposed for tests and diagnostics. */
export function countPages(bytes: Buffer): number {
  // Every page object carries `/Type /Page`; the negative look-ahead excludes
  // the `/Type /Pages` tree node.
  return (bytes.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
}

/** Draws an image, ignoring bytes pdfkit cannot decode. */
export function tryImage(doc: Pdf, image: Buffer, x: number, y: number, fit: [number, number]): boolean {
  try {
    doc.image(image, x, y, { fit });
    return true;
  } catch {
    // A logo that is not a PNG or JPEG — an SVG or a WebP, which pdfkit cannot
    // embed — must not stop an invoice from printing.
    return false;
  }
}

/**
 * Line-art icons, drawn as vector paths.
 *
 * pdfkit's built-in fonts are WinAnsi-encoded, so the obvious approach — a `☎`
 * or `📍` character in the text — cannot render: those code points are not in
 * the encoding, and the glyph would be dropped or mangled. Embedding an icon
 * font to draw two marks would add a binary asset and a licence to the build.
 *
 * The paths are authored on a 24×24 grid, the usual icon viewbox, and scaled at
 * draw time, so they stay crisp at any size and in print.
 */
export const ICON = {
  /** Map pin. Filled even-odd so the centre reads as a hole, not a dot. */
  pin: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z M12 11.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  /** Handset, in the orientation every phone icon uses. */
  phone:
    'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
} as const;

/**
 * Draws one icon with its top-left corner at (`x`, `y`), scaled to `size`.
 *
 * The transform is saved and restored around the path so the caller's cursor and
 * coordinate space are untouched — an icon must never move the text after it.
 */
export function drawIcon(doc: Pdf, path: string, x: number, y: number, size: number, color: string): void {
  doc.save();
  doc.translate(x, y).scale(size / 24);
  // Even-odd so a path with an inner contour (the pin) shows through.
  doc.path(path).fill(color, 'even-odd');
  doc.restore();
}
