// SPDX-License-Identifier: MPL-2.0
//
//  make.mjs: renders a 12 second vertical Wick episode, and the three reusable
//  green screen clips, from the Motion Studio (wick-web/dance.html).
//
//    1. cd wick-web && npx vite --port 5199
//    2. from a folder that has playwright-core: node <this file> [clips|episode|stills]
//
//  A new episode: change EP. Take ranks and Wick's reply from the live game,
//  and use past words only. Needs Chrome and ffmpeg.
//
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EP = {
  file: "soap-pilot", puzzle: 1483,
  q: "Can you eat it?", a: "No.", reply: "Please don't try, honestly",
  // score picks the game's own guess sound, as in sound.ts
  guesses: [
    { at: 2.0, w: "kitchen", band: "COOL", rank: 803, score: 23, color: "#21A18C", mood: "cold" },
    { at: 3.5, w: "bottle", band: "WARM", rank: 200, score: 39, color: "#F2A624", mood: "warm" },
    { at: 5.0, w: "bathroom", band: "BOILING", rank: 14, score: 75, color: "#E84236", mood: "boiling" },
  ],
  box: 8.0, end: 9.5, link: 10.5, seconds: 12,
};
const FPS = 30;
const here = dirname(fileURLToPath(import.meta.url));
const sounds = join(here, "../../../Hunch/Sounds");
const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
const what = process.argv[2] ?? "all";

const { chromium } = createRequire(join(process.cwd(), "x.js"))("playwright-core");
const browser = await chromium.launch({ channel: "chrome" });
const open = async () => {
  const page = await browser.newPage();
  await page.goto("http://localhost:5199/dance.html");
  await page.waitForFunction(() => window.wickDance);
  return page;
};

async function clip(name, scene, set, seconds, key = "green") {
  const page = await open();
  // Solved Wick is green himself, so he gets a magenta screen.
  if (key === "magenta") await page.evaluate(() => {
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...a) { if (this.fillStyle === "#00ff00") this.fillStyle = "#ff00ff"; fill.apply(this, a); };
  });
  await page.evaluate(({ scene, set }) => {
    for (const [id, v] of Object.entries({ scene, background: "green", audio: "none", ...set })) document.getElementById(id).value = v;
  }, { scene, set });
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.evaluate(() => window.wickDance.exportVideo())]);
  ff("-i", await dl.path(), "-t", String(seconds), "-an", "-c:v", "libx264", "-crf", "14", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(here, `wick-${name}-${key}.mp4`));
  await page.close();
}

/** Runs in the page: one frame of the episode, as a JPEG data URL. */
function install(EP) {
  const W = 1080, H = 1920, F = "ui-rounded, 'SF Pro Rounded', -apple-system, system-ui, sans-serif";
  const { readPlan, drawFrame, blinkTimes } = window.wickDance;
  const wick = document.getElementById("canvas");
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const x = c.getContext("2d");
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const pop = (e) => { const p = clamp(e / 0.28) - 1; return 1 + 2.7 * p ** 3 + 1.7 * p ** 2; };
  const text = (s, px, y, size, color, { align = "left", weight = 800 } = {}) => {
    x.font = `${weight} ${size}px ${F}`; x.fillStyle = color; x.textAlign = align; x.textBaseline = "middle"; x.fillText(s, px, y);
  };
  const box = (l, t, w, h, r, fill, stroke) => {
    x.beginPath(); x.roundRect(l, t, w, h, r); x.fillStyle = fill; x.fill();
    if (stroke) { x.strokeStyle = stroke; x.lineWidth = 5; x.stroke(); }
  };
  const scaled = (cx, cy, s, f) => { x.save(); x.translate(cx, cy); x.scale(s, s); x.translate(-cx, -cy); x.globalAlpha *= clamp(s * 2); f(); x.restore(); };
  const base = { ...readPlan(), green: false, rm: false, energy: null, seconds: 14 };
  const blinks = blinkTimes(14);
  const stars = Array.from({ length: 60 }, (_, i) => [(i * 397) % W, (i * 733) % H, 1 + (i % 3)]);

  window.frame = (t) => {
    const last = EP.guesses.findLast((g) => t >= g.at);
    const ending = t >= EP.end;
    const tint = ending || !last ? "#7D5CEB" : last.color;
    x.globalAlpha = 1;
    x.fillStyle = "#0F121A"; x.fillRect(0, 0, W, H);
    const g = x.createRadialGradient(540, 720, 0, 540, 720, 1100);
    g.addColorStop(0, tint + "55"); g.addColorStop(1, tint + "00");
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = "#ffffff44";
    for (const [sx, sy, r] of stars) { x.beginPath(); x.arc(sx, sy, r, 0, 7); x.fill(); }

    // Wick: idle, then a real reaction to each guess (the studio's change is at 0.6 s).
    const i = EP.guesses.indexOf(last);
    if (ending || !last) drawFrame({ ...base, scene: "idle", fromMood: "idle" }, blinks, ending ? t - EP.end + 2.2 : t);
    else drawFrame({ ...base, scene: "reaction", fromMood: EP.guesses[i - 1]?.mood ?? "idle", clip: `mood:${last.mood}` }, blinks, t - last.at + 0.5);
    const boil = EP.guesses.at(-1).at;
    const push = !ending && t >= boil ? 1 + 0.14 * clamp((t - boil) / (EP.box - boil)) : 1;
    const s = (ending ? 0.78 : 0.86) * push;
    // His feet stay put; he grows upward.
    x.drawImage(wick, 540 - (W / 2) * s, 1010 - H * 0.62 * s, W * s, H * s);

    if (ending) {
      const e = t - EP.end;
      scaled(540, 1180, pop(e + 0.12), () => text("Comment your guess.", 540, 1180, 80, "#fff", { align: "center", weight: 900 }));
      if (t >= EP.link) scaled(540, 1340, pop(t - EP.link), () => {
        box(230, 1280, 620, 120, 60, "#F59A57"); text("Check it: link in bio", 540, 1342, 52, "#20140c", { align: "center" });
        text(`guesswick.com · puzzle #${EP.puzzle}`, 540, 1460, 40, "#ffffffb0", { align: "center", weight: 600 });
      });
    } else if (!last) {
      // Mid-round: the question is already there on the first frame.
      box(330, 1080, 630, 130, 48, "#7D5CEB"); text(EP.q, 645, 1147, 62, "#fff", { align: "center" });
      if (t >= 0.55) scaled(120, 1320, pop(t - 0.55), () => {
        box(120, 1240, 790, 190, 48, "#262338", "#7D5CEB");
        text(EP.a, 165, 1300, 68, "#FF7A6E", { weight: 900 }); text(EP.reply, 165, 1380, 52, "#F2F2FA", { weight: 700 });
      });
    } else {
      EP.guesses.forEach((q, k) => {
        if (t < q.at) return;
        const y = 1080 + k * 124;
        scaled(540, y + 54, pop(t - q.at + 0.06), () => {
          x.globalAlpha *= q === last ? 1 : 0.55;
          box(120, y, 840, 108, 32, "#1C1A26", q.color);
          text(q.w, 160, y + 56, 58, "#fff");
          text(`#${q.rank}`, 920, y + 56, 44, "#ffffffc0", { align: "right", weight: 700 });
          text(q.band, 780, y + 56, 46, q.color, { align: "right", weight: 900 });
        });
      });
      if (t >= EP.box) {
        const y = 1080 + EP.guesses.length * 124;
        box(120, y, 840, 108, 32, "#0F121A", "#ffffff");
        if (((t - EP.box) * 2) % 1 < 0.6) { x.fillStyle = "#fff"; x.fillRect(162, y + 26, 6, 56); }
      }
    }
    return c.toDataURL("image/jpeg", 0.95);
  };
}

async function frames(list, dir) {
  // Four pages share the work; every frame is computed from its time alone.
  await Promise.all([0, 1, 2, 3].map(async (k) => {
    const page = await open();
    await page.evaluate(install, EP);
    for (let n = k; n < list.length; n += 4) {
      const url = await page.evaluate((t) => window.frame(t), list[n]);
      writeFileSync(join(dir, `${String(n).padStart(4, "0")}.jpg`), Buffer.from(url.split(",")[1], "base64"));
    }
    await page.close();
  }));
}

async function episode() {
  const dir = mkdtempSync(join(tmpdir(), "wick-ep-"));
  await frames(Array.from({ length: EP.seconds * FPS }, (_, i) => i / FPS), dir);
  const ladder = (s) => `guess_${String(Math.round((s / 100) * 12)).padStart(2, "0")}`;
  const cues = [
    ["wick_hum", 0.1, 0.8], ...EP.guesses.map((g) => [ladder(g.score), g.at, 1]),
    ["wick_gulp", EP.guesses.at(-1).at + 0.45, 1], ["wick_hum", EP.end + 0.1, 0.8],
  ];
  const mix = cues.map(([, at, v], i) => `[${i + 1}]aresample=48000,volume=${v},adelay=${Math.round(at * 1000)}:all=1[a${i}]`).join(";") +
    `;${cues.map((_, i) => `[a${i}]`).join("")}amix=inputs=${cues.length}:normalize=0:duration=longest,volume=6dB,alimiter=limit=0.9:level=false,apad,atrim=0:${EP.seconds},aformat=channel_layouts=stereo[out]`;
  ff("-framerate", String(FPS), "-i", join(dir, "%04d.jpg"), ...cues.flatMap(([n]) => ["-i", join(sounds, `${n}.wav`)]),
    "-filter_complex", mix, "-map", "0:v", "-map", "[out]", "-t", String(EP.seconds), "-vf", "scale=out_color_matrix=bt709:out_range=tv",
    "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", join(here, `${EP.file}.mp4`));
}

try {
  if (what === "stills") { const dir = process.argv[3]; mkdirSync(dir, { recursive: true }); await frames([0, 1.2, 1.97, 2.03, 2.6, 3.47, 3.53, 4.3, 5.03, 5.5, 7.9, 8.7, 9.55, 11], dir); }
  const jobs = [];
  if (what === "clips" || what === "all") jobs.push(
    clip("smug", "idle", { "from-mood": "idle" }, 3),
    clip("sweat", "reaction", { "from-mood": "warm", clip: "mood:boiling" }, 2.2),
    clip("shocked", "solved", { "from-mood": "boiling" }, 3, "magenta"));
  if (what === "episode" || what === "all") jobs.push(episode());
  await Promise.all(jobs);
} finally { await browser.close(); }
