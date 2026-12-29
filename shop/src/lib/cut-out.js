import sharp from 'sharp';

const LARGEST = 480;
/** So much of the photo's edge must be plain and light before anything is cut: a table or a pack that fills the photo is left alone. */
const PLAIN_EDGE = 0.9;
const LIGHT = 214;
const GREY = 14;

/** A pack or a bottle nearly fills the outline drawn around it. One that fills less lost a white part of itself. */
const SOLID = 0.8;

/** How much of its outline is there: of the smallest shape without dents that holds everything. */
function solidity(outside, width, height) {
  const ends = [];
  let kept = 0;
  for (let y = 0; y < height; y += 1) {
    const row = outside.subarray(y * width, (y + 1) * width);
    const first = row.indexOf(0);
    if (first < 0) continue;
    ends.push([first, y], [row.lastIndexOf(0) + 1, y]);
    for (const out of row) kept += 1 - out;
  }
  const turns = ([ax, ay], [bx, by], [cx, cy]) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const side = (points) => {
    const line = [];
    for (const point of points) {
      while (line.length > 1 && turns(line.at(-2), line.at(-1), point) <= 0) line.pop();
      line.push(point);
    }
    return line.slice(0, -1);
  };
  const byPlace = ends.sort(([ax, ay], [bx, by]) => ax - bx || ay - by);
  const hull = [...side(byPlace), ...side(byPlace.toReversed())];
  const area = hull.reduce((sum, [x, y], at) => sum + x * hull[(at + 1) % hull.length][1] - y * hull[(at + 1) % hull.length][0], 0) / 2;
  return area > 0 ? kept / area : 0;
}

/**
 * Takes away the plain white around a pack, so it can stand on a coloured banner.
 * Only white that is joined to the edge goes: white on the pack itself stays.
 */
export async function cutOut(photo) {
  const small = sharp(photo).rotate().resize({ width: LARGEST, height: LARGEST, fit: 'inside', withoutEnlargement: true });
  const { data, info } = await small.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const raw = { width, height, channels: 4 };
  const whole = () => sharp(data, { raw }).webp({ quality: 84 }).toBuffer();

  const count = width * height;
  const isPlain = (at) => {
    const [red, green, blue, alpha] = data.subarray(at * 4, at * 4 + 4);
    const darkest = Math.min(red, green, blue);
    return alpha < 8 || (darkest > LIGHT && Math.max(red, green, blue) - darkest < GREY);
  };
  const edge = [];
  for (let x = 0; x < width; x += 1) edge.push(x, count - width + x);
  for (let y = 0; y < height; y += 1) edge.push(y * width, y * width + width - 1);
  const plainEdge = edge.filter(isPlain);
  if (plainEdge.length < edge.length * PLAIN_EDGE) return whole();

  const outside = new Uint8Array(count);
  const next = [];
  let cleared = 0;
  const visit = (at) => {
    if (outside[at] || !isPlain(at)) return;
    outside[at] = 1;
    cleared += 1;
    next.push(at);
  };
  plainEdge.forEach(visit);
  while (next.length) {
    const at = next.pop();
    const x = at % width;
    if (x > 0) visit(at - 1);
    if (x < width - 1) visit(at + 1);
    if (at >= width) visit(at - width);
    if (at < count - width) visit(at + width);
  }
  if (cleared === count || solidity(outside, width, height) < SOLID) return whole();

  // Softened inwards, so no light line is left around the pack.
  const mask = await sharp(Buffer.from(outside.map((out) => (out ? 0 : 255))), { raw: { width, height, channels: 1 } }).blur(1.1).extractChannel(0).raw().toBuffer();
  for (let at = 0; at < count; at += 1) data[at * 4 + 3] = outside[at] ? 0 : Math.min(data[at * 4 + 3], Math.max(0, Math.min(255, (mask[at] - 110) * 1.9)));
  const free = await sharp(data, { raw }).png().toBuffer();
  return sharp(free).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 12 }).webp({ quality: 84 }).toBuffer();
}
