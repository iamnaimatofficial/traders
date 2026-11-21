/**
 * The noise of SVG's feTurbulence filter, as the SVG 1.1 specification gives it, so a
 * picture's worn stamp has the very grain the design was made with.
 *
 * https://www.w3.org/TR/SVG11/filters.html#feTurbulenceElement
 *
 * The specification fixes everything: its own random numbers from the seed, the lattice
 * they shuffle, and the gradients at each lattice point. Browsers follow it to the letter,
 * so the same seed and frequency give the same texture here as in Chrome. Only fractal
 * noise, without tile stitching, is needed.
 *
 * Pure: no canvas, no clock.
 */

const BLOCK = 256;
const MASK = BLOCK - 1;
/** Added to every coordinate so that it is positive before it is cut to the lattice. */
const OFFSET = 4096;

/** The specification's random numbers: Park and Miller's minimal standard generator. */
const RAND_M = 2147483647;
const RAND_A = 16807;
const RAND_Q = 127773;
const RAND_R = 2836;

/** Fractal noise for one colour channel (0 to 3, red to alpha) at a point, from 0 to 1. */
export type Turbulence = (channel: number, x: number, y: number) => number;

export function fractalNoise(seed: number, baseFrequency: number, octaves: number): Turbulence {
  let state = Math.trunc(seed);
  if (state <= 0) state = -(state % (RAND_M - 1)) + 1;
  if (state > RAND_M - 1) state = RAND_M - 1;
  const random = (): number => {
    let next = RAND_A * (state % RAND_Q) - RAND_R * Math.trunc(state / RAND_Q);
    if (next <= 0) next += RAND_M;
    state = next;
    return next;
  };

  const lattice = new Int32Array(BLOCK);
  const gradients = [0, 1, 2, 3].map(() => new Float64Array(BLOCK * 2));
  for (const gradient of gradients) {
    for (let i = 0; i < BLOCK; i++) {
      lattice[i] = i;
      const x = ((random() % (BLOCK * 2)) - BLOCK) / BLOCK;
      const y = ((random() % (BLOCK * 2)) - BLOCK) / BLOCK;
      const length = Math.hypot(x, y) || 1;
      gradient[i * 2] = x / length;
      gradient[i * 2 + 1] = y / length;
    }
  }
  for (let i = BLOCK - 1; i > 0; i--) {
    const kept = lattice[i]!;
    const j = random() % BLOCK;
    lattice[i] = lattice[j]!;
    lattice[j] = kept;
  }

  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const lerp = (t: number, a: number, b: number): number => a + t * (b - a);

  const noise = (gradient: Float64Array, vx: number, vy: number): number => {
    const tx = vx + OFFSET;
    const ty = vy + OFFSET;
    const ix = Math.floor(tx);
    const iy = Math.floor(ty);
    const rx0 = tx - ix;
    const ry0 = ty - iy;
    const rx1 = rx0 - 1;
    const ry1 = ry0 - 1;
    const i = lattice[ix & MASK]!;
    const j = lattice[(ix + 1) & MASK]!;
    const b00 = lattice[(i + iy) & MASK]! * 2;
    const b10 = lattice[(j + iy) & MASK]! * 2;
    const b01 = lattice[(i + iy + 1) & MASK]! * 2;
    const b11 = lattice[(j + iy + 1) & MASK]! * 2;
    const sx = smooth(rx0);
    const a = lerp(sx, rx0 * gradient[b00]! + ry0 * gradient[b00 + 1]!, rx1 * gradient[b10]! + ry0 * gradient[b10 + 1]!);
    const b = lerp(sx, rx0 * gradient[b01]! + ry1 * gradient[b01 + 1]!, rx1 * gradient[b11]! + ry1 * gradient[b11 + 1]!);
    return lerp(smooth(ry0), a, b);
  };

  return (channel, x, y) => {
    const gradient = gradients[channel]!;
    let sum = 0;
    let ratio = 1;
    let vx = x * baseFrequency;
    let vy = y * baseFrequency;
    for (let octave = 0; octave < octaves; octave++) {
      sum += noise(gradient, vx, vy) / ratio;
      vx *= 2;
      vy *= 2;
      ratio *= 2;
    }
    return Math.min(1, Math.max(0, (sum + 1) / 2));
  };
}
