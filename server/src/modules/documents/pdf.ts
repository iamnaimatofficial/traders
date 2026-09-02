import PDFDocument from 'pdfkit';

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

/** The palette. Matches the app: near-white ground, deep navy ink. */
export const INK = {
  text: '#131624',
  muted: '#5A6072',
  hairline: '#D8DAE2',
  band: '#F1F2F6',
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
    info: { Title: title, Author: author, Creator: 'Naimat Traders' },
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

/** A 0.5pt rule. Solid and light: a dotted grid competes with the figures. */
export function rule(doc: Pdf, y: number, from = PAGE.margin, to = PAGE.margin + PAGE.width): void {
  doc.save().lineWidth(0.5).strokeColor(INK.hairline).moveTo(from, y).lineTo(to, y).stroke().restore();
}

/**
 * Stamps "Page n of m" on every page.
 *
 * Called once at the end, when the total is finally known — pdfkit's buffered
 * pages exist precisely so the count does not have to be predicted up front.
 */
export function paginate(doc: Pdf, footerNote: string): void {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const y = doc.page.height - PAGE.margin + 8;
    const half = contentWidth(doc) / 2;
    doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
    doc.text(footerNote, PAGE.margin, y, { width: half, lineBreak: false });
    doc.text(`Page ${index + 1} of ${range.count}`, PAGE.margin + half, y, {
      width: half,
      align: 'right',
      lineBreak: false,
    });
  }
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
