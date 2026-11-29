// SPDX-License-Identifier: MPL-2.0
//
//  Wick's hair: the lighter inner flame on top of his head.
//
//  It is animated the way effects animators draw fire, not as a shape that
//  sways. Four tongues each live through their own cycle (the two middle
//  ones are the tallest, so his "part" keeps jumping between them):
//
//    1. Grow. The tongue stretches up out of the crown, fast then easing.
//    2. Lick. A wave runs up the tongue from base to tip, so the tip lags
//       the base and the tongue bends in an S, never as one stiff piece.
//    3. Pinch off. At full height the top of the tongue snaps free as a
//       small wisp; the stem recoils down.
//    4. Rise and burn out. The wisp keeps rising, thins and vanishes.
//
//  Each tongue has its own cycle length, and every cycle picks a new height,
//  lean and place from a seeded random number, so the four never fall into
//  a pattern you can spot and the tallest tongue (where his "part" falls) is
//  always moving. Hotter moods run the cycles faster, taller and wilder.
//
//  The shapes are distance fields melted together (body, four stems, four
//  wisps) and the outline is traced where the field crosses zero, so tongues
//  can merge, split and break apart for real. The trace uses a fixed grid,
//  so it never jitters. KeeperHair.swift is a line-for-line port.
//

export interface HairStyle { speed: number; reach: number; bend: number; wisp: number }

/** Calm to wild, by mood. Every mood burns like real fire; hotter is faster,
 *  taller, wilder. */
export const HAIR_STYLE: Record<string, HairStyle> = {
  // Real fire is fast, so even calm Wick burns briskly (the old "hot").
  idle: { speed: 1.05, reach: 1.0, bend: 1.08, wisp: 1.0 },
  freezing: { speed: 0.85, reach: 0.92, bend: 0.9, wisp: 0.9 },
  unamused: { speed: 0.85, reach: 0.92, bend: 0.9, wisp: 0.9 },
  cold: { speed: 0.95, reach: 0.96, bend: 1.0, wisp: 0.95 },
  cool: { speed: 1.02, reach: 0.98, bend: 1.05, wisp: 0.98 },
  warm: { speed: 1.15, reach: 1.02, bend: 1.15, wisp: 1.04 },
  hot: { speed: 1.45, reach: 1.08, bend: 1.4, wisp: 1.15 },
  boiling: { speed: 1.9, reach: 1.15, bend: 1.7, wisp: 1.3 },
  celebrating: { speed: 1.9, reach: 1.15, bend: 1.7, wisp: 1.3 },
};

/** The four tongues: home column, base half width, cycle length (seconds
 *  at speed 1), cycle offset, seed, and short and tall lengths. */
export const HAIR_TONGUES = [
  { x: 45.5, w: 7.4, period: 1.93, offset: 0.0, seed: 11, short: 12, tall: 26 },
  { x: 55, w: 8.6, period: 1.49, offset: 0.37, seed: 23, short: 17, tall: 35 },
  { x: 65, w: 8.4, period: 1.71, offset: 0.62, seed: 31, short: 16, tall: 34 },
  { x: 74.5, w: 7, period: 2.23, offset: 0.84, seed: 37, short: 11, tall: 24 },
] as const;

/** The body the tongues grow out of: a circle sitting on Wick's feet. */
const BODY = { x: 60, y: 96, r: 20 };
/** Where every stem starts, at the top of the body. */
const STEM_BASE_Y = 74;
/** Nothing rises above this line: it keeps the fire inside Wick's outline
 *  (his outer flame dips to y 24 between its two tips). */
const CEILING_Y = 34;
/** The tallest a stem may get, leaving room above it for wisps to rise. */
const MAX_LENGTH = STEM_BASE_Y - CEILING_Y - 9;
/** How far a wisp rises before it is gone. */
const WISP_RISE = 14;
/** Melt widths: stems melt into the body softly, wisps only a little, so
 *  you see the neck stretch and break. */
const MELT_STEM = 8;
const MELT_WISP = 4;

/** The tracing grid, in viewBox units. Everything fits inside it. */
export const HAIR_GRID = { x0: 28, y0: 26, x1: 92, y1: 119, step: 1.25 };

/** A seeded random number in 0..1 (the same on web and iOS). */
export function hairRandom(n: number, seed: number): number {
  const v = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const easeOut = (v: number): number => 1 - (1 - v) * (1 - v);
const smooth = (v: number): number => v * v * (3 - 2 * v);

/** Polynomial smooth minimum: melts two shapes together over `k` units. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export interface HairTongue {
  /** Stem: base column, length, half width, wave settings. */
  x: number; length: number; w: number;
  bend: number; wavePhase: number; lean: number;
  /** Wisp: centre, radius (0 when there is none). */
  wx: number; wy: number; wr: number;
}

/** Each tongue's state at time `t`. `flicker` (0..1) leans the whole crown. */
export function hairTongues(t: number, mood: string, flicker = 0.5, reduceMotion = false): HairTongue[] {
  const st = HAIR_STYLE[mood] ?? HAIR_STYLE.idle!;
  const lean = (flicker - 0.5) * 7;
  return HAIR_TONGUES.map((g) => {
    if (reduceMotion) {
      return { x: g.x, length: (g.short + g.tall * st.reach) / 2, w: g.w, bend: 0, wavePhase: 0, lean: 0, wx: 0, wy: 0, wr: 0 };
    }
    const cyc = (t * st.speed) / g.period + g.offset;
    const n = Math.floor(cyc), s = cyc - n;
    // This cycle's own height, cut point and column, picked at random.
    const tall = g.tall * st.reach * (0.78 + 0.4 * hairRandom(n, g.seed));
    const cut = 0.6 + 0.14 * hairRandom(n, g.seed + 1);
    const col = (k: number): number => g.x + (hairRandom(k, g.seed + 2) - 0.5) * 5;
    const x = col(n) + (col(n + 1) - col(n)) * smooth(s);
    // Grow, then snap back after the tip pinches off.
    let length: number;
    if (s < cut) length = g.short + (tall - g.short) * easeOut(s / cut);
    else length = g.short + (tall - g.short) * (1 - smooth(clamp01((s - cut) / 0.14)));
    // A small fast boil on top, so a held pose still lives.
    // It flickers harder the hotter he is.
    length *= 1 + st.speed * (0.03 * Math.sin(2 * Math.PI * 7.3 * t + g.seed) + 0.022 * Math.sin(2 * Math.PI * 11.9 * t + g.seed * 2));
    length = Math.min(length, MAX_LENGTH);
    const bend = (3 + 2 * hairRandom(n, g.seed + 3)) * st.bend;
    const wavePhase = 2 * Math.PI * (t * st.speed * 1.25) + g.seed;
    // The wisp: born at the tip when it pinches off, then rises and burns out.
    let wx = 0, wy = 0, wr = 0;
    if (s >= cut) {
      const u = (s - cut) / (1 - cut);
      // The wisp is the tongue's top: a small flame 3.2 radii tall whose
      // point starts just under the stem's tip. It rises to the ceiling at
      // most, shrinking as it goes.
      const r0 = g.w * 0.5, tipY = STEM_BASE_Y - Math.min(tall, MAX_LENGTH);
      const born = tipY + r0 * 3.2 * 0.8;
      const rise = Math.max(0, Math.min(WISP_RISE * st.wisp, born - r0 * 3.2 - CEILING_Y));
      wr = r0 * Math.pow(1 - u, 0.8);
      wx = x + centreOffset(0.86, bend, wavePhase, lean) + (hairRandom(n, g.seed + 4) - 0.5) * 4 * u;
      wy = born - rise * easeOut(u);
    }
    return { x, length, w: g.w, bend, wavePhase, lean, wx, wy, wr };
  });
}

/** The stem's centre line: a wave travelling up from base to tip. q is 0 at
 *  the base and 1 at the tip; the tip swings the most. */
function centreOffset(q: number, bend: number, wavePhase: number, lean: number): number {
  return bend * Math.pow(q, 1.3) * Math.sin(2 * Math.PI * 0.8 * q - wavePhase) + lean * q;
}

/** Signed distance (negative inside) from a point to a tongue shape: a
 *  round foot at (bx, by), full sides tapering to a point `length` above
 *  it, its centre line bent by the travelling wave. */
function tongueDistance(px: number, py: number, bx: number, by: number, length: number, w: number,
  bend: number, wavePhase: number, lean: number): number {
  const q = (by - py) / length;
  if (q <= 0) return Math.hypot(px - bx, py - by) - w;
  if (q >= 1) return Math.hypot(px - (bx + centreOffset(1, bend, wavePhase, lean)), py - (by - length));
  const r = w * Math.pow(1 - q, 0.6);
  return (Math.abs(px - (bx + centreOffset(q, bend, wavePhase, lean))) - r) * 0.9;
}

function stemDistance(g: HairTongue, px: number, py: number): number {
  return tongueDistance(px, py, g.x, STEM_BASE_Y, g.length, g.w, g.bend, g.wavePhase, g.lean);
}

/** A wisp is a small flame of its own: the same tongue shape, short. */
function wispDistance(g: HairTongue, px: number, py: number): number {
  if (g.wr <= 0.05) return 1e3;
  return tongueDistance(px, py, g.wx, g.wy, g.wr * 3.2, g.wr, g.bend * 0.25, g.wavePhase, 0);
}

/** The whole hair as one distance field. */
export function hairField(tongues: HairTongue[], px: number, py: number): number {
  let d = Math.hypot(px - BODY.x, py - BODY.y) - BODY.r;
  for (const g of tongues) d = smin(d, stemDistance(g, px, py), MELT_STEM);
  for (const g of tongues) d = smin(d, wispDistance(g, px, py), MELT_WISP);
  return d;
}

/** Trace where the field crosses zero (marching squares) into closed loops. */
export function hairLoops(t: number, mood: string, flicker = 0.5, reduceMotion = false): { x: number; y: number }[][] {
  const tongues = hairTongues(t, mood, flicker, reduceMotion);
  const G = HAIR_GRID;
  const cols = Math.round((G.x1 - G.x0) / G.step), rows = Math.round((G.y1 - G.y0) / G.step);
  const val: number[] = new Array((cols + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) val[j * (cols + 1) + i] = hairField(tongues, G.x0 + i * G.step, G.y0 + j * G.step);
  }
  const at = (i: number, j: number): number => val[j * (cols + 1) + i]!;
  // Crossing points live on grid edges. Horizontal edge (i,j)->(i+1,j) has
  // id 2*(j*(cols+1)+i); vertical edge (i,j)->(i,j+1) has id 2*(...)+1.
  const point = new Map<number, { x: number; y: number }>();
  const edgePoint = (i: number, j: number, horizontal: boolean): number => {
    const id = 2 * (j * (cols + 1) + i) + (horizontal ? 0 : 1);
    if (!point.has(id)) {
      const a = at(i, j), b = horizontal ? at(i + 1, j) : at(i, j + 1);
      const f = a / (a - b);
      point.set(id, horizontal
        ? { x: G.x0 + (i + f) * G.step, y: G.y0 + j * G.step }
        : { x: G.x0 + i * G.step, y: G.y0 + (j + f) * G.step });
    }
    return id;
  };
  const next = new Map<number, number>();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      const k = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0);
      if (k === 0 || k === 15) continue;
      const top = (): number => edgePoint(i, j, true), right = (): number => edgePoint(i + 1, j, false);
      const bottom = (): number => edgePoint(i, j + 1, true), left = (): number => edgePoint(i, j, false);
      // Every segment keeps the inside on the same side, so neighbouring
      // cells always join up and each loop closes.
      const seg = (from: number, to: number): void => { next.set(from, to); };
      switch (k) {
        case 1: seg(top(), left()); break;
        case 2: seg(right(), top()); break;
        case 3: seg(right(), left()); break;
        case 4: seg(bottom(), right()); break;
        case 5: if ((a + b + c + d) / 4 < 0) { seg(bottom(), left()); seg(top(), right()); } else { seg(top(), left()); seg(bottom(), right()); } break;
        case 6: seg(bottom(), top()); break;
        case 7: seg(bottom(), left()); break;
        case 8: seg(left(), bottom()); break;
        case 9: seg(top(), bottom()); break;
        case 10: if ((a + b + c + d) / 4 < 0) { seg(left(), top()); seg(right(), bottom()); } else { seg(right(), top()); seg(left(), bottom()); } break;
        case 11: seg(right(), bottom()); break;
        case 12: seg(left(), right()); break;
        case 13: seg(top(), right()); break;
        case 14: seg(left(), top()); break;
      }
    }
  }
  const loops: { x: number; y: number }[][] = [];
  const used = new Set<number>();
  for (const start of next.keys()) {
    if (used.has(start)) continue;
    const loop: { x: number; y: number }[] = [];
    let id: number | undefined = start;
    while (id !== undefined && !used.has(id)) {
      used.add(id);
      loop.push(point.get(id)!);
      id = next.get(id);
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/** The hair as SVG path text: every loop smoothed into curves (Catmull-Rom).
 *  Fill with the even-odd rule. */
export function hairPath(t: number, mood: string, flicker = 0.5, reduceMotion = false): string {
  const f = (v: number): string => (Math.round(v * 10) / 10).toString();
  let d = "";
  for (const p of hairLoops(t, mood, flicker, reduceMotion)) {
    const n = p.length;
    d += `M${f(p[0]!.x)} ${f(p[0]!.y)}`;
    for (let i = 0; i < n; i++) {
      const p0 = p[(i - 1 + n) % n]!, p1 = p[i]!, p2 = p[(i + 1) % n]!, p3 = p[(i + 2) % n]!;
      d += `C${f(p1.x + (p2.x - p0.x) / 6)} ${f(p1.y + (p2.y - p0.y) / 6)} ${f(p2.x - (p3.x - p1.x) / 6)} ${f(p2.y - (p3.y - p1.y) / 6)} ${f(p2.x)} ${f(p2.y)}`;
    }
    d += "Z";
  }
  return d;
}
