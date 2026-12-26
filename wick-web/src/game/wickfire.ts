// SPDX-License-Identifier: MPL-2.0
//
//  Wick's fire: one engine for both of his flames, the outer flame (his body
//  and licks) and the lighter inner flame (his hair). KeeperHair.swift is a
//  line-for-line port; keep the two in step.
//
//  Fire is animated the way effects animators draw it, not as a shape that
//  sways. Every tongue lives through its own cycle:
//
//    1. Grow. The tongue stretches up, fast then easing.
//    2. Lick. A wave runs up the tongue from base to tip, so the tip lags
//       the base and the tongue bends in an S, never as one stiff piece.
//    3. Pinch off. At full height the top of the tongue snaps free as a
//       wisp; the stem recoils down.
//    4. Rise and burn out. The wisp keeps rising, thins and vanishes.
//
//  Each tongue has its own cycle length, and every cycle picks a new height,
//  cut point and place from a seeded random number, so the tongues never
//  fall into a pattern you can spot. Mood sets how fast and wild it burns.
//
//  The shapes are distance fields melted together (a body, the stems, the
//  wisps) and the outline is traced where the field crosses zero (marching
//  squares), so tongues really merge, split and break apart. Fill even-odd.
//
//  A rig says what one flame is made of. FIRE_HAIR is his hair, FIRE_OUTER
//  his body; they share every line of motion code below.
//

export interface FireStyle { speed: number; reach: number; bend: number; wisp: number }

/** Calm to wild, by mood. Every mood burns like real fire; hotter is faster,
 *  taller, wilder. */
export const FIRE_STYLE: Record<string, FireStyle> = {
  // Heat shows in his shape: compact and lazy when calm, a tall blaze when hot.
  idle: { speed: 0.8, reach: 1.0, bend: 0.9, wisp: 1.0 },
  freezing: { speed: 0.65, reach: 0.9, bend: 0.7, wisp: 0.8 },
  unamused: { speed: 0.65, reach: 0.9, bend: 0.7, wisp: 0.8 },
  cold: { speed: 0.75, reach: 0.95, bend: 0.8, wisp: 0.9 },
  cool: { speed: 0.9, reach: 1.02, bend: 1.0, wisp: 1.05 },
  warm: { speed: 1.15, reach: 1.08, bend: 1.2, wisp: 1.15 },
  hot: { speed: 1.5, reach: 1.18, bend: 1.5, wisp: 1.3 },
  boiling: { speed: 2.1, reach: 1.36, bend: 1.9, wisp: 1.6 },
  celebrating: { speed: 2.1, reach: 1.36, bend: 1.9, wisp: 1.6 },
};

/** One tongue: home column `x`, foot height `baseY`, base half width `w`,
 *  cycle length (seconds at speed 1), cycle offset, seed, short and tall
 *  lengths, a resting `curl` (tip offset, + is right) and how far its
 *  column `wander`s from cycle to cycle. */
export interface FireTongueSpec {
  x: number; baseY: number; w: number; period: number; offset: number; seed: number;
  short: number; tall: number; curl: number; wander: number;
}

export interface FireRig {
  tongues: readonly FireTongueSpec[];
  /** The body the tongues grow out of: an ellipse. */
  body: { x: number; y: number; rx: number; ry: number };
  /** Nothing rises above this line. */
  ceilingY: number;
  /** The tallest a stem may get. */
  maxLength: number;
  /** How far a wisp rises, and its radius as a share of its tongue's width. */
  wispRise: number; wispSize: number;
  /** How much the travelling wave bends the tongues, and how far the
   *  motion's flicker leans them. */
  bendScale: number; leanScale: number;
  /** Melt widths: stems into the body, wisps into the rest. */
  meltStem: number; meltWisp: number;
  /** How a tongue narrows: higher is a sharper, slimmer tip. */
  taper: number;
  /** The tracing grid, in viewBox units. Everything fits inside it. */
  grid: { x0: number; y0: number; x1: number; y1: number; step: number };
}

/** His hair: four tongues on a small round crown, kept inside his body. */
export const FIRE_HAIR: FireRig = {
  tongues: [
    { x: 45.5, baseY: 74, w: 7.4, period: 1.93, offset: 0.0, seed: 11, short: 17, tall: 37, curl: 0, wander: 5 },
    { x: 55, baseY: 74, w: 8.6, period: 1.49, offset: 0.37, seed: 23, short: 24, tall: 50, curl: 0, wander: 5 },
    { x: 65, baseY: 74, w: 8.4, period: 1.71, offset: 0.62, seed: 31, short: 23, tall: 48, curl: 0, wander: 5 },
    { x: 74.5, baseY: 74, w: 7, period: 2.23, offset: 0.84, seed: 37, short: 16, tall: 35, curl: 0, wander: 5 },
  ],
  body: { x: 60, y: 93, rx: 28, ry: 25 },
  // Long hair: it reaches well up into his licks. It is drawn clipped to his
  // outer flame, so it never pokes out.
  ceilingY: 16,
  maxLength: 74 - 16 - 8,
  wispRise: 14, wispSize: 0.5,
  bendScale: 1, leanScale: 7,
  meltStem: 12, meltWisp: 2, taper: 0.8,
  grid: { x0: 28, y0: 8, x1: 92, y1: 119, step: 1.25 },
};

/** His body: the big lick on the left, a shorter one on the right, a small
 *  tongue in the valley between them and a soft swell on his left shoulder. */
export const FIRE_OUTER: FireRig = {
  tongues: [
    { x: 46, baseY: 62, w: 25, period: 1.8, offset: 0.0, seed: 51, short: 62, tall: 86, curl: 9, wander: 4 },
    { x: 80, baseY: 60, w: 18, period: 1.4, offset: 0.4, seed: 63, short: 40, tall: 60, curl: 5, wander: 4 },
    { x: 64, baseY: 56, w: 12, period: 1.25, offset: 0.7, seed: 71, short: 28, tall: 50, curl: 3, wander: 5 },
    { x: 28, baseY: 72, w: 14, period: 1.6, offset: 0.2, seed: 83, short: 20, tall: 30, curl: 0, wander: 2 },
  ],
  body: { x: 60, y: 84, rx: 43, ry: 40 },
  ceilingY: -86,
  maxLength: 128,
  wispRise: 26, wispSize: 0.26,
  bendScale: 1.6, leanScale: 9,
  meltStem: 14, meltWisp: 2, taper: 0.85,
  grid: { x0: 0, y0: -90, x1: 120, y1: 128, step: 1.5 },
};

/** A seeded random number in 0..1 (the same on web and iOS). */
export function fireRandom(n: number, seed: number): number {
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

export interface FireTongue {
  /** Stem: column, foot height, length, half width, wave settings. */
  x: number; baseY: number; length: number; w: number;
  bend: number; wavePhase: number; lean: number; curl: number;
  /** Wisp: centre, radius (0 when there is none). */
  wx: number; wy: number; wr: number;
}

/** A face's reaction on the big lick: lean `dx`, stretch up by `-dy`. */
export interface FireTip { dx: number; dy: number }

/** Each tongue's state at time `t`. `flicker` (0..1) leans the whole flame;
 *  `tip` reacts on the first tongue. */
export function fireTongues(rig: FireRig, t: number, mood: string, flicker = 0.5, reduceMotion = false,
  tip: FireTip = { dx: 0, dy: 0 }): FireTongue[] {
  const st = FIRE_STYLE[mood] ?? FIRE_STYLE.idle!;
  const lean = (flicker - 0.5) * rig.leanScale;
  return rig.tongues.map((g, k) => {
    const tipLean = k === 0 ? tip.dx : 0, tipStretch = k === 0 ? -tip.dy : 0;
    if (reduceMotion) {
      return {
        x: g.x, baseY: g.baseY, length: Math.min((g.short + g.tall * st.reach) / 2, rig.maxLength) + tipStretch,
        w: g.w, bend: 0, wavePhase: 0, lean: tipLean, curl: g.curl, wx: 0, wy: 0, wr: 0,
      };
    }
    const cyc = (t * st.speed) / g.period + g.offset;
    const n = Math.floor(cyc), s = cyc - n;
    // This cycle's own height, cut point and column, picked at random.
    const tall = g.tall * st.reach * (0.78 + 0.4 * fireRandom(n, g.seed));
    const cut = 0.6 + 0.14 * fireRandom(n, g.seed + 1);
    const col = (c: number): number => g.x + (fireRandom(c, g.seed + 2) - 0.5) * g.wander;
    const x = col(n) + (col(n + 1) - col(n)) * smooth(s);
    // Grow, then snap back after the tip pinches off.
    let length: number;
    if (s < cut) length = g.short + (tall - g.short) * easeOut(s / cut);
    else length = g.short + (tall - g.short) * (1 - smooth(clamp01((s - cut) / 0.14)));
    // A small fast boil on top, harder the hotter he is.
    length *= 1 + st.speed * (0.03 * Math.sin(2 * Math.PI * 7.3 * t + g.seed) + 0.022 * Math.sin(2 * Math.PI * 11.9 * t + g.seed * 2));
    length = Math.min(length, rig.maxLength) + tipStretch;
    const bend = (3 + 2 * fireRandom(n, g.seed + 3)) * st.bend * rig.bendScale;
    const wavePhase = 2 * Math.PI * (t * st.speed * 1.25) + g.seed;
    const tongueLean = lean + tipLean;
    // The wisp: the tongue's top, a small flame 3.2 radii tall whose point
    // starts just under the stem's tip. It rises to the ceiling at most,
    // shrinking as it goes.
    let wx = 0, wy = 0, wr = 0;
    if (s >= cut) {
      const u = (s - cut) / (1 - cut);
      const r0 = g.w * rig.wispSize, tipY = g.baseY - Math.min(tall, rig.maxLength);
      const born = tipY + r0 * 3.2 * 0.8;
      const rise = Math.max(0, Math.min(rig.wispRise * st.wisp, born - r0 * 3.2 - rig.ceilingY));
      // It swells in as the stem recoils, so the tip stays sharp.
      wr = r0 * Math.pow(1 - u, 0.8) * Math.min(1, u / 0.18);
      wx = x + centreOffset(0.86, bend, wavePhase, tongueLean, g.curl) + (fireRandom(n, g.seed + 4) - 0.5) * 4 * u;
      wy = born - rise * easeOut(u);
    }
    return { x, baseY: g.baseY, length, w: g.w, bend, wavePhase, lean: tongueLean, curl: g.curl, wx, wy, wr };
  });
}

/** The stem's centre line: a wave travelling up from base to tip, plus the
 *  lean and resting curl. q is 0 at the base and 1 at the tip. */
function centreOffset(q: number, bend: number, wavePhase: number, lean: number, curl: number): number {
  return bend * Math.pow(q, 1.3) * Math.sin(2 * Math.PI * 0.8 * q - wavePhase) + lean * q + curl * q * q;
}

/** One tongue cut by the horizontal line y = `py`. Everything but px is the
 *  same along a row, so this is worked out once per row, not per point. The
 *  tongue has a round foot at (bx, by) and full sides tapering to a point
 *  `length` above it, its centre line bent by the travelling wave. */
interface FireSlice { cx: number; r: number; dy: number; side: boolean; k: number }

function slice(py: number, bx: number, by: number, length: number, w: number,
  bend: number, wavePhase: number, lean: number, curl: number, taper: number, k: number): FireSlice {
  const q = (by - py) / length;
  if (q <= 0) return { cx: bx, r: w, dy: py - by, side: false, k };
  if (q >= 1) return { cx: bx + centreOffset(1, bend, wavePhase, lean, curl), r: 0, dy: py - (by - length), side: false, k };
  return { cx: bx + centreOffset(q, bend, wavePhase, lean, curl), r: w * Math.pow(1 - q, taper), dy: 0, side: true, k };
}

/** Every stem, then every wisp, cut by one row. */
function fireRow(rig: FireRig, tongues: FireTongue[], py: number): FireSlice[] {
  const row = tongues.map((g) =>
    slice(py, g.x, g.baseY, g.length, g.w, g.bend, g.wavePhase, g.lean, g.curl, rig.taper, rig.meltStem));
  for (const g of tongues) {
    if (g.wr > 0.05) row.push(slice(py, g.wx, g.wy, g.wr * 3.2, g.wr, g.bend * 0.25, g.wavePhase, 0, 0, rig.taper, rig.meltWisp));
  }
  return row;
}

/** The whole flame as one distance field (negative inside), along a row. */
function fireField(rig: FireRig, row: FireSlice[], px: number, py: number): number {
  const B = rig.body;
  const ex = (px - B.x) / B.rx, ey = (py - B.y) / B.ry;
  let d = (Math.sqrt(ex * ex + ey * ey) - 1) * Math.min(B.rx, B.ry);
  for (const c of row) {
    const dx = px - c.cx;
    d = smin(d, c.side ? (Math.abs(dx) - c.r) * 0.9 : Math.sqrt(dx * dx + c.dy * c.dy) - c.r, c.k);
  }
  return d;
}

/** Trace where the field crosses zero (marching squares) into closed loops. */
export function fireLoops(rig: FireRig, t: number, mood: string, flicker = 0.5, reduceMotion = false,
  tip: FireTip = { dx: 0, dy: 0 }): { x: number; y: number }[][] {
  const tongues = fireTongues(rig, t, mood, flicker, reduceMotion, tip);
  const G = rig.grid;
  const cols = Math.round((G.x1 - G.x0) / G.step), rows = Math.round((G.y1 - G.y0) / G.step);
  const val: number[] = new Array((cols + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    const py = G.y0 + j * G.step, row = fireRow(rig, tongues, py);
    for (let i = 0; i <= cols; i++) val[j * (cols + 1) + i] = fireField(rig, row, G.x0 + i * G.step, py);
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
      const centre = (a + b + c + d) / 4;
      switch (k) {
        case 1: seg(top(), left()); break;
        case 2: seg(right(), top()); break;
        case 3: seg(right(), left()); break;
        case 4: seg(bottom(), right()); break;
        case 5: if (centre < 0) { seg(bottom(), left()); seg(top(), right()); } else { seg(top(), left()); seg(bottom(), right()); } break;
        case 6: seg(bottom(), top()); break;
        case 7: seg(bottom(), left()); break;
        case 8: seg(left(), bottom()); break;
        case 9: seg(top(), bottom()); break;
        case 10: if (centre < 0) { seg(left(), top()); seg(right(), bottom()); } else { seg(right(), top()); seg(left(), bottom()); } break;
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
  // Drop holes: a gap the licks close over reads as a dark spot, not fire.
  // Every outline winds one way and every hole the other, so keep the loops
  // that wind like the biggest one.
  const area = (p: { x: number; y: number }[]): number => {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[i]!, r = p[(i + 1) % p.length]!; a += q.x * r.y - r.x * q.y; }
    return a / 2;
  };
  const areas = loops.map(area);
  let big = 0;
  for (let i = 1; i < areas.length; i++) if (Math.abs(areas[i]!) > Math.abs(areas[big]!)) big = i;
  return loops.filter((_, i) => Math.sign(areas[i]!) === Math.sign(areas[big]!));
}

/** The flame as SVG path text: every loop smoothed into curves
 *  (Catmull-Rom). Fill with the even-odd rule. */
export function firePath(rig: FireRig, t: number, mood: string, flicker = 0.5, reduceMotion = false,
  tip: FireTip = { dx: 0, dy: 0 }): string {
  const f = (v: number): string => (Math.round(v * 10) / 10).toString();
  let d = "";
  for (const p of fireLoops(rig, t, mood, flicker, reduceMotion, tip)) {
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
