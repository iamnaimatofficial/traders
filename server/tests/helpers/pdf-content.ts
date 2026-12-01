import { inflateSync } from 'node:zlib';

/**
 * Reading a generated PDF back, for tests.
 *
 * Inflates every deflate stream and concatenates the drawing operators: the only honest way to
 * assert that something was *drawn* rather than merely that the file grew.
 */
export function contentStream(bytes: Buffer): string {
  const latin = bytes.toString('latin1');
  let ops = '';
  const marker = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(latin)) !== null) {
    const start = match.index + match[0].length;
    const end = latin.indexOf('endstream', start);
    try {
      ops += inflateSync(bytes.subarray(start, end)).toString('latin1');
    } catch {
      // Not a deflate stream (an embedded font or image); nothing to read here.
    }
  }
  return ops;
}

/** The hex runs of one show-text operator, decoded from the standard faces' WinAnsi bytes. */
function decodeRun(operands: string): string {
  return [...operands.matchAll(/<([0-9a-fA-F]*)>/g)].map((part) => Buffer.from(part[1] ?? '', 'hex').toString('latin1')).join('');
}

/**
 * Every string the page draws, in the order it was drawn.
 *
 * Documents set in the standard Helvetica faces write each run as the hex of its WinAnsi bytes —
 * unreadable with a plain string search, but decodable, which lets a test assert on the words a
 * reader sees rather than on a count of runs.
 */
export function printedText(bytes: Buffer): string {
  const runs: string[] = [];
  for (const show of contentStream(bytes).matchAll(/\[(.*?)\]\s*TJ/gs)) {
    const run = decodeRun(show[1] ?? '');
    if (run.trim()) runs.push(run);
  }
  return runs.join('\n');
}

/**
 * Every line of text with where it starts. `y` is in the PDF's own space, measured up from the
 * foot of the page, so a line lower on the page has the smaller `y`.
 */
export function placedText(bytes: Buffer): { text: string; x: number; y: number }[] {
  const runs: { text: string; x: number; y: number }[] = [];
  for (const block of contentStream(bytes).matchAll(/BT\s+1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm[\s\S]*?\[(.*?)\]\s*TJ\s+ET/g)) {
    const text = decodeRun(block[3] ?? '');
    if (text.trim()) runs.push({ text, x: Number(block[1]), y: Number(block[2]) });
  }
  return runs;
}

/**
 * How many images the pages draw: the logo, and any text set as a picture of itself. Counted by
 * the drawing operator rather than by the image objects, since a picture with transparency is
 * stored as two of those, the picture and its mask.
 */
export function drawnImages(bytes: Buffer): number {
  return (contentStream(bytes).match(/\/I\d+\s+Do\b/g) ?? []).length;
}
