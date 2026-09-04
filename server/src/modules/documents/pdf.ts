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
  /** Grid and box rules on the invoice: visible on a photocopy, unlike a hairline. */
  line: '#AEB2BF',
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
 *
 * The footer sits inside the bottom margin, below `page.maxY()`. pdfkit's line
 * wrapper treats any text that *starts* past that line as an overflow and
 * quietly calls `addPage()` — so before this guard existed every footer stamp
 * appended a blank page, and a one-page invoice printed as three. The bottom
 * margin is removed while the footer is written and restored afterwards, so the
 * wrapper sees room for the line and adds nothing.
 */
export function paginate(doc: Pdf, footerNote: string): void {
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const y = doc.page.height - PAGE.margin + 8;
    const half = contentWidth(doc) / 2;
    withoutBottomMargin(doc, () => {
      doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
      doc.text(footerNote, PAGE.margin, y, { width: half, lineBreak: false });
      doc.text(`Page ${index + 1} of ${range.count}`, PAGE.margin + half, y, {
        width: half,
        align: 'right',
        lineBreak: false,
      });
    });
  }
}

/**
 * Runs `draw` with the page's bottom margin removed.
 *
 * Any text placed inside the bottom margin must go through here; otherwise
 * pdfkit's overflow check appends a page for it. See `paginate`.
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
