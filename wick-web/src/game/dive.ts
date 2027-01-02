//
//  dive.ts: a solo round as a dive toward the secret.
//
//  The look of the 046-wick-dive video, drawn live. Wick sits on the secret and
//  the camera hangs as far from him as the latest guess's real rank: a warmer
//  guess dashes in, a colder one drops back out.
//
//  The client never knows other words' ranks, and the close ones would give the
//  answer away. So the words flying by are scenery (never a daily
//  or practice answer, see scripts/build-dive-words.py) and are only drawn out where nearly every
//  word really is. Closer in, a word nobody has guessed is "???".
//

import { PALETTE, type RGB } from "./wickface.ts";

export interface DiveWord { word: string; rank: number; color: string }
export interface DiveRound {
  /** Scored guesses, newest first. */
  words: DiveWord[];
  over: boolean;
  solved: boolean;
  lang: string;
}

/** The secret is rank 1 and the closest word is rank 2. */
export const CLOSE_RANK = 25;
const VOCAB = 10_000;
/** Scenery words start here; closer than this it is "???". */
const FAR_RANK = 400;
const HIDDEN = 24;
const SCENERY = 520;
/** Words drifting past for ideas, before the first guess and once the camera is
 *  closer than every scenery word. They loop through this stretch ahead of it. */
const DRIFT = 44, DRIFT_NEAR = 22, DRIFT_LONG = 70;
/** How far in front of a word the camera stops. */
const OFF = 9;
const HOME = 285;
const GOLDEN = 2.39996;
/** Seconds: the dash to a new word, and the breath with him at the end. */
const DASH = 0.36;
const BREATH = 2.6;
const FONT = 'Nunito, "SF Pro Rounded", system-ui, sans-serif';
const INK: RGB = [10, 6, 24];
const WHITE: RGB = [255, 255, 255];

/** A word on screen: its middle and its size, in pixels. */
export interface Spot { word: string; x: number; y: number; w: number; h: number }
/** The word under a tap: the front one, or the nearest within a fingertip. */
export function wordUnder(spots: readonly Spot[], x: number, y: number, slack = 12): string | null {
  let best: string | null = null, near = slack;
  for (const s of spots) { // drawn back to front, so on a tie the later one wins
    const d = Math.hypot(Math.max(0, Math.abs(x - s.x) - s.w / 2), Math.max(0, Math.abs(y - s.y) - s.h / 2));
    if (d <= near) { near = d; best = s.word; }
  }
  return best;
}

/** A rectangle by its middle. */
export type Box = Omit<Spot, "word">;
export function overlaps(a: Box, b: Box, gap: number): boolean {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap * 0.5;
}

/** Distance from the secret: each step is a ratio of ranks, so #40 to #20 is as
 *  long a flight as #4000 to #2000. */
export function depthOf(rank: number): number { return 26 * Math.log(Math.max(1, rank)); }

/** The ranks still closer than the latest guess, closest first. Each holds the
 *  player's own word for it, or null for a blank. Empty until it gets close. */
export function closerSlots(words: readonly DiveWord[]): { rank: number; word: string | null }[] {
  const at = words[0]?.rank ?? VOCAB;
  if (at > CLOSE_RANK) return [];
  return Array.from({ length: Math.max(0, at - 2) }, (_, i) => {
    const rank = i + 2;
    return { rank, word: words.find((w) => w.rank === rank)?.word ?? null };
  });
}

const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
const lerp = (a: RGB, b: RGB, k: number): RGB => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const dark = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
const css = (c: RGB, a = 1): string => `rgba(${c.map(Math.round).join(",")},${a})`;
function rand(i: number): number { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
/** A landing: it overshoots and settles. */
const ring = (t: number): number => Math.exp(-6.4 * t) * Math.sin(t * 11.3);
const parse = (color: string): RGB => (color.match(/\d+/g) ?? []).slice(0, 3).map(Number) as RGB;
function heat(rank: number): RGB {
  return rank <= 25 ? PALETTE.boiling : rank <= 100 ? PALETTE.hot : rank <= 400 ? PALETTE.warm : rank <= 1200 ? PALETTE.cool : PALETTE.freezing;
}
/** A hidden word. Its length comes from the rank alone, so it says nothing
 *  about the real one. */
const hidden = (rank: number): string => "?".repeat(3 + Math.floor(3 * rand(rank)));

let round: DiveRound = { words: [], over: false, solved: false, lang: "en" };
let canvas: HTMLCanvasElement | null = null;
let raf = 0;
/** The flight under way: where it began, where it lands, when it took off. */
let from = HOME, to = HOME, tookOff = -1e9, overAt = 0;
let color: RGB = PALETTE.keeper;
/** When the last burst went off (getting hot, solving), and how bright. */
let burstAt = -1e9, flash = 0;
/** 1 while the big title is up and Wick stands lower, easing to 0. */
let title = 1;
/** Where each close word is now, so the survivors slide when the ring thins. */
const slots = new Map<number, { x: number; y: number; size: number; a: number }>();

/** The scenery words big enough to read and tap, and the camera they were drawn with. */
let spots: Spot[] = [];
let view = { cx: 0, cy: 0, roll: 0, zoom: 1, bottom: 0 };
let hovered: string | null = null;
/** Parts of the page the words keep clear of: the top bar, the floating questions, and everything to read below him. */
let keepOut: Box[] = [];

/** The floating word at this point of the window, if it can be guessed. */
export function diveWordAt(x: number, y: number): string | null {
  if (round.over || !document.body.classList.contains("diving") || y > view.bottom) return null;
  const dx = (x - view.cx) / view.zoom, dy = (y - view.cy) / view.zoom, c = Math.cos(view.roll), s = Math.sin(view.roll);
  return wordUnder(spots, dx * c + dy * s, dy * c - dx * s);
}
/** Light up the word under the mouse. */
export function hoverDiveWord(word: string | null): void { if (word !== hovered) { hovered = word; kick(); } }

/** `show` eases between 0 and 1 as the word gets room on screen or loses it. */
interface Sprite { word: string; d: number; x: number; y: number; sx: number; sy: number; w: number; drift: boolean; show: number }
const ROW = 62;
let sprites: Sprite[] = [];
let atlas: HTMLCanvasElement | null = null;
let baked = "";

/** One picture of every far word, drawn once into a single sheet. */
async function bake(lang: string): Promise<void> {
  baked = lang;
  const [all] = await Promise.all([
    import("./diveWords.json").then((m) => m.default as Record<string, string[]>),
    document.fonts.load(`900 48px ${FONT}`).catch(() => []),
  ]);
  if (baked !== lang) return;
  const list = all[lang] ?? all.en!;
  const sheet = document.createElement("canvas"), g = sheet.getContext("2d")!;
  const font = `900 48px ${FONT}`;
  g.font = font;
  sheet.width = 2048;
  const next: Sprite[] = [];
  let sx = 0, sy = 0;
  for (let i = 0; i < SCENERY + HIDDEN + DRIFT; i++) {
    const far = i >= HIDDEN, drift = i >= HIDDEN + SCENERY;
    // Thick near the front edge, like the video, then all the way out.
    const k = (i - HIDDEN + 0.5) / SCENERY;
    const rank = !far ? mix(CLOSE_RANK + 1, FAR_RANK, (i + 0.5) / HIDDEN) : k < 0.4 ? mix(FAR_RANK, 1500, k / 0.4) : mix(1500, VOCAB, (k - 0.4) / 0.6);
    const word = far ? list[(i * 7) % list.length]! : hidden(i);
    g.font = font;
    const w = Math.ceil(g.measureText(word).width) + 10;
    if (sx + w > 2048) { sx = 0; sy += ROW; }
    const a = i * GOLDEN, q = drift ? 7 + 15 * rand(i + 5) : 5.5 + 42 * rand(i + 5) ** 0.8;
    next.push({ word, d: drift ? ((i * 0.7549) % 1) * DRIFT_LONG : depthOf(rank) + 6 * (rand(i) - 0.5), x: Math.cos(a) * q, y: Math.sin(a) * q * 1.25, sx, sy, w, drift, show: 0 });
    sx += w;
  }
  sheet.height = sy + ROW; // this clears the sheet, so everything is drawn after
  g.font = font; g.textBaseline = "middle";
  for (const s of next) { // Pale and heatless when it only drifts by; quiet when it is only "???".
    g.fillStyle = s.drift ? "#cfc8ea" : css(lerp(heat(Math.exp(s.d / 26)), WHITE, 0.32), s.word[0] === "?" ? 0.5 : 1); g.fillText(s.word, s.sx + 5, s.sy + ROW / 2); }
  sprites = next.sort((a, b) => b.d - a.d);
  atlas = sheet;
  kick();
}

function kick(): void { if (!raf) raf = requestAnimationFrame(frame); }

/** Show a round, or the newest state of it. Runs until the screen changes. */
export function showDive(next: DiveRound): void {
  const now = performance.now();
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.className = "dive";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
  }
  const entering = !document.body.classList.contains("diving");
  if (entering) { from = to = HOME; tookOff = -1e9; color = PALETTE.keeper; title = titleUp() ? 1 : 0; slots.clear(); }
  document.body.classList.add("diving");
  document.body.classList.replace("theme-light", "theme-dark"); // the dive is always night
  if (baked !== next.lang) void bake(next.lang);

  const was = round, last = next.words[0], before = was.words[0];
  if (next.over && (!was.over || entering)) overAt = now;
  if (!entering && ((next.solved && !was.solved) || (last && last.rank <= 100 && !(before && before.rank <= 100)))) {
    burstAt = now; flash = next.solved ? 0.8 : 0.5;
  }
  round = next;
  aim(now);
  document.body.style.setProperty("--dive", last?.color ?? css(PALETTE.keeper));
  kick();
}

function titleUp(): boolean { return document.querySelector<HTMLElement>("#app #dive-title")?.hidden === false; }

/** Take off for wherever the camera should be now, if that changed. */
function aim(now: number): void {
  const last = round.words[0];
  const goal = round.over
    ? (now - overAt < BREATH * 1000 ? OFF : HOME * 0.62) // one breath with him, then back out past every word
    : last ? depthOf(last.rank) + OFF : HOME;
  if (goal === to) return;
  from = depth(now); to = goal; tookOff = now;
}

function depth(now: number): number { return flight(from, to, (now - tookOff) / 1000, round.over && to > OFF); }

/** Where the camera is `sec` seconds into a flight; `slow` is the last pull back. */
export function flight(from: number, to: number, sec: number, slow = false): number {
  // A frame can be stamped before the guess that started it, and a negative time is NaN below.
  const t = Math.max(0, sec), long = slow ? 2.4 : DASH;
  if (t < long) return mix(from, to, slow ? 1 - 2 ** (-10 * t / long) : (t / long) ** 2.2);
  const s = t - long; // it lands, overshoots, then creeps on
  return to - (slow ? 0 : 1.4 * ring(s)) - 2 * clamp(s / 2);
}

function frame(now: number): void {
  raf = 0;
  const g = canvas?.getContext("2d"), hero = document.querySelector<HTMLElement>("#app #hero");
  if (!canvas || !g || !hero || !document.body.classList.contains("diving")) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  aim(now);
  if (still) tookOff = -1e9;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  const t = still ? 0 : now / 1000, D = depth(now), since = (now - tookOff) / 1000 - DASH;
  const speed = still || since > 0 ? 0 : Math.abs(D - depth(now - 16));
  const last = round.words[0], goal = last ? parse(last.color) : PALETTE.keeper;
  color = still ? goal : lerp(color, goal, 0.16);
  const hot = !last ? 0 : round.over ? 0.5 : last.rank <= 25 ? 1 : last.rank <= 100 ? 0.65 : last.rank <= FAR_RANK ? 0.25 : 0;

  // The camera never stops swaying, and each landing kicks it.
  const box = hero.getBoundingClientRect(), amp = still ? 0 : hot ? 1 : 0.7;
  const hit = still || since < 0 ? 0 : ring(since), pop = still || since < 0 ? 0 : 0.06 * Math.exp(-10 * since);
  const beat = t * Math.PI, sway = 6 * amp;
  title = mix(title, titleUp() ? 1 : 0, still ? 1 : 0.1);
  const wy = box.top + box.height * mix(0.54, 0.68, title);
  const cx = box.left + box.width / 2 + sway * Math.sin(beat + 0.6), cy = wy + sway * 0.6 * Math.sin(beat * 2);
  const roll = 0.03 * amp * Math.sin(beat) + 0.05 * hit, ox = 1.3 * amp * Math.sin(beat + 0.6), oy = 0.8 * amp * Math.sin(beat * 2);

  // Wick guards the middle, and gets bigger the closer you are.
  const near = clamp(1 - D / HOME), size = Math.min(1.1 + 0.6 * near, box.height / 210) * (1 + pop);
  const wick = hero.querySelector<HTMLElement>(".mascot-wrap");
  if (wick) wick.style.transform = `translate(${(cx - box.left - box.width / 2).toFixed(1)}px, ${(cy - box.top - box.height / 2).toFixed(1)}px) rotate(${roll.toFixed(4)}rad) scale(${size.toFixed(3)})`;
  const wh = 116 * size;

  // Flying leaves trails: the old frame is only partly painted over.
  g.globalAlpha = still ? 1 : clamp(1 - speed * 0.06, 0.3, 1);
  const sky = g.createRadialGradient(cx, cy, 10, cx, cy, Math.max(W, H) * 0.72);
  sky.addColorStop(0, css(dark(color, 0.6))); sky.addColorStop(0.4, css(dark(color, 0.24))); sky.addColorStop(1, css(lerp(dark(color, 0.06), [8, 5, 18], 0.6)));
  g.fillStyle = sky; g.fillRect(0, 0, W, H);

  const F = H * 0.73, wide = Math.max(1, (W / H) * 1.35);
  const typed = new Set(round.words.map((w) => w.word));
  keepOut = [...document.querySelectorAll(".music-pill, #app :is(.solo-head > *, .dive-title, .dive-ask, #latest > *, #keeper > *, #grow, .hint, #suggest, .giveup-slot, .log-head, #my-guesses)")].map((e) => {
    const b = e.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width + 12, h: b.height + 12 };
  }).filter((b) => b.w > 12);
  g.save();
  g.translate(cx, cy); g.rotate(roll); g.scale(1 + pop, 1 + pop);
  spots = [];
  // Not in the dark under the controls.
  view = { cx, cy, roll, zoom: 1 + pop, bottom: box.bottom - 20 };
  if (atlas) {
    // The nearest words pick their place first, and nothing may touch them.
    const taken: Box[] = keepOut.map((k) => ({ ...k, x: k.x - cx, y: k.y - cy }));
    taken.push({ x: 0, y: 0, w: wh * 0.8, h: wh });
    for (const c of slots.values()) taken.push({ x: c.x, y: c.y, w: 90, h: c.size });
    const used = new Set(typed), drifting = last ? clamp((depthOf(FAR_RANK) + 24 - D) / 20) : 1;
    const drawn: { o: Sprite; x: number; y: number; w: number; h: number; a: number }[] = [];
    for (let i = sprites.length - 1; i >= 0; i--) {
      const o = sprites[i]!;
      // A drifting word comes at the camera from wherever it is, and comes round again.
      const dz = o.drift ? DRIFT_NEAR + (((o.d - t * 2.5) % DRIFT_LONG) + DRIFT_LONG) % DRIFT_LONG : D - o.d;
      const s = F / dz, h = 1.15 * s, w = (h * o.w) / ROW, x = (o.x * wide - ox) * s, y = (o.y - oy) * s;
      const inView = dz >= 1.2 && !(o.drift && !drifting) && !(round.over && o.word[0] === "?")
        && Math.abs(x) - w / 2 < W * 0.6 && y + h > -cy - 40 && y - h < H - cy + 40;
      if (!inView) { o.show = 0; continue; }
      const box = { x, y, w, h: h * 0.8 }, mark = o.word[0] === "?";
      const fits = (mark || !used.has(o.word)) && !taken.some((b) => overlaps(box, b, o.show > 0.5 ? 2 : 9));
      if (fits) { taken.push(box); if (!mark) used.add(o.word); }
      o.show = still ? Number(fits) : clamp(o.show + (fits ? 0.12 : -0.2));
      const a = o.show * (o.drift ? drifting * clamp((dz - DRIFT_NEAR) / 8) * clamp((DRIFT_NEAR + DRIFT_LONG - dz) / 15) * 0.85 : clamp((dz - 1.2) / 3) * clamp(1.25 - dz / 260, 0.25, 1));
      if (a > 0.01) drawn.push({ o, x, y, w, h, a });
    }
    for (const { o, x, y, w, h, a } of drawn.reverse()) {
      if (h > 11 && a > 0.3 && o.word[0] !== "?") spots.push({ word: o.word, x, y, w, h: h * 0.7 });
      if (o.word === hovered) { g.globalAlpha = 1; g.fillStyle = css(WHITE, 0.22); g.beginPath(); g.roundRect(x - w / 2, y - h / 2, w, h, h / 2); g.fill(); }
      g.globalAlpha = a;
      g.drawImage(atlas, o.sx, o.sy, o.w, ROW, x - w / 2, y - h / 2, w, h);
    }
  }
  const glow = g.createRadialGradient(0, 0, wh * 0.2, 0, 0, wh * 1.2), gc = dark(color, 0.62);
  glow.addColorStop(0, css(gc, 0.95)); glow.addColorStop(0.5, css(gc, 0.6)); glow.addColorStop(1, css(gc, 0));
  g.globalAlpha = 1; g.fillStyle = glow; g.fillRect(-wh * 1.3, -wh * 1.3, wh * 2.6, wh * 2.6);
  if (!still) { streaks(g, hot, D, t, F, ox, oy, W / 400); burst(g, (now - burstAt) / 1000, W); }
  g.restore();
  if (!still && hot) embers(g, hot * 0.8, t, W, H);

  // Before the first guess the big title stands on the words, so dim them.
  if (title > 0.01) {
    const top = box.top, veil = g.createLinearGradient(0, top - 50, 0, top + box.height * 0.5);
    veil.addColorStop(0, css(INK, 0)); veil.addColorStop(0.25, css(INK, 0.8)); veil.addColorStop(0.7, css(INK, 0.8)); veil.addColorStop(1, css(INK, 0));
    g.globalAlpha = title; g.fillStyle = veil; g.fillRect(0, top - 50, W, box.height * 0.5 + 50);
  }
  // Dim the field under the controls, so the small text stays readable.
  const low = box.bottom, rise = box.height * 0.5, shade = g.createLinearGradient(0, low - rise, 0, low + 40);
  for (let i = 0; i <= 8; i++) { const k = i / 8; shade.addColorStop(k, css(INK, 0.88 * k * k * (3 - 2 * k))); } // no hard edge
  g.globalAlpha = 1; g.fillStyle = shade; g.fillRect(0, low - rise, W, H - low + rise);

  const close = round.over ? [] : closerSlots(round.words);
  drawClose(g, close, cx, cy, W, wh, t, still);
  drawOwn(g, close, cx, cy, W, wh, D, F);

  const f = still ? 0 : flash * Math.exp(-Math.max(0, now - burstAt) / 60);
  if (f > 0.01) { g.globalAlpha = f; g.fillStyle = "#fff4e0"; g.fillRect(0, 0, W, H); }
  g.globalAlpha = 1;

  // Reduce Motion gets one finished frame per change, plus the last pull back.
  if (!still) kick();
  else if (round.over && now - overAt < BREATH * 1000) window.setTimeout(kick, BREATH * 1000 + 50);
}

/** The player's own warmer words, still ahead of them. */
function drawOwn(g: CanvasRenderingContext2D, close: { rank: number }[], cx: number, cy: number, W: number, wh: number, D: number, F: number): void {
  const ahead = round.words.slice(round.over ? 0 : 1)
    .filter((w) => w.rank > 1 && D - depthOf(w.rank) > 2 && !close.some((c) => c.rank === w.rank))
    .sort((a, b) => a.rank - b.rank).slice(0, 8);
  ahead.forEach((w, i) => {
    const s = F / (D - depthOf(w.rank));
    place(g, w.word, i, ahead.length, clamp(1.3 * s, 15, 26), cx, cy, W, wh, css(lerp(parse(w.color), WHITE, 0.25)));
  });
}

/** Two columns beside him, never across his face: even numbers left, odd right. */
function spot(i: number, n: number, W: number, wh: number): { x: number; y: number; room: number } {
  const rows = Math.ceil(n / 2), row = Math.floor(i / 2), side = i % 2 ? 1 : -1;
  const room = Math.min(W / 2 - wh * 0.46 - 8, 150);
  return { x: side * (wh * 0.46 + room / 2), y: wh * (rows < 2 ? -0.45 : mix(-0.85, 0.5, row / (rows - 1))) + (side > 0 ? wh * 0.06 : 0), room };
}

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, room: number, tilt: number, fill: string, a: number): void {
  g.save();
  g.globalAlpha = clamp(a); g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `900 ${size}px ${FONT}`;
  const fit = Math.min(1, room / g.measureText(s).width);
  g.translate(x, y); g.rotate(tilt); g.scale(fit, fit);
  g.shadowColor = "rgba(20,2,4,0.85)"; g.shadowBlur = 8; g.fillStyle = fill;
  g.fillText(s, 0, 0);
  g.restore();
}

function place(g: CanvasRenderingContext2D, s: string, i: number, n: number, size: number, cx: number, cy: number, W: number, wh: number, fill: string): void {
  const p = spot(i, n, W, wh);
  text(g, s, cx + p.x, cy + p.y, size, p.room, 0.08 * (rand(i + 40) - 0.5), fill, 1);
}

/** The words still closer than the latest guess, standing around Wick. */
function drawClose(
  g: CanvasRenderingContext2D, close: { rank: number; word: string | null }[],
  cx: number, cy: number, W: number, wh: number, t: number, still: boolean,
): void {
  const n = close.length, size = n > 14 ? 17 : n > 7 ? 22 : n > 3 ? 30 : 38, k = still ? 1 : 0.12;
  for (const [rank, s] of slots) {
    if (rank < n + 2) continue;
    s.x *= 1.09; s.y *= 1.09; s.size *= 1.05; s.a -= 0.04; // passed: it flies by
    if (still || s.a <= 0) { slots.delete(rank); continue; }
    text(g, hidden(rank), cx + s.x, cy + s.y, s.size, W, 0, "#f59d94", s.a);
  }
  close.forEach(({ rank, word }, i) => {
    const p = spot(i, n, W, wh);
    const s = slots.get(rank) ?? { x: p.x * 0.25, y: p.y * 0.25, size: 4, a: 0 };
    s.x += (p.x - s.x) * k; s.y += (p.y - s.y) * k; s.size += (size - s.size) * k; s.a += (1 - s.a) * k;
    slots.set(rank, s);
    text(g, word ?? hidden(rank), cx + s.x, cy + s.y + 3 * Math.sin(t * Math.PI + i), s.size, p.room,
      0.09 * (rand(rank + 40) - 0.5) + 0.02 * Math.sin(t * Math.PI + i * 2), word ? "#fff" : "#f59d94", s.a);
  });
}

/** Sparks streaming past the camera once it gets warm. */
function streaks(g: CanvasRenderingContext2D, hot: number, D: number, t: number, F: number, ox: number, oy: number, wide: number): void {
  g.lineCap = "round";
  for (let i = 0; i < 200 * hot; i++) {
    const dz = (((D * 1.6 + t * 3 - rand(i + 900) * 60) % 60) + 60) % 60 + 1.5, a = i * GOLDEN, q = 3.2 + 15 * rand(i + 77);
    const x = Math.cos(a) * q * Math.max(1, wide) - ox, y = Math.sin(a) * q * 1.4 - oy, s0 = F / dz, s1 = F / (dz + 1.1);
    g.globalAlpha = clamp((dz - 1.5) / 3) * clamp((60 - dz) / 25) * 0.85;
    g.strokeStyle = css(lerp(color, [255, 224, 150], rand(i + 3)));
    g.lineWidth = Math.min(6, (0.05 + 0.09 * rand(i + 8)) * s0);
    g.beginPath(); g.moveTo(x * s0, y * s0); g.lineTo(x * s1, y * s1); g.stroke();
  }
}

/** A ring of sparks: he got hot, or it is solved. */
function burst(g: CanvasRenderingContext2D, d: number, W: number): void {
  if (d < 0 || d > 1) return;
  const px = Math.min(W, 560) / 1080;
  for (let i = 0; i < 80; i++) {
    const a = rand(i) * 2 * Math.PI, r = (330 + 720 * rand(i + 31)) * px * (1 - 2 ** (-12 * d));
    g.globalAlpha = (1 - d) ** 1.5; g.fillStyle = css(lerp(color, WHITE, 0.6 * rand(i + 2)));
    g.beginPath(); g.arc(Math.cos(a) * r, Math.sin(a) * r + 640 * px * d * d, (5 + 13 * rand(i + 17)) * px * (1 - d * 0.8), 0, 7); g.fill();
  }
}

function embers(g: CanvasRenderingContext2D, a: number, t: number, W: number, H: number): void {
  for (let i = 0; i < 60; i++) {
    const k = (rand(i + 11) + (t * (1 + Math.floor(3 * rand(i + 5)))) / 8) % 1;
    g.globalAlpha = a * (1 - k) * 0.9; g.fillStyle = css(lerp(color, [255, 226, 150], rand(i + 9)));
    g.beginPath(); g.arc(rand(i + 60) * W + 22 * Math.sin(t * 1.57 + i * 2), H + 10 - k * (H + 40), (1.2 + 3 * rand(i + 40) ** 2) * (1 - 0.6 * k), 0, 7); g.fill();
  }
}
