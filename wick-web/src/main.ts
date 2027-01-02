//
//  main.ts — Wick web client (phase 3), styled to match Wick iOS.
//
//  Home menu (Today's puzzle #, Duel/Live Match, Practice, …) → then either a
//  single-player screen (daily / practice, resolved locally with the SAME daily
//  engine as iOS) or the live-match flow (Searching → Match → Result).
//
//  Warmth is REAL and server-computed: single-player calls /warmth (Gemini
//  embeddings) and live matches get the server's authoritative `scored` frame.
//  (game/warmth.ts is a leftover placeholder module, no longer used.) The daily
//  WORD, puzzle number, and win detection are real too — the web plays the exact
//  same daily puzzle as iOS.
//

import { WickMatchClient } from "./net/client.ts";
import type { MatchMode, OpponentKind, StateSnapshot, MatchResult, ClueFrame } from "./net/protocol.ts";
import { ringSVG, scoreLabel, scoreColor, scoreColorA } from "./game/wickface.ts";
import { ensureWick, type Wick, type WickOptions } from "./game/wick.ts";
import { newWickPersonalityState, reactionForGuess, reactionForQuestion, solvedLine, type WickReaction } from "./game/wickpersonality.ts";
import { todaysDaily, randomPracticeAt, practiceAt, wordText, pastPuzzles, POOL_SIZE } from "./game/daily.ts";
import type { DailyWord, PastPuzzle } from "./game/daily.ts";
import { fetchWarmth, httpBaseFrom, askKeeper, fetchReveal, fetchLiveCounts } from "./net/api.ts";
import type { RoundTarget, WarmthResult } from "./net/api.ts";
import { computeStats } from "./game/stats.ts";
import { revealSVG, shareRevealCard, cardPng, type CardMeta } from "./game/revealcard.ts";
import {
  ProgressRecorder, classifySignal, comparisonOf, hitMoment, newTalkState, pathCardLine, pathFacts, pathSequence,
  routeReport, broadCategory, signalEmphasis, talkBack, CATEGORY_KEY, ROUTE, SIGNAL_GLYPH, SIGNAL_KEY,
  type ComparisonSeat, type GuessSignal, type Hit, type PathComparison, type RouteReport,
} from "./game/route.ts";
import { WORD_CATEGORIES } from "./game/wordcategories.ts";
import { PALETTE, wickStillMarkup } from "./game/wickface.ts";
import { buildTimeline, bandToken, toneFor, HIDE_ANSWER, STANDARD_PACING, type ReplayEvent, type WordPolicy } from "./game/replay/timeline.ts";
import { ReplayScene, W as REPLAY_W, H as REPLAY_H, type ReplayCopy } from "./game/replay/scene.ts";
import { canRecord, canShareFile, downloadVideo, recordReplay, shareVideo, type Recording } from "./game/replay/record.ts";
import { initEvents, track, WICK_BEAT_CODES } from "./net/events.ts";
import { submitBoard, fetchBoard, flushBoard, rerollBoardName, myBoardId, myBoardName, fmtBoardTime, BOARD_FLAG, recordResult, recordedResult, notSubmitted, type BoardSnapshot, type BoardResult } from "./net/board.ts";
import { leaveWord, openLeft, finishLeft, myLeftWords, type LeftView, type LeftPlay } from "./net/leave.ts";
import { initPwa, promptInstall } from "./pwa.ts";
import { decodeRun } from "./game/ghost.ts";
import type { GhostRun } from "./game/ghost.ts";
import { mountBackdrop, setBackdropHeat } from "./game/backdrop.ts";
import { showDive } from "./game/dive.ts";
import { GUESS_IDEAS } from "./game/guessideas.ts";
import { dailyStarters, starterText, STARTER_CATEGORIES, type StarterItem } from "./game/starters.ts";
import {
  TUT_STEPS, TUTORIAL_DONE_KEY, afterAnswer, afterGuess, afterLucky, afterNotAWord, freshState,
  pickAnimal, shouldAutoStart, stepNumber, tutorialClues, tutorialLine, tutorialPool,
  type TutChange, type TutState, type TutStep,
} from "./game/tutorial.ts";
import { play as playSound, playGuessTone, soundEnabled, setSoundEnabled, armAudioUnlock } from "./game/sound.ts";
import { t, getLang, setLang, LANGS, LANG_LABEL } from "./i18n.ts";
import { startRaceMusic, updateRaceMusic, stopRaceMusic, musicEnabled, setMusicEnabled } from "./game/music.ts";
import {
  RaceShow, TrailRecorder, RematchGate, heatBand, opponentSeat, racePhase, phaseDance, clockAt, fmtRaceClock,
  fmtElapsed, finalCount, timerPulse, faceOffStep, faceOffEligible, faceOffStance, capTrail, recapOf,
  BAND_KEY, BAND_SCORE, LEAD_KEY, MOMENTUM_KEY, FACEOFF_MS, TIMER_GROW, SIDE_EYE,
  type ClockFix, type RaceFrame, type HeatBand, type Headline, type Outcome, type Stance,
} from "./game/raceshow.ts";
import { loadGloss, guessGloss, answerGloss, withGloss } from "./game/gloss.ts";
import { playLang, playNative, setPlayNative, canPlayNative, type PlayLang } from "./game/playlang.ts";
import type { Lang } from "./i18n.ts";
import { toDataURL as qrToDataURL } from "qrcode";

// Which wick-api to talk to, in priority order:
//   1. `?server=ws://host:port` on the URL (handy for one-off testing).
//   2. VITE_WICK_SERVER from wick-web/.env (see .env.example), baked in at build.
//   3. When served by wick-api itself (production), the same origin.
//   4. During `npm run dev` on localhost, a local wick-api on port 8080.
function defaultServer(): string {
  const fromEnv = (import.meta.env.VITE_WICK_SERVER as string | undefined)?.trim();
  if (fromEnv) return fromEnv;
  const host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1") return "ws://localhost:8080";
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`;
}
const serverBase = new URLSearchParams(location.search).get("server")?.trim() || defaultServer();
const httpBase = httpBaseFrom(serverBase);
/** Waiting on review: ?dive plays solo rounds as a dive toward the secret (game/dive.ts). */
const DIVE = new URLSearchParams(location.search).has("dive");

interface Guess {
  word: string;
  /** 0..1 warmth, or null while the server is still scoring it. */
  warmth: number | null;
  /** Contexto rank (iOS convention: 1 = answer, 2 = closest word), when provided. */
  rank?: number | null;
  correct: boolean;
  /** Ms into the round when this was submitted. Drives Ghost Race — see
   *  PLAN_RACE_GHOST. Optional because live-match guesses aren't raceable and
   *  rounds saved before this shipped simply don't have it. */
  at?: number;
  /** Monotonic per-round counter, shared with SoloReply, so the two arrays can
   *  be interleaved back into the true action order. */
  seq?: number;
  /** 3.9: the one strategic signal shown under this guess. */
  signal?: GuessSignal | null;
  /** Breakthrough's gold pulse has played. Boards redraw often; it plays once. */
  pulsed?: boolean;
  /** 3.9: this guess's big hit moment, when it was one. */
  hit?: Hit | null;
  /** 3.9: the key of what Wick said back to this guess. */
  talkKey?: string | null;
  /** His line has popped in. Same rule as `pulsed`. */
  talked?: boolean;
}

/** Heat readout for a guess: "#N" when close (top 100), else the heat word. */
function heatText(g: Guess): string {
  if (g.warmth === null) return "…";
  if (g.correct) return t("heat.Solved!");
  if (g.rank != null && g.rank <= 100) return `#${g.rank}`;
  return t("heat." + scoreLabel(g.warmth * 100).label);
}

// ── single-player state ──
interface SoloReply { question: string; verdict: string; reply: string; at?: number; seq?: number }
const sp = {
  mode: "daily" as "daily" | "practice" | "word",
  /** Empty in a "word" round until it is over: the server keeps it. */
  secret: "",
  /** The Leave a Word link being played ("word" mode only). */
  left: null as LeftView | null,
  /** The pool entry behind `secret`, for its meaning in the menu language. */
  secretWord: null as DailyWord | null,
  /** The language this round is played in (playlang.ts). "en" unless the
   *  player chose to play in their menu language. */
  lang: "en" as PlayLang,
  puzzleNumber: 0,
  guesses: [] as Guess[],
  replies: [] as SoloReply[],
  solved: false,
  revealed: false, // gave up → the word is shown, round ends
  /** Ms of ACTIVE play so far, with idle gaps clamped (see stampAction). */
  elapsedMs: 0,
  /** Wall clock of the last action, for measuring the next gap. */
  lastAt: 0,
  /** Next action's sequence number. */
  seq: 0,
  /** Pool index of the practice word, so a practice round can be raced.
   *  -1 when this isn't a practice round. */
  practiceIndex: -1,
  personality: newWickPersonalityState(),
  /** 3.9: the lines Wick has used this round. */
  talk: newTalkState(),
  reaction: null as WickReaction | null,
  /** 3.8 motion: bumped once per scored guess or reaction, read by Wick. */
  wickCue: { seq: 0, kind: null as string | null },
  coldReactionStreak: 0,
  personalityLabOpen: false,
  personalityHistory: [] as { label: string; reaction: WickReaction }[],
  /** 3.8: true from the winning guess until the solved sequence ends, so the
   *  result actions fade in on the button-pose beat (not on a reopened round). */
  solveFresh: false,
};

let reactionTimer: ReturnType<typeof setTimeout> | null = null;
/** The round's Wick, for typing awareness. */
let soloWick: Wick | null = null;
let personalityLabUnlockTaps = 0;
let personalityLabUnlockTimer: ReturnType<typeof setTimeout> | null = null;
let personalityLabUnlocked = (() => {
  try { return sessionStorage.getItem("wick.director") === "1"; } catch { return false; }
})();

/** Secret production affordance: five quick taps on the Practice title. The
 * unlock lasts only for this browser session and leaves no permanent setting. */
function tapPracticeTitle(): void {
  if (sp.mode !== "practice" || personalityLabUnlocked) return;
  personalityLabUnlockTaps += 1;
  if (personalityLabUnlockTimer !== null) clearTimeout(personalityLabUnlockTimer);
  personalityLabUnlockTimer = setTimeout(() => { personalityLabUnlockTaps = 0; }, 2200);
  if (personalityLabUnlockTaps < 5) return;
  personalityLabUnlocked = true;
  personalityLabUnlockTaps = 0;
  if (personalityLabUnlockTimer !== null) clearTimeout(personalityLabUnlockTimer);
  personalityLabUnlockTimer = null;
  try { sessionStorage.setItem("wick.director", "1"); } catch { /* storage off */ }
  sp.personalityLabOpen = true;
  screenSolo();
}

function resetWickPersonality(): void {
  sp.personality = newWickPersonalityState();
  sp.talk = newTalkState();
  sp.reaction = null;
  sp.wickCue = { seq: 0, kind: null };
  sp.coldReactionStreak = 0;
  sp.personalityHistory = [];
  sp.solveFresh = false;
  if (reactionTimer !== null) clearTimeout(reactionTimer);
  reactionTimer = null;
}

/** 3.8: the solved sequence just ended (or was skipped): let the actions in. */
function onSolveSequenceDone(skipped: boolean): void {
  track("solve_seq", { n: sp.puzzleNumber, g: skipped ? 1 : 0 });
  if (!sp.solveFresh) return;
  sp.solveFresh = false;
  document.querySelector("#latest")?.classList.remove("solve-enter");
}

function playWickReaction(reaction: WickReaction | null, label = "Beat"): void {
  if (!reaction) return;
  sp.personalityHistory = [{ label, reaction }, ...sp.personalityHistory].slice(0, 8);
  sp.reaction = reaction;
  track("wick_beat", { g: WICK_BEAT_CODES[reaction.kind] ?? 0 });
  if (reaction.line && getLang() === "en") toast(reaction.line);
  if (reactionTimer !== null) clearTimeout(reactionTimer);
  reactionTimer = setTimeout(() => {
    sp.reaction = null;
    reactionTimer = null;
    if (!sp.solved && !sp.revealed) renderSolo();
  }, reaction.durationMs);
}

/** A player who wanders off mid-round shouldn't produce a ghost that stands
 *  still for four minutes — and a round resumed the next day shouldn't record a
 *  20-hour gap. Any single pause longer than this counts as this much. */
const IDLE_CAP_MS = 45_000;

/** Stamp an action with its position in the round. Call once, at the moment the
 *  player commits a guess or a question. */
function stampAction(): { at: number; seq: number } {
  const now = Date.now();
  if (sp.lastAt > 0) sp.elapsedMs += Math.min(Math.max(0, now - sp.lastAt), IDLE_CAP_MS);
  sp.lastAt = now;
  return { at: sp.elapsedMs, seq: sp.seq++ };
}

/** Begin (or resume) timing a round. Resuming keeps the elapsed time already
 *  banked and restarts the gap clock from now, so the pause isn't counted. */
function startRoundClock(elapsedMs = 0, seq = 0): void {
  resetWickPersonality();
  sp.elapsedMs = elapsedMs;
  sp.lastAt = Date.now();
  sp.seq = seq;
}

// Round-log order (persisted UI pref): newest-first vs hottest-first.
let soloSortHottest = false;
try { soloSortHottest = localStorage.getItem("wick.solo.sort") === "hottest"; } catch { /* storage off */ }
function setSoloSort(hottest: boolean): void {
  soloSortHottest = hottest;
  try { localStorage.setItem("wick.solo.sort", hottest ? "hottest" : "recent"); } catch { /* ignore */ }
}

// ── daily persistence (localStorage) — your daily round survives a reload/exit ──
/** English rounds keep the historic key; a round in another language gets its
 *  own, so playing today in Spanish does not overwrite the English round. */
function dailyKey(n: number, lang: PlayLang = sp.lang): string { return lang === "en" ? `wick.daily.${n}` : `wick.daily.${n}.${lang}`; }
const leftKey = (code: string): string => `wick.word.${code}`;
function saveDaily(): void {
  if (sp.mode === "practice") return;
  try {
    // Keep every day's progress (today AND past puzzles) so the archive can show
    // status and any round resumes — the blobs are tiny and bounded by days played.
    localStorage.setItem(
      sp.mode === "word" ? leftKey(sp.left!.code) : dailyKey(sp.puzzleNumber),
      JSON.stringify({
        guesses: sp.guesses, replies: sp.replies, solved: sp.solved, revealed: sp.revealed,
        elapsedMs: sp.elapsedMs, seq: sp.seq,
      }),
    );
  } catch { /* storage full/disabled — play continues without persistence */ }
}

/** Archive row status for a puzzle number, from its saved round (if any). */
function dailyStatus(n: number): "solved" | "revealed" | "playing" | "none" {
  const saved = loadDaily(n);
  if (!saved) return "none";
  if (saved.solved) return "solved";
  if (saved.revealed) return "revealed";
  return saved.guesses.length > 0 || saved.replies.length > 0 ? "playing" : "none";
}
/** Today's puzzle is solved or given up, in any play language: racing is open.
 *  A friend's invite link works without it, because someone is waiting. */
function dailyOver(): boolean {
  const n = todaysDaily().puzzleNumber;
  // The round in hand counts too, for a browser that cannot save.
  if (sp.mode === "daily" && sp.puzzleNumber === n && (sp.solved || sp.revealed)) return true;
  return LANGS.some((lang) => { const r = loadRound(dailyKey(n, lang)); return !!r && (r.solved || r.revealed); });
}
function loadDaily(n: number): ReturnType<typeof loadRound> { return loadRound(dailyKey(n)); }
function loadRound(key: string): {
  guesses: Guess[]; replies: SoloReply[]; solved: boolean; revealed: boolean;
  elapsedMs: number; seq: number;
} | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw) as {
      guesses?: unknown; replies?: unknown; solved?: unknown; revealed?: unknown;
      elapsedMs?: unknown; seq?: unknown;
    };
    if (!Array.isArray(o.guesses)) return null;
    const guesses = o.guesses as Guess[];
    const replies = Array.isArray(o.replies) ? (o.replies as SoloReply[]) : [];
    return {
      guesses,
      replies,
      solved: !!o.solved,
      revealed: !!o.revealed,
      elapsedMs: typeof o.elapsedMs === "number" ? o.elapsedMs : 0,
      // Rounds saved before this shipped have no seq. Carry on past the actions
      // they do have so a resumed round can't reuse a number.
      seq: typeof o.seq === "number" ? o.seq : guesses.length + replies.length,
    };
  } catch { return null; }
}

// ── live-match state ──
const live = {
  kid: persistentKid(),
  client: null as WickMatchClient | null,
  opponentKind: null as OpponentKind | null,
  snapshot: null as StateSnapshot | null,
  guesses: [] as Guess[],
  replies: [] as { question: string; verdict: string; reply: string; pending: boolean }[],
  /** 3.9: Wick's timed clues this race, oldest first (the newest is shown). */
  clues: [] as ClueFrame[],
  opponentLeft: false,
  mode: "casual" as MatchMode,
  friendCode: undefined as string | undefined,
  /** True when THIS tab created the invite (so we show the Share affordance). */
  hosting: false,
  /** 3.3 shared start: when the next race starts (local clock ms), or null. */
  startsAt: null as number | null,
};

let clockTimer: number | null = null;
/** Polls GET /live while the Race chooser is on screen ("N racing now"). */
let liveCountTimer: number | null = null;
/** Arms the Searching screen's fallback ("race a flame now") after a wait. */
let searchFallbackTimer: number | null = null;
const app = document.querySelector<HTMLDivElement>("#app")!;

// ── DOM helpers ──
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: className, ...rest } = props;
  if (className) node.className = className;
  Object.assign(node, rest);
  for (const c of children) node.append(c);
  return node;
}
function raw(className: string, markup: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = className;
  d.innerHTML = markup;
  return d;
}
/** A box with a living Wick in it. He is built once and then moves on his own. */
function wickBox(className: string, opts: WickOptions): HTMLDivElement {
  const d = document.createElement("div");
  d.className = className;
  ensureWick(d, opts);
  return d;
}
// ── theme (light / dark / auto) ──
type ThemePref = "auto" | "light" | "dark";
function themePref(): ThemePref {
  const v = localStorage.getItem("wick.theme");
  return v === "light" || v === "dark" ? v : "auto";
}
function resolvedTheme(): "light" | "dark" {
  const p = themePref();
  if (p !== "auto") return p;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(): void {
  if (document.querySelector("#app #dive-title")) return; // the dive is always night
  document.body.className = `theme-${resolvedTheme()}`;
}
function cycleTheme(): void {
  const order: ThemePref[] = ["auto", "light", "dark"];
  const next = order[(order.indexOf(themePref()) + 1) % order.length]!;
  if (next === "auto") localStorage.removeItem("wick.theme");
  else localStorage.setItem("wick.theme", next);
  applyTheme();
}
function themeLabel(): string {
  switch (themePref()) {
    case "light": return "☀️ " + t("setLight");
    case "dark": return "🌙 " + t("setDark");
    default: return "🌗 " + t("setAuto");
  }
}
// Live-update when following the system and the OS theme flips.
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (themePref() === "auto") applyTheme();
});
function setThemePref(p: ThemePref): void {
  try {
    if (p === "auto") localStorage.removeItem("wick.theme");
    else localStorage.setItem("wick.theme", p);
  } catch { /* storage off */ }
  applyTheme();
}

// ── daily reminder (best-effort local Notification while Wick is open) ─────────
//  A plain web page can't wake a closed tab, so a genuine cross-session reminder
//  needs web-push (service worker + push server) — out of scope here. What this
//  does honestly: while Wick is open, fire ONE local notification at the chosen
//  time if today's puzzle isn't done. The Settings copy states this limit plainly.
let reminderTimer: number | null = null;

function reminderOn(): boolean {
  try { return localStorage.getItem("wick.reminder.on") === "1"; } catch { return false; }
}
function reminderTime(): string {
  try { return localStorage.getItem("wick.reminder.time") || "19:00"; } catch { return "19:00"; }
}
function setReminder(on: boolean, time?: string): void {
  try {
    if (on) localStorage.setItem("wick.reminder.on", "1");
    else localStorage.removeItem("wick.reminder.on");
    if (time) localStorage.setItem("wick.reminder.time", time);
  } catch { /* storage off */ }
  scheduleReminder();
}
/** True once today's daily is solved or revealed (so we don't nag after playing). */
function playedToday(): boolean {
  const s = dailyStatus(todaysDaily().puzzleNumber);
  return s === "solved" || s === "revealed";
}
/** Arm a one-shot timer for today's reminder time if it's still upcoming and the
 *  puzzle isn't done. Called on boot and whenever the setting changes. */
function scheduleReminder(): void {
  if (reminderTimer !== null) { window.clearTimeout(reminderTimer); reminderTimer = null; }
  if (!reminderOn()) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const parts = reminderTime().split(":");
  const h = parseInt(parts[0] ?? "", 10);
  const m = parseInt(parts[1] ?? "", 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return;
  const target = new Date();
  target.setHours(h, m, 0, 0);
  const delay = target.getTime() - Date.now();
  if (delay <= 0) return; // already past today — caught tomorrow on next open
  reminderTimer = window.setTimeout(() => {
    if (reminderOn() && !playedToday() && Notification.permission === "granted") {
      try { new Notification("Wick", { body: t("reminderBody") }); } catch { /* ignore */ }
    }
  }, delay);
}

/** Language selector for the Settings screen — switches the whole UI on change. */
function langPicker(): HTMLSelectElement {
  const sel = el("select", { class: "field" });
  for (const l of LANGS) sel.append(el("option", { value: l, selected: l === getLang() }, [LANG_LABEL[l]]));
  sel.addEventListener("change", () => { setLang(sel.value as Lang); applyLang(); rerender(screenSettings); });
  return sel;
}

function screenSettings(): void {
  clear("dark");
  const themeBtn = (p: ThemePref, label: string): HTMLElement =>
    el("button", {
      class: `seg ${themePref() === p ? "on" : ""}`,
      onclick: () => { setThemePref(p); rerender(screenSettings); },
    }, [label]);

  const musicToggle = el("button", {
    class: `toggle ${musicEnabled() ? "on" : ""}`,
    onclick: () => { setMusicEnabled(!musicEnabled()); renderMusicPill(); rerender(screenSettings); },
  }, [musicEnabled() ? t("setOn") : t("setOff")]);

  const soundToggle = el("button", {
    class: `toggle ${soundEnabled() ? "on" : ""}`,
    onclick: () => { setSoundEnabled(!soundEnabled()); rerender(screenSettings); },
  }, [soundEnabled() ? t("setOn") : t("setOff")]);

  // Play the round itself in the menu language (es/fr/it/de), or in English
  // with meanings shown (the learning mode). Takes effect on the next round.
  const playNativeToggle = el("button", {
    class: `toggle ${playNative() ? "on" : ""}`,
    onclick: () => { setPlayNative(!playNative()); rerender(screenSettings); },
  }, [playNative() ? t("setOn") : t("setOff")]);

  const notifSupported = typeof Notification !== "undefined";
  const timeInput = el("input", { class: "field time", type: "time", value: reminderTime() });
  timeInput.addEventListener("change", () => setReminder(reminderOn(), timeInput.value));

  const reminderToggle = el("button", {
    class: `toggle ${reminderOn() ? "on" : ""}`,
    onclick: () => {
      if (reminderOn()) { setReminder(false); rerender(screenSettings); return; }
      if (!notifSupported) { toast(t("notifUnsupported")); return; }
      if (Notification.permission === "granted") { setReminder(true, timeInput.value); rerender(screenSettings); return; }
      void Notification.requestPermission().then((perm) => {
        if (perm === "granted") setReminder(true, timeInput.value);
        else toast(t("notifDenied"));
        rerender(screenSettings);
      });
    },
  }, [reminderOn() ? t("setOn") : t("setOff")]);

  const children: (Node | string)[] = [
    el("div", { class: "solo-head" }, [
      el("button", { class: "icon-btn dark", onclick: goHome, title: "Home" }, ["←"]),
      el("span", { class: "solo-title dark" }, [t("settings")]),
      el("span", {}, [""]),
    ]),
    el("div", { class: "lbl" }, [t("setAppearance")]),
    el("div", { class: "seg-row" }, [themeBtn("auto", t("setAuto")), themeBtn("light", t("setLight")), themeBtn("dark", t("setDark"))]),
    el("div", { class: "lbl" }, [t("setSound")]),
    el("div", { class: "set-row" }, [el("span", { class: "set-label" }, [t("setSoundFx")]), soundToggle]),
    el("p", { class: "hint" }, [t("setSoundHint")]),
    el("div", { class: "set-row" }, [el("span", { class: "set-label" }, [t("setMusic")]), musicToggle]),
    el("p", { class: "hint" }, [t("setMusicHint")]),
    el("div", { class: "lbl" }, [t("langLabel")]),
    langPicker(),
    ...(canPlayNative() ? [
      el("div", { class: "set-row" }, [el("span", { class: "set-label" }, [t("setPlayIn", LANG_LABEL[getLang()])]), playNativeToggle]),
      el("p", { class: "hint" }, [playNative() ? t("setPlayInHintOn") : t("setPlayInHintOff")]),
    ] : [el("p", { class: "hint" }, [t("setLangHint")])]),
    el("div", { class: "lbl" }, [t("setReminder")]),
    el("div", { class: "set-row" }, [el("span", { class: "set-label" }, [t("setRemindMe")]), reminderToggle]),
  ];
  if (reminderOn()) {
    children.push(el("div", { class: "set-row" }, [el("span", { class: "set-label" }, [t("setTime")]), timeInput]));
  }
  children.push(
    el("p", { class: "hint" }, [t("setReminderHint")]),
    el("div", { class: "lbl" }, [t("setAbout")]),
    // 3.6: replay the tutorial level, or glance at the rules.
    el("button", { class: "btn secondary", onclick: () => { void playSound("tap"); startTutorial(); } }, ["🎓 " + t("tutPlayTutorial")]),
    el("button", { class: "btn secondary", onclick: () => { void playSound("tap"); screenHowTo(); } }, [t("howToPlay")]),
    el("a", { class: "btn secondary linkbtn", href: APP_STORE_URL, target: "_blank", rel: "noopener" }, [t("setGetApp")]),
    el("p", { class: "hint" }, [`Server: ${serverBase} · You are "${live.kid}".`]),
  );
  app.append(el("main", { class: "card" }, children));
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Direction of the NEXT screen change:
 *   1 — deeper into the app; the new screen enters from the right (default)
 *  -1 — back out; it enters from the left
 *   0 — the same screen re-rendering itself; crossfade, no slide
 *  clear() consumes this and resets it to 1, so a screen only ever has to opt
 *  out of the default. */
let navDir: 1 | -1 | 0 = 1;

/** Go back to the home hub — used by every back arrow and "Back home" button. */
function goHome(): void { navDir = -1; screenHome(); }

/** Re-draw the screen you are already on (a settings toggle, a theme flip)
 *  without it looking like you navigated somewhere. */
function rerender(fn: () => void): void { navDir = 0; fn(); }

/** Clear the screen. The per-screen light/dark hint is now overridden by the
 *  user's global theme preference (auto follows the OS).
 *
 *  The outgoing screen is not simply dropped: it is moved into a fixed ghost
 *  layer and animated away, so the incoming screen can slide in over it. The
 *  nodes are being discarded anyway, so re-parenting them is free. */
function clear(_hint?: "light" | "dark"): void {
  if (race.raf !== null) { cancelAnimationFrame(race.raf); race.raf = null; }
  if (clockTimer !== null) {
    window.clearInterval(clockTimer);
    clockTimer = null;
  }
  if (liveCountTimer !== null) {
    window.clearInterval(liveCountTimer);
    liveCountTimer = null;
  }
  if (searchFallbackTimer !== null) {
    window.clearTimeout(searchFallbackTimer);
    searchFallbackTimer = null;
  }
  stopTutorialTimers();
  document.querySelector("#dive-title")?.removeAttribute("id"); // leaving the dive
  applyTheme();
  // Every screen starts cold; the round renderers set it again immediately, so
  // only screens that aren't a round actually stay washed out.
  setBackdropHeat(null);

  const outgoing = Array.from(app.childNodes);
  if (outgoing.length > 0 && navDir !== 0 && !prefersReducedMotion()) {
    const ghost = el("div", { class: `screen-ghost ${navDir > 0 ? "out-left" : "out-right"}` });
    ghost.append(...outgoing);          // this also empties #app
    document.body.append(ghost);
    ghost.addEventListener("animationend", () => ghost.remove(), { once: true });
    window.setTimeout(() => ghost.remove(), 600);   // in case animationend never fires
  } else {
    app.replaceChildren();
  }

  app.classList.remove("nav-fwd", "nav-back", "nav-same");
  void app.offsetWidth;                 // force reflow so the animation restarts
  app.classList.add(navDir > 0 ? "nav-fwd" : navDir < 0 ? "nav-back" : "nav-same");
  navDir = 1;
}
function normalize(w: string): string {
  return w.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}
/** Same word ignoring accents, matching the server: "oceano" solves "océano". */
function sameWord(a: string, b: string): boolean {
  const fold = (s: string) => normalize(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss");
  return fold(a) === fold(b);
}

// ── invite links (3.1) ───────────────────────────────────────────────────────
//  Create → share a tappable link → tap to join, replacing the old "both invent and
//  type the same code" flow. Codes are app-generated (server-guaranteed unique); the
//  link opens the iOS app (Universal Link) or lands here in the web client to play.

const APP_STORE_URL = "https://apps.apple.com/app/id6777743483";

/** Per-tab identity, persisted so a reload — or a link opening a new tab — keeps the
 *  same id (reconnect parity with iOS's stored kid). */
function persistentKid(): string {
  const fresh = () => "web-" + Math.random().toString(36).slice(2, 10);
  try {
    const saved = localStorage.getItem("wick.kid");
    if (saved) return saved;
    const id = fresh();
    localStorage.setItem("wick.kid", id);
    return id;
  } catch {
    return fresh();
  }
}

/** App-generated invite code: short + unambiguous (no I/L/O/0/1). The server also
 *  guarantees uniqueness — a collision comes back as `code_taken` and we regenerate. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function genCode(len = 5): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]!;
  }
  return s;
}

/** The tappable invite URL — opens the iOS app via the Universal Link, or lands in
 *  this web client to play. Same origin, so it's guesswick.com in production. */
function inviteURL(code: string, mode: "race"): string {
  return `${location.origin}/p/${code}?m=${mode}`;
}

/** Share the invite via the native share sheet, falling back to the clipboard. */
/** A QR code of an invite URL — lets a friend in the same room scan to join, no
 *  typing. Filled asynchronously so the DOM node can be returned synchronously. */
function qrImage(url: string, size = 168): HTMLImageElement {
  const img = el("img", { class: "qr", width: size, height: size, alt: "Scan to join" });
  qrToDataURL(url, { margin: 1, width: size * 2 })
    .then((d) => { img.src = d; })
    .catch(() => { /* QR is a bonus; the link + code still work */ });
  return img;
}

async function shareInvite(url: string, text: string): Promise<void> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text, url });
      return;
    } catch (e) {
      if ((e as { name?: string }).name === "AbortError") return; // user cancelled
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Invite link copied. Send it to your friend!");
  } catch {
    toast("Couldn't copy. Long-press the link to copy it.");
  }
}

// ════════════════════════════════════════════════════════════════════════════
//  HOME MENU
// ════════════════════════════════════════════════════════════════════════════

function screenHome(): void {
  clear("light");
  // Leaving a Leave a Word link: a refresh should stay on Home.
  if (new URLSearchParams(location.search).has("w")) history.replaceState(null, "", "/");
  const today = todaysDaily();

  const tile = (
    cls: string,
    icon: HomeIcon,
    title: string,
    sub: string,
    onclick: () => void,
  ): HTMLElement =>
    el("button", { class: `tile ${cls}`, onclick: () => { void playSound("tap"); onclick(); } }, [
      el("div", { class: "tile-icon" }, [homeIcon(icon)]),
      el("div", { class: "tile-title" }, [title]),
      el("div", { class: "tile-sub" }, [sub]),
    ]);

  app.append(
    el("main", { class: "home-wrap" }, [
      // 3.8: Wick is the first thing on the page, big enough that his faces read.
      wickBox("home-mascot", { score: null, size: 150, id: "home", showcase: true }),
      el("h1", { class: "home-title" }, ["Wick"]),
      landingHeader(),
      ...(shouldAutoStart(storageKeys(), tutorialDone()) ? [howToStrip()] : []),

      // Today's puzzle hero card: the play button is the biggest thing on the page.
      el("button", { class: "today-card", onclick: () => { void playSound("tap"); startDaily(); } }, [
        el("div", { class: "today-text" }, [
          el("div", { class: "today-num" }, [`#${today.puzzleNumber}`]),
          el("div", { class: "today-h" }, [t("todaysPuzzle")]),
          el("div", { class: "today-sub" }, [t("homeGuessWord")]),
        ]),
        el("div", { class: "today-play" }, [homeIcon("play"), el("span", {}, [t("playNow")])]),
      ]),

      // grid: the live race leads
      el("div", { class: "menu-grid" }, [
        raceTile(),
        tile("practice", "dice", t("practice"), t("homePlayAnytime"), startPractice),
        tile("past", "clock", t("pastPuzzles"), t("homeReplayAnyDay"), screenArchive),
        tile("stats", "bars", t("statsTitle"), t("statsChip"), screenStats),
        tile("board", "trophy", t("boardOpen"), t("boardChip"), () => { void screenBoard(); }),
      ]),

      // Footer: plain links, one row that wraps on a phone.
      el("nav", { class: "home-foot" }, [
        el("button", { class: "foot-link", onclick: () => rerender(() => { cycleTheme(); screenHome(); }) }, [themeLabel()]),
        el("button", { class: "foot-link", onclick: () => { void playSound("tap"); screenHowTo(); } }, [t("howToPlay")]),
        el("button", { class: "foot-link", onclick: screenSettings }, [t("settings")]),
        // 3.5: on Android, Install replaces the App Store link (see pwa.ts).
        el("a", { class: "foot-link get-app-btn", href: APP_STORE_URL, target: "_blank", rel: "noopener" }, [t("getApp")]),
        el("button", { class: "foot-link install-btn", onclick: () => void promptInstall() }, [t("installApp")]),
        el("a", { class: "foot-link", href: "https://github.com/jasonepage/Wick", target: "_blank", rel: "noopener" }, [t("sourceCode")]),
        el("a", { class: "foot-link foot-by", href: "https://jasonepage.github.io", target: "_blank", rel: "noopener" }, [t("madeBy", "Jason Page")]),
      ]),
    ]),
  );
}

type HomeIcon = "lock" | "play" | "flag" | "dice" | "clock" | "bars" | "trophy" | "speaker" | "speakerOff";

/** Small one color icons drawn inline, so they look the same on every
 *  computer and phone (emoji do not). They take the text color. */
function homeIcon(name: HomeIcon): SVGSVGElement {
  const paths: Record<HomeIcon, string> = {
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
    dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor" stroke="none"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    bars: '<path d="M5 20V12"/><path d="M12 20V5"/><path d="M19 20v-6"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5v1.5A3 3 0 0 0 7.5 10"/><path d="M17 6h2.5v1.5a3 3 0 0 1-3 2.5"/><path d="M12 14v3"/><path d="M8.5 20h7"/><path d="M10 17h4v3"/>',
    speaker: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="none"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    speakerOff: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="none"/><path d="M15.5 9.5l5 5"/><path d="M20.5 9.5l-5 5"/>',
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths[name];
  return svg;
}

/** The landing header: what Wick is, who made it, and where to get the app.
 *  Always on Home, so a cold visitor (a stream's chat, a shared link) knows
 *  what they landed on before anything starts. */
function landingHeader(): HTMLElement {
  return el("header", { class: "landing" }, [
    el("p", { class: "landing-tag" }, [t("landingTagline")]),
    el("p", { class: "landing-sub" }, [t("landingSub")]),
  ]);
}

/** Three steps and the tutorial, for a browser that has never played. */
function howToStrip(): HTMLElement {
  const step = (icon: string, text: string): HTMLElement =>
    el("div", { class: "strip-step" }, [el("span", { class: "strip-icon" }, [icon]), el("span", {}, [text])]);
  return el("section", { class: "howto-strip" }, [
    step("🎯", t("stripGuess")),
    step("💬", t("stripAsk")),
    step("🏆", t("stripWin")),
    el("button", { class: "btn primary strip-tut", onclick: () => { void playSound("tap"); startTutorial(); } }, ["🎓 " + t("tutTryShort")]),
  ]);
}

function toast(msg: string): void {
  const t = el("div", { class: "toast" }, [msg]);
  app.append(t);
  window.setTimeout(() => t.classList.add("show"), 10);
  window.setTimeout(() => {
    t.classList.remove("show");
    window.setTimeout(() => t.remove(), 300);
  }, 3200);
}

// ════════════════════════════════════════════════════════════════════════════
//  SINGLE PLAYER (daily / practice)
// ════════════════════════════════════════════════════════════════════════════

/** Enter a daily puzzle (today OR an archived past day — same board, same
 *  per-puzzle persistence, keyed by puzzle number). */
function enterDailyPuzzle(puzzleNumber: number, word: DailyWord): void {
  track("daily_start", { n: puzzleNumber });
  sp.mode = "daily";
  sp.lang = playLang();
  sp.secret = wordText(word, sp.lang);
  sp.secretWord = word;
  sp.puzzleNumber = puzzleNumber;
  const saved = loadDaily(sp.puzzleNumber);
  sp.guesses = saved?.guesses ?? [];
  sp.replies = saved?.replies ?? [];
  sp.solved = saved?.solved ?? false;
  startRoundClock(saved?.elapsedMs ?? 0, saved?.seq ?? 0);
  sp.practiceIndex = -1;
  sp.revealed = saved?.revealed ?? false;
  screenSolo();
  // Finish scoring any guess that was still "…" when the tab closed.
  for (const g of sp.guesses) {
    if (!g.correct && g.warmth === null) {
      fetchWarmth(httpBase, sp.secret, g.word, sp.lang).then((r) => applyGuessWarmth(g, r));
    }
  }
}

function startDaily(): void {
  const today = todaysDaily();
  enterDailyPuzzle(today.puzzleNumber, today.word);
}

function startArchivePuzzle(p: PastPuzzle): void {
  enterDailyPuzzle(p.puzzleNumber, p.word);
}

/** Apply a fetched warmth result to a guess. A non-word (typo/keyboard mash) is
 *  rejected: the guess is removed and Wick shrugs — matching iOS, which can't
 *  score a word it doesn't know. */
function applyGuessWarmth(
  g: Guess,
  result: WarmthResult | "not_a_word" | null,
  /** Only a guess the player just typed should make a noise. Resuming a saved
   *  puzzle re-scores every unfinished guess at once, and that must stay silent. */
  announce = false,
  /** The words sent as `near`, so the answer can be matched back to them. */
  near: readonly string[] = [],
): void {
  const previousBest = sp.guesses
    .filter((x) => x !== g && x.warmth !== null)
    .reduce<number | null>((best, x) => best === null ? (x.warmth as number) * 100 : Math.max(best, (x.warmth as number) * 100), null);
  if (result === "not_a_word") {
    const i = sp.guesses.indexOf(g);
    if (i >= 0) sp.guesses.splice(i, 1);
    toast(t("notAWordToast"));
  } else if (sp.mode === "word" && (result === null || result.word)) {
    const i = sp.guesses.indexOf(g);
    if (i < 0 || sp.solved || sp.revealed) return; // another round, or already over
    if (result === null) {
      // Never show a wrong "freezing" here: only the server knows if it was right.
      sp.guesses.splice(i, 1);
      toast(t("leaveOffline"));
    } else {
      // Anything typed while this was on its way does not count.
      sp.guesses.splice(0, i);
      g.warmth = 1;
      g.correct = true;
      sp.secret = result.word!;
      celebrateSolve();
      void sendLeftResult();
    }
  } else if (result === null) {
    g.warmth = 0;
  } else {
    g.warmth = Math.max(0, Math.min(1, result.score / 100));
    g.rank = result.rank; // enables the "#N" rank readout (parity with iOS)
    // Answer with the matching rung of the iOS pitch ladder: cold guesses reply
    // low, boiling ones reply high.
    if (announce) playGuessTone(g.warmth);
    if (announce) {
      const score = g.warmth * 100;
      // 3.9: one small signal. Scored from this guess's own results, so a
      // reply that lands late still reads the guesses that came before it.
      const older = sp.guesses.slice(sp.guesses.indexOf(g) + 1).filter((x) => x.warmth !== null);
      const sims = result.near;
      g.signal = classifySignal({
        prior: older.map((x) => (x.warmth as number) * 100).reverse(),
        score,
        similarity: sims
          ? older.slice(0, ROUTE.recentWindow).map((x) => {
              const i = near.indexOf(x.word);
              return i >= 0 ? sims[i] ?? null : null;
            })
          : null,
      });
      g.hit = hitMoment(older.map((x) => (x.warmth as number) * 100).reverse(), score);
      const isNewBest = previousBest === null || score > previousBest;
      sp.coldReactionStreak = isNewBest ? 0 : sp.coldReactionStreak + 1;
      const directed = reactionForGuess(sp.personality, {
        word: g.word,
        score,
        previousBest,
        guessCount: sp.guesses.length,
        coldStreak: sp.coldReactionStreak,
      });
      // 3.9: Wick talks back. His line takes the slot, and he acts it out with
      // the same faces and clips as his other beats.
      const talk = g.signal ? talkBack(sp.talk, g.signal, sp.guesses.length) : null;
      g.talkKey = talk?.key ?? null;
      const reaction: WickReaction | null = !talk ? directed
        : directed ? { ...directed, line: undefined }
        : { kind: talk.clip, face: talk.face, poke: false, durationMs: 1300, reason: `the ${g.signal} signal` };
      playWickReaction(reaction, g.word);
      // 3.8 motion: every scored guess plays one clip; a personality beat
      // picks its own clip, otherwise the temperature's entrance plays.
      sp.wickCue = { seq: sp.wickCue.seq + 1, kind: reaction?.kind ?? null };
    }
  }
  saveDaily();
  renderSolo();
  if (announce && g.hit && sp.guesses[0] === g) playHit(g.hit);
}

/** A big jump's moment: the gain flies up off the warmth chip, the board gives a
 *  bounce, and the biggest ones throw gold sparks. It lives on the page body, so
 *  a board redraw cannot cut it off. Reduce Motion keeps the gain on the signal
 *  line and skips the rest. Sound follows the player's Sound switch. */
function playHit(hit: Hit): void {
  const chip = document.querySelector<HTMLElement>("#latest .chip");
  if (!chip) return;
  if (hit.tier >= 2) void playSound(hit.tier === 3 ? "closest" : "sparkle");
  if (hit.tier === 3) buzz([20, 30, 40]);
  if (prefersReducedMotion()) return;
  chip.classList.add("pop");
  const hero = document.querySelector<HTMLElement>("#hero");
  if (hero) { hero.classList.remove("hit-pop"); void hero.offsetWidth; hero.classList.add("hit-pop"); }
  // It starts above the word, so it never covers what the player just typed.
  const box = (document.querySelector<HTMLElement>("#latest .word") ?? chip).getBoundingClientRect();
  const fx = el("div", { class: `hit-fx tier-${hit.tier}` }, [`+${hit.gain}\u00B0`]);
  fx.setAttribute("aria-hidden", "true");
  // In the dive the tile is still flying in under his face, so it goes beside him.
  const tile = document.querySelector<HTMLElement>("#latest:has(.dive-tile)")?.getBoundingClientRect();
  fx.style.left = `${tile ? tile.right - 48 : box.left + box.width / 2}px`;
  fx.style.top = `${(tile ?? box).top - 26}px`;
  if (hit.tier === 3) {
    const sparks = 10;
    for (let i = 0; i < sparks; i++) {
      const spark = el("i", { class: "hit-spark" });
      const angle = (i / sparks) * 2 * Math.PI;
      spark.style.setProperty("--dx", `${Math.round(Math.cos(angle) * 110)}px`);
      spark.style.setProperty("--dy", `${Math.round(Math.sin(angle) * 80)}px`);
      fx.append(spark);
    }
  }
  document.body.append(fx);
  window.setTimeout(() => fx.remove(), 1200);
}

function startPractice(): void {
  track("practice_start");
  const picked = randomPracticeAt();
  const w: DailyWord = picked.word;
  sp.mode = "practice";
  sp.lang = playLang();
  sp.secret = wordText(w, sp.lang);
  sp.secretWord = w;
  sp.puzzleNumber = 0;
  sp.guesses = [];
  sp.replies = [];
  startRoundClock();
  sp.practiceIndex = picked.index;
  sp.solved = false;
  sp.revealed = false;
  screenSolo();
}

function looksLikeQuestion(s: string, lang: PlayLang = sp.lang): boolean {
  if (s.endsWith("?") || s.endsWith("？") || s.startsWith("¿")) return true;
  // Chinese has no spaces: a question particle, or anything longer than a
  // word, is a question. Guesses are one to four characters.
  if (lang === "zh" && (s.includes("吗") || s.includes("是不是") || s.includes("有没有") || s.length > 5)) return true;
  if (/\s/.test(s.trim())) {
    // More than one word in a round played in another language is a question,
    // never a guess: a guess is always a single word.
    if (lang !== "en") return true;
  }
  return /^(is|are|does|do|can|could|will|would|has|have|had|was|were|should|am|whats|what|why|how|who|whom|where|when|which|any)\b/i.test(s);
}

/** The placeholder reply while Wick works out an answer. */
const THINKING = "Wick is thinking…";
/** True while the newest Ask Wick question in the solo round is waiting for its answer. */
function soloThinking(): boolean {
  const r = sp.replies[0];
  return !!r && !r.verdict && r.reply === THINKING;
}

function showKeeper(verdict: string, reply: string, question = ""): void {
  const box = document.querySelector<HTMLDivElement>("#keeper");
  if (!box) return;
  const kind = verdict.toLowerCase().replace(/[^a-z]/g, "");
  const children: (Node | string)[] = [];
  if (verdict) children.push(el("span", { class: `kbadge ${kind}` }, [verdictLabel(verdict)]));
  if (reply) children.push(el("span", { class: "kreply" }, [reply]));
  // A rejected / invalid input ("Won't say") gets the grey Wick (Calm face);
  // while the answer is on its way he wears Focus, studying the question.
  const neutral = kind === "wontsay";
  const focus = !verdict && reply === THINKING;
  // Reuse the Wick already in the box, so he doesn't snap when the screen re-renders.
  const wick = box.querySelector<HTMLDivElement>(".kwick") ?? el("div", { class: "kwick" });
  ensureWick(wick, { score: null, neutral, focus, size: 40, id: "kw" });
  box.replaceChildren(wick, ...(DIVE && question ? [el("span", { class: "kask" }, [question])] : []), el("span", { class: "kbody" }, children));
  box.classList.add("show");
}

// ════════════════════════════════════════════════════════════════════════════
//  LEAVE A WORD: pick a word, share one link, see how each friend found it.
//  Nobody has to be online at the same time. Server: wick-api/src/leftwords.ts
// ════════════════════════════════════════════════════════════════════════════

const LEAVE_NAME_KEY = "wick.leave.name";
/** How many finished plays this player has already looked at, per word. */
function stored(key: string): string { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } }
function store(key: string, v: string): void { try { localStorage.setItem(key, v); } catch { /* storage off */ } }

const soloTarget = (): RoundTarget => (sp.mode === "word" ? { code: sp.left!.code } : sp.secret);
const leftURL = (code: string): string => `${location.origin}/w/${code}`;
const leftBy = (v: LeftView): string => t("leaveFrom", v.from || t("leaveSomeone"));

function leaveProblem(reason: string): string {
  switch (reason) {
    case "bad_word": return t("leaveBadWord");
    case "bad_text": return t("leaveBadText");
    case "hook_leaks": return t("leaveHookLeaks");
    case "gone": return t("leaveGone");
    default: return t("leaveOffline");
  }
}

function leaveHead(title: string): HTMLElement {
  return el("div", { class: "solo-head" }, [
    el("button", { class: "icon-btn dark", onclick: goHome, title: t("backHome") }, ["←"]),
    el("span", { class: "solo-title dark" }, [title]),
    el("span", {}, [""]),
  ]);
}

function leaveField(label: string, max: number, value = ""): HTMLInputElement {
  const f = el("input", { class: "field", placeholder: label, maxLength: max, value, autocomplete: "off" });
  f.setAttribute("aria-label", label);
  return f;
}

/** Pick a word. `re` is the code of the word this one answers. */
function screenLeave(re?: string): void {
  clear("dark");
  const word = leaveField(t("leaveWordPh"), 64);
  const name = leaveField(t("leaveNamePh"), 24, stored(LEAVE_NAME_KEY));
  const hook = leaveField(t("leaveHookPh"), 80);
  const make = el("button", { class: "btn primary", type: "submit" }, [t("leaveMake")]);
  const form = el("form", { class: "leave-form" }, [word, name, hook, make]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!word.value.trim() || make.disabled) return;
    make.disabled = true;
    store(LEAVE_NAME_KEY, name.value.trim());
    void leaveWord(httpBase, { word: word.value, lang: playLang(), from: name.value, hook: hook.value, kid: live.kid, re }).then((r) => {
      make.disabled = false;
      if (!form.isConnected) return;
      if (r.ok) void screenLeft(r.code);
      else toast(leaveProblem(r.reason));
    });
  });
  const mine = el("div", { class: "leave-list" });
  app.append(el("main", { class: "card" }, [
    leaveHead(t("leaveTile")),
    wickBox("leave-wick", { score: null, size: 96, id: "leave" }),
    el("p", { class: "center" }, [t("leaveIntro")]),
    form,
    mine,
  ]));
  word.focus();
  void myLeftWords(httpBase, live.kid).then((r) => {
    if (!r.ok || r.words.length === 0) return;
    mine.append(
      el("div", { class: "lbl" }, [t("leaveMine")]),
      ...r.words.map((w) => el("button", { class: "arch-row", onclick: () => void screenLeft(w.code) }, [
        el("span", {}, [w.word]),
        el("span", { class: "muted" }, [t("leaveFinished", w.plays)]),
      ])),
    );
  });
}

/** Open a link: the results for its sender and anyone finished, else the round. */
async function screenLeft(code: string): Promise<void> {
  clear("dark");
  const card = el("main", { class: "card" }, [leaveHead(t("leaveTile")), el("p", { class: "hint center" }, ["…"])]);
  app.append(card);
  const r = await openLeft(httpBase, code, live.kid);
  if (!card.isConnected) return; // moved on while it loaded
  if (!r.ok) {
    card.replaceChildren(leaveHead(t("leaveTile")), el("p", { class: "center" }, [leaveProblem(r.reason)]),
      el("button", { class: "btn primary", onclick: goHome }, [t("backHome")]));
    return;
  }
  const v = r.view;
  if (v.mine || v.done) { drawLeftResults(card, v); return; }

  const saved = loadRound(leftKey(v.code));
  if (saved && (saved.solved || saved.guesses.length + saved.replies.length > 0)) { playLeft(v, saved); return; }
  const name = leaveField(t("leaveNamePh"), 24, stored(LEAVE_NAME_KEY));
  const form = el("form", { class: "leave-form" }, [name, el("button", { class: "btn primary", type: "submit" }, [t("leaveStart")])]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    store(LEAVE_NAME_KEY, name.value.trim());
    void playSound("tap");
    playLeft(v, null);
  });
  card.replaceChildren(
    leaveHead(t("leaveTile")),
    wickBox("leave-wick", { score: null, size: 120, id: "left" }),
    el("h2", { class: "center" }, [leftBy(v)]),
    ...(v.hook ? [el("p", { class: "leave-hook" }, [`“${v.hook}”`])] : []),
    el("p", { class: "center" }, [t("landingSub")]),
    form,
    el("p", { class: "hint" }, [t("leaveSeenBy")]),
  );
}

function playLeft(v: LeftView, saved: ReturnType<typeof loadRound>): void {
  sp.mode = "word";
  sp.left = v;
  sp.lang = v.lang as PlayLang;
  sp.secretWord = null;
  sp.puzzleNumber = 0;
  sp.practiceIndex = -1;
  // A guess still waiting for its score when the tab closed is typed again.
  sp.guesses = (saved?.guesses ?? []).filter((g) => g.warmth !== null);
  sp.replies = (saved?.replies ?? []).filter((r) => r.verdict);
  sp.solved = saved?.solved ?? false;
  sp.revealed = false;
  sp.secret = sp.solved ? sp.guesses[0]?.word ?? "" : "";
  startRoundClock(saved?.elapsedMs ?? 0, saved?.seq ?? 0);
  screenSolo();
  if (sp.solved) void sendLeftResult(); // solved, but the result never arrived
}

/** Tell the server this round is over. Returns its view, now with the word. */
async function sendLeftResult(gu = false): Promise<LeftView | null> {
  const code = sp.left!.code;
  const guesses = [...sp.guesses].reverse().filter((g) => g.warmth !== null).map((g) => ({ w: g.word, s: (g.warmth as number) * 100 }));
  const send = (name: string) => finishLeft(httpBase, code, { kid: live.kid, name, guesses, q: sp.replies.length, gu });
  let r = await send(stored(LEAVE_NAME_KEY));
  if (!r.ok && r.reason === "bad_text") r = await send(""); // a name it won't show: count the round anyway
  if (!r.ok) { toast(leaveProblem(r.reason)); return null; }
  return r.view;
}

/** The word is on the server, so giving up has to ask for it. */
async function giveUpLeft(): Promise<void> {
  const code = sp.left!.code;
  const v = await sendLeftResult(true);
  if (!v?.word || sp.mode !== "word" || sp.left?.code !== code || sp.solved) return;
  sp.secret = v.word;
  sp.revealed = true;
  void playSound("gaveup");
  saveDaily();
  renderSolo();
}

/** The end-of-round buttons for a left word. */
function leftActions(): HTMLElement[] {
  const code = sp.left!.code;
  return [
    el("button", { class: "btn primary", onclick: () => { void playSound("tap"); screenLeave(code); } }, [t("leaveBack")]),
    el("button", { class: "btn secondary", onclick: () => void screenLeft(code) }, [t("leaveResults")]),
  ];
}

function leftPlayEl(p: LeftPlay): HTMLElement {
  return el("section", { class: "leave-play" }, [
    el("div", { class: "leave-play-head" }, [
      el("strong", {}, [p.name || t("leaveSomeone")]),
      el("span", { class: "muted" }, [`${p.gu ? `🏳️ ${t("boardGaveUp")} · ` : ""}${t("leaveLine", p.g, p.q)}`]),
    ]),
    el("div", { class: "leave-path" }, p.path.map((x) => {
      const step = el("span", { class: "leave-step" }, [x.w]);
      step.style.borderColor = scoreColor(x.s);
      return step;
    })),
  ]);
}

function drawLeftResults(card: HTMLElement, v: LeftView): void {
  const plays = [...(v.plays ?? [])].reverse(); // newest first
  const total = v.total ?? plays.length;
  const share = el("button", { class: "btn primary", onclick: () => void shareInvite(leftURL(v.code), t("leaveShareText")) }, [t("leaveShare")]);
  card.replaceChildren(
    leaveHead(t("leaveTile")),
    wickBox("leave-wick", { score: null, size: 84, id: "left" }),
    el("h2", { class: "center" }, [v.mine ? t("leaveReady") : leftBy(v)]),
    el("p", { class: "center" }, [v.mine ? `"${v.word ?? ""}"` : `${t("theWordWas")} "${v.word ?? ""}".`]),
    ...(v.mine
      ? [share, el("p", { class: "leave-link" }, [leftURL(v.code)]), el("p", { class: "hint" }, [t("leaveReadySub")])]
      : [el("button", { class: "btn primary", onclick: () => screenLeave(v.code) }, [t("leaveBack")])]),
    ...(total > plays.length ? [el("p", { class: "hint center" }, [`${t("leaveFinished", total)} · ${t("leaveLatest", plays.length)}`])] : []),
    ...(plays.length ? plays.map(leftPlayEl) : [el("p", { class: "hint center" }, [t("leaveNobody")])]),
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  ARCHIVE (past puzzles) — replay any past daily, newest first, like iOS
// ════════════════════════════════════════════════════════════════════════════

function screenArchive(): void {
  clear("dark");
  const puzzles = pastPuzzles();
  const dateFmt = (d: Date) => d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

  const rows = puzzles.map((p) => {
    const status = dailyStatus(p.puzzleNumber);
    const mark =
      status === "solved"
        ? el("span", { class: "arch-status solved", title: "Solved" }, ["✓"])
        : status === "revealed"
          ? el("span", { class: "arch-status revealed", title: "Revealed" }, ["⚑"])
          : status === "playing"
            ? el("span", { class: "arch-status playing", title: "In progress" }, ["•"])
            : el("span", { class: "arch-status none", title: "Not played" }, ["›"]);
    return el("button", { class: "arch-row", onclick: () => startArchivePuzzle(p) }, [
      el("div", { class: "arch-text" }, [
        el("div", { class: "arch-num" }, [t("dailyTitle", p.puzzleNumber)]),
        el("div", { class: "arch-date" }, [dateFmt(p.date)]),
      ]),
      mark,
    ]);
  });

  app.append(
    el("main", { class: "card" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn", onclick: goHome, title: "Home" }, ["←"]),
        el("span", { class: "solo-title" }, [t("pastPuzzles")]),
        el("span", {}, [""]),
      ]),
      puzzles.length === 0
        ? el("p", { class: "hint center" }, [t("archiveEmpty")])
        : el("div", { class: "arch-list" }, rows),
    ]),
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  STATISTICS (local daily stats — parity with iOS StatsView)
// ════════════════════════════════════════════════════════════════════════════

/** 3.6: the last board fetched, so the end card can show the player's place. */
let lastBoard: BoardSnapshot | null = null;
let boardFetching = false;

/** Today's finished daily for the board: the first result remembered, or,
 *  for a round finished before 3.6, one rebuilt from the saved round (any
 *  language; a give-up wins over a solve). Null if today isn't finished. */
function boardResultToday(): BoardResult | null {
  const n = todaysDaily().puzzleNumber;
  const r = recordedResult(n);
  if (r) return r;
  const found: BoardResult[] = [];
  for (const lang of ["en", "es", "fr", "it", "de", "zh"] as PlayLang[]) {
    let saved = null;
    try { const raw = localStorage.getItem(dailyKey(n, lang)); saved = raw ? JSON.parse(raw) as { guesses?: unknown[]; solved?: boolean; revealed?: boolean; elapsedMs?: number } : null; } catch { saved = null; }
    if (!saved || !Array.isArray(saved.guesses) || !(saved.solved || saved.revealed)) continue;
    const ms = typeof saved.elapsedMs === "number" ? saved.elapsedMs : 0;
    if (ms <= 0) continue;
    found.push({ n, g: saved.guesses.length, ms, lang, gu: !saved.solved });
  }
  const pick = found.find((x) => x.gu) ?? found[0] ?? null;
  if (pick) recordResult(pick);
  return pick;
}

/** 3.6: today's race board. */
async function screenBoard(): Promise<void> {
  clear("dark");
  const n = todaysDaily().puzzleNumber;
  const body = el("div", { class: "board-body" }, [el("p", { class: "hint center" }, ["…"])]);
  app.append(
    el("main", { class: "card" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn dark", onclick: goHome, title: "Home" }, ["←"]),
        el("span", { class: "solo-title dark" }, [t("boardTitle")]),
        el("span", {}, [""]),
      ]),
      body,
    ]),
  );
  const draw = (b: BoardSnapshot | null): void => {
    lastBoard = b;
    if (!b) { body.replaceChildren(el("p", { class: "hint center" }, [t("boardOffline")])); return; }
    const mine = myBoardId(n);
    const name = myBoardName();
    const rows = b.top.map((r) =>
      el("div", { class: `board-row${r.rank <= 3 ? " top3" : ""}${r.id === mine ? " me" : ""}` }, [
        el("span", { class: "board-rank" }, [String(r.rank)]),
        el("span", { class: "board-name" }, [
          el("span", { class: "board-name-text" }, [`${BOARD_FLAG[r.lang] ?? ""} ${r.name}`]),
          ...(r.id === mine ? [el("b", { class: "board-you" }, [t("boardYou")])] : []),
        ]),
        el("span", { class: "board-num" }, [r.gu ? "🏳️" : String(r.g + r.h)]),
        el("span", { class: "board-num dim" }, [fmtBoardTime(r.ms)]),
      ]));
    const reroll = el("button", { class: "btn secondary sm", onclick: async () => {
      void playSound("tap");
      reroll.setAttribute("disabled", "");
      await rerollBoardName(httpBase, n, live.kid);
      draw(await fetchBoard(httpBase, n));
    } }, ["🎲 " + t("boardNewName")]);
    const toPost = !b.me && notSubmitted(n) ? boardResultToday() : null;
    const submitBtn = toPost ? el("button", { class: "btn primary", onclick: async () => {
      void playSound("tap");
      submitBtn?.setAttribute("disabled", "");
      await submitBoard(httpBase, toPost, live.kid);
      draw(await fetchBoard(httpBase, n));
    } }, ["📤 " + t("boardSubmit")]) : null;
    body.replaceChildren(
      el("div", { class: "board-you-card" }, [
        el("div", { class: "board-you-line" }, [
          b.me ? t("boardRankLine", b.me.rank, b.total)
            : toPost ? t("boardYourResult")
            : !notSubmitted(n) ? t("boardWaiting")
            : t("boardSolveFirst"),
        ]),
        ...(toPost && submitBtn ? [
          el("div", { class: "board-you-stats" }, [toPost.gu ? `🏳️ ${t("boardGaveUp")}` : `${t("boardColGuesses")} ${toPost.g} · ${t("boardColTime")} ${fmtBoardTime(toPost.ms)}`]),
          submitBtn,
          el("div", { class: "hint" }, [t("boardSubmitNote")]),
        ] : []),
        ...(b.me ? [el("div", { class: "board-you-stats" }, [b.me.gu ? `🏳️ ${t("boardGaveUp")}` : `${t("boardColGuesses")} ${b.me.g + b.me.h} · ${t("boardColTime")} ${fmtBoardTime(b.me.ms)}`])] : []),
        ...(name ? [el("div", { class: "board-name-row" }, [el("span", { class: "hint" }, [t("boardRacingAs", name)]), reroll])] : []),
      ]),
      el("p", { class: "hint" }, [t("boardRules")]),
      el("div", { class: "board-head" }, [
        el("span", {}, [t("boardPlayers", b.total)]),
        el("span", { class: "board-num" }, [t("boardColGuesses")]),
        el("span", { class: "board-num" }, [t("boardColTime")]),
      ]),
      ...(rows.length ? rows : [el("p", { class: "hint center" }, [t("boardEmpty")])]),
    );
  };
  draw(await fetchBoard(httpBase, n));
}

function screenStats(): void {
  clear("dark");
  const s = computeStats(todaysDaily().puzzleNumber);

  const statTile = (num: string, cap: string): HTMLElement =>
    el("div", { class: "stat-tile" }, [
      el("div", { class: "stat-num" }, [num]),
      el("div", { class: "stat-cap" }, [cap]),
    ]);

  const distRows = s.distribution.map((b) => {
    const bar = el("i");
    bar.style.width = `${Math.round((b.count / s.maxBucketCount) * 100)}%`;
    return el("div", { class: "dist-row" }, [
      el("span", { class: "dist-lbl" }, [b.label]),
      el("span", { class: "dist-bar" }, [bar]),
      el("span", { class: "dist-count" }, [String(b.count)]),
    ]);
  });

  app.append(
    el("main", { class: "card" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn dark", onclick: goHome, title: "Home" }, ["←"]),
        el("span", { class: "solo-title dark" }, [t("statsTitle")]),
        el("span", {}, [""]),
      ]),
      el("div", { class: "stats-grid" }, [
        statTile(String(s.played), t("statsPlayed")),
        statTile(`${s.winPct}%`, t("statsWinRate")),
        statTile(String(s.currentStreak), t("statsCurStreak")),
        statTile(String(s.maxStreak), t("statsMaxStreak")),
      ]),
      s.wins > 0
        ? el("div", { class: "dist-wrap" }, [
            el("div", { class: "lbl" }, [t("statsDist")]),
            ...distRows,
          ])
        : el("p", { class: "hint center" }, [t("statsEmpty")]),
      el("button", { class: "btn primary", onclick: () => { void playSound("tap"); void screenBoard(); } }, ["🏆 " + t("boardOpen")]),
    ]),
  );
}

/** Prebuilt yes/no questions the player can tap instead of typing (parity with iOS). */
/** How many suggestions are visible at once when the panel is open. Four fits
 *  without pushing the give-up link and the log below the fold, and a short list
 *  reads as a prompt rather than a menu to study. */
const SUGGEST_VISIBLE = 4;
/** How many the day draws from. Re-opening the panel walks a window through
 *  these, so a player who does not like this four can ask for another four. */
const SUGGEST_POOL = 10;

/** Collapsed by default — the suggestions are a safety net for a stuck player,
 *  not the main event, and six permanent chips made the empty board look like a
 *  menu. Matches the iOS "Need ideas to ask Wick?" disclosure. */
let suggestOpen = false;
/** Advances every time the panel is opened, so each open shows a fresh four. */
let suggestOffset = 0;

/** The day seed for the starter set. `dayIndex = puzzleNumber + 8000` mirrors
 *  WordBank.dailyNumber(), so a given calendar day seeds the same way here as it
 *  does in the app. Practice rounds seed off the pool index instead, so a
 *  practice word does not silently inherit today's daily set. */
function starterSeed(): number {
  return sp.mode === "daily" ? sp.puzzleNumber + 8000 : 500_000 + sp.practiceIndex;
}

/** Ask Wick a question in the solo round (shared by the input and the suggestion chips). */
function askSolo(text: string): void {
  const q = text.trim();
  if (!q || sp.solved || sp.revealed) return;
  // The round's earlier answers, oldest first (sp.replies is newest first).
  const history = sp.replies
    .filter((x) => x.verdict && x.verdict !== "Won't say")
    .slice(0, 12)
    .reverse()
    .map((x) => ({ q: x.question, v: x.verdict }));
  const r: SoloReply = { question: q, verdict: "", reply: THINKING, ...stampAction() };
  sp.replies.unshift(r);
  showKeeper("", THINKING, q);
  renderSolo();
  askKeeper(httpBase, soloTarget(), q, sp.lang, sp.secretWord?.en, history).then((ans) => {
    if (ans) { r.verdict = ans.verdict; r.reply = ans.reply; showKeeper(ans.verdict, ans.reply, q); }
    else { r.reply = "Wick is quiet right now."; showKeeper("", "Wick is quiet right now.", q); }
    if (ans) {
      const reaction = reactionForQuestion(q);
      playWickReaction(reaction, q);
      if (reaction) sp.wickCue = { seq: sp.wickCue.seq + 1, kind: "question" };
    }
    saveDaily();
    renderSolo();
  });
}

/** Tappable suggested questions, behind a disclosure. Questions already asked
 *  retire from the pool; the whole block disappears once the round is over. */
function renderSuggest(over: boolean): void {
  const box = document.querySelector<HTMLDivElement>("#suggest");
  if (!box) return;
  if (over) { box.replaceChildren(); suggestOpen = false; return; }

  const asked = new Set(sp.replies.map((r) => normalize(r.question)));
  const pool: StarterItem[] = dailyStarters(starterSeed(), SUGGEST_POOL)
    .filter((q) => !asked.has(normalize(q.full)));
  const tried = new Set(sp.guesses.map((g) => normalize(g.word)));
  const words = DIVE ? GUESS_IDEAS[sp.lang].filter((w) => !tried.has(normalize(w))) : [];
  if (pool.length === 0 && words.length === 0) { box.replaceChildren(); return; }

  const toggle = el("button", {
    class: `suggest-toggle${suggestOpen ? " open" : ""}`,
    onclick: () => {
      // Opening advances the window, so the second look is not the first four
      // again. Closing leaves it alone.
      if (!suggestOpen) suggestOffset += SUGGEST_VISIBLE;
      suggestOpen = !suggestOpen;
      void playSound("tap");
      renderSuggest(false);
    },
  }, [
    el("span", { class: "suggest-bulb" }, ["\u{1F4A1}"]),
    el("span", { class: "suggest-toggle-lbl" }, [t(DIVE ? "needIdeasDive" : "needIdeas")]),
    el("span", { class: "suggest-chevron" }, ["\u{25BE}"]),
  ]);

  if (!suggestOpen) { box.replaceChildren(toggle); return; }

  // Window into the day's pool, wrapping — so it never runs out, and asking a
  // question shrinks the pool under the window rather than emptying the panel.
  const start = ((suggestOffset % pool.length) + pool.length) % pool.length;
  const shown: StarterItem[] = [];
  for (let i = 0; i < Math.min(SUGGEST_VISIBLE, pool.length); i++) {
    shown.push(pool[(start + i) % pool.length]!);
  }

  // Words to try, a fresh four each time the panel opens. A tap guesses one.
  const tryWord = (w: string): void => {
    const field = document.querySelector<HTMLInputElement>("#app #grow .field");
    if (!field) return;
    field.value = w;
    document.querySelector<HTMLButtonElement>("#app #grow .send")?.click();
  };
  const ideas = Array.from({ length: Math.min(SUGGEST_VISIBLE, words.length) }, (_, i) => words[(suggestOffset + i) % words.length]!);

  box.replaceChildren(
    toggle,
    ...(ideas.length ? [el("div", { class: "suggest-list" }, ideas.map((w) =>
      el("button", { class: "suggest-chip word-idea", onclick: () => tryWord(w) }, [w])))] : []),
    el("div", { class: "suggest-list" }, shown.map((q) =>
      // Shown localised, SENT in English — see game/starters.ts.
      el("button", {
        class: "suggest-chip",
        onclick: () => { void playSound("tap"); askSolo(q.full); },
      }, [starterText(q, getLang())]))),
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  THE REVEAL — post-round semantic map (server-computed layout via /reveal)
// ════════════════════════════════════════════════════════════════════════════

/** Build the spoiler-free card and hand it to the share sheet (or save it).
 *  The word and the guess labels are withheld inside revealcard.ts, not here —
 *  one flag, one place, so a future caller can't leak the answer by forgetting. */
async function shareMap(): Promise<void> {
  track("share_map", { n: sp.puzzleNumber });
  const daily = sp.mode === "daily";
  const brand = daily ? t("cardBrandDaily", sp.puzzleNumber) : t("cardBrandPractice");
  const heat = cardHeat();
  const path = pathFacts(heat, sp.solved, sp.guesses.length);
  const line = pathCardLine(brand, path, location.host, t);
  const text = `${line}\n${dailyShareText()}`;
  const outcome = await shareRevealCard(
    {
      puzzleNumber: daily ? sp.puzzleNumber : 0,
      brand,
      guesses: sp.guesses.length,
      solved: sp.solved,
      heat,
      host: location.host,
      path,
      alt: line,
    },
    text,
  );
  if (outcome === "shared") track("share_card", { n: sp.puzzleNumber, g: 1 });
  else if (outcome === "downloaded") track("share_card", { n: sp.puzzleNumber, g: 2 });
  if (outcome === "downloaded") toast(t("revealShareSaved"));
  else if (outcome === "failed") {
    // No image, but the same facts still share as text.
    try { await navigator.clipboard.writeText(text); toast(t("duelCopied")); }
    catch { toast(t("revealShareFail")); }
  }
}

/** Every scored guess, oldest first, as 0...100 warmth; the word is 100. */
function cardHeat(): number[] {
  return [...sp.guesses].reverse().filter((g) => g.warmth !== null).map((g) => g.correct ? 100 : (g.warmth as number) * 100);
}

/** One Path Report stat: a label, a value and an optional small line. */
function pathTile(title: string, value: string, detail?: string, hasInfo = false): HTMLElement {
  const tag = hasInfo ? "button" : "div";
  const tile = document.createElement(tag);
  tile.className = "path-tile";
  const big = el("span", { class: "path-tile-v" }, [value]);
  // Sized to its longest word, so a long guess shrinks instead of splitting.
  const longest = Math.max(...value.split(/\s+/).map((w) => w.length));
  big.style.fontSize = `${Math.min(24, Math.floor(118 / longest))}px`;
  tile.append(
    el("span", { class: "path-tile-k" }, [title, ...(hasInfo ? [el("span", { class: "path-tile-i" }, ["i"])] : [])]),
    big,
    ...(detail ? [el("span", { class: "path-tile-d" }, [detail])] : []),
  );
  return tile;
}

/** The report's three stats, with Efficiency's one-line explanation behind a tap. */
function pathStats(r: RouteReport): HTMLElement[] {
  const none = t("pathStatNone");
  const info = el("p", { class: "path-info", hidden: true }, [t("pathEfficiencyInfo")]);
  const eff = pathTile(t("pathStatEfficiency"), r.efficiency === null ? none : String(r.efficiency), undefined, true);
  eff.setAttribute("aria-label", `${t("pathEfficiencyInfoBtn")}: ${r.efficiency === null ? none : r.efficiency}`);
  eff.setAttribute("aria-expanded", "false");
  eff.addEventListener("click", () => {
    info.hidden = !info.hidden;
    eff.setAttribute("aria-expanded", String(!info.hidden));
  });
  const jump = r.firstTry
    ? pathTile(t("pathStatBestJump"), t("pathFirstTry"))
    : pathTile(t("pathStatBestJump"), r.bestJump?.word ?? none, r.bestJump ? t("pathJumpGain", r.bestJump.gain) : undefined);
  const tiles = [eff, jump];
  // Without similarity it is unknown, not zero, so the tile stays off.
  if (r.exploration !== null) {
    tiles.push(pathTile(t("pathStatExploration"), t(r.exploration === 1 ? "pathDirections.one" : "pathDirections.other", r.exploration)));
  }
  return [el("div", { class: "path-stats" }, tiles), info];
}

async function screenReveal(): Promise<void> {
  clear("dark");
  const word = sp.secret;
  const solved = sp.solved;
  const guesses = [...sp.guesses].reverse()
    .filter((g) => g.warmth !== null)
    .map((g) => ({ word: g.word, score: g.correct ? 100 : (g.warmth as number) * 100 }));

  const host = el("div", { id: "reveal-host" }, [el("p", { class: "center muted" }, [t("revealBuilding")])]);
  app.append(el("main", { class: "card" }, [
    el("div", { class: "solo-head" }, [
      el("button", { class: "icon-btn dark", onclick: screenSolo, title: t("back") }, ["←"]),
      el("span", { class: "solo-title dark" }, [t("pathTitle")]),
      el("span", {}, [""]),
    ]),
    host,
  ]));

  // Only the map needs the server. The stats are worked out here, so a failed
  // call loses the picture and Exploration, not the report.
  const map = guesses.length ? await fetchReveal(httpBase, guesses) : { points: [], similarity: null };
  const report = routeReport({ guesses, solved, similarity: map?.similarity ?? null });
  track("reveal_view", { n: sp.puzzleNumber });

  const reduced = prefersReducedMotion();
  const beats = pathSequence(reduced);
  const wick = raw("path-wick", `<svg viewBox="0 0 120 128" width="46" height="49" overflow="visible" aria-hidden="true">${wickStillMarkup(solved ? "sly" : "calm", solved ? PALETTE.solved : PALETTE.neutral, "path")}</svg>`);
  const category = broadCategory(WORD_CATEGORIES[sp.secretWord?.en ?? ""]);
  const kids: Node[] = [
    wick,
    el("h2", { class: `path-result${solved ? " won" : ""}` }, [solved ? t("pathSolvedIn", sp.guesses.length) : t("pathUnsolved")]),
  ];
  if (category) kids.push(el("span", { class: "path-chip" }, [t(CATEGORY_KEY[category])]));
  if (map) kids.push(raw("reveal-plot", revealSVG(map.points, word, { pivot: report.bestJump?.index ?? null, beats })));
  else kids.push(el("p", { class: "center muted" }, [t("revealFail")]));
  kids.push(...pathStats(report));
  if (report.coachKey) kids.push(el("p", { class: "path-coach" }, [t(report.coachKey)]));
  // Sharing a left word's map or path would spoil it for the rest of the chat.
  if (guesses.length > 0 && sp.mode !== "word") {
    kids.push(el("button", {
      class: "btn primary",
      onclick: () => { void playSound("tap"); void shareMap(); },
    }, [t("pathShare")]));
  }
  if (sp.mode === "practice") kids.push(el("button", { class: "btn secondary", onclick: startPractice }, [t("newWord")]));
  kids.push(el("button", { class: "btn secondary", onclick: screenSolo }, [t("back")]));
  if (map) kids.push(el("p", { class: "hint" }, [t("revealCaption")]));

  const root = el("div", { class: `path-report${reduced ? " still" : ""}` }, kids);
  root.style.setProperty("--beat-wick", `${beats.wick}ms`);
  root.style.setProperty("--beat-stats", `${beats.stats}ms`);
  root.style.setProperty("--beat-coach", `${beats.coach}ms`);
  // A tap anywhere skips to the finished report.
  root.addEventListener("click", () => root.classList.add("still"), { once: true });
  host.replaceChildren(root);
}

// ════════════════════════════════════════════════════════════════════════════
//  SOLVE REPLAY (3.4): a vertical video of the round for TikTok, Reels, Shorts
//  Same timeline and look as iOS (Hunch/Replay). Spoiler-free: ranks only.
// ════════════════════════════════════════════════════════════════════════════

/** A stand-in rank for a guess the server scored without one, so the tile can
 *  still take its heat color. Marked inexact: no number is printed for it. */
function rankFromScore(score: number): number {
  return score >= 60 ? 15 : score >= 45 ? 60 : score >= 30 ? 250 : score >= 18 ? 800 : 3000;
}

/** The round as events in play order. Each guess carries the word the player
 *  typed; the timeline decides which words may be shown (see WordPolicy). */
function replayEvents(): ReplayEvent[] {
  const items: { key: number; tie: number; ev: ReplayEvent }[] = [];
  const n = sp.guesses.length;
  sp.guesses.forEach((g, i) => {
    if (g.warmth === null) return; // still being scored
    const order = n - i; // sp.guesses is newest first
    const key = g.seq ?? order - 1;
    let ev: ReplayEvent;
    if (g.correct) ev = { kind: "guess", rank: 1, label: g.word };
    else if (g.rank != null && g.rank > 1) ev = { kind: "guess", rank: g.rank, label: g.word };
    else ev = { kind: "guess", rank: rankFromScore(g.warmth * 100), exact: false, label: g.word };
    items.push({ key, tie: order, ev });
  });
  for (const r of sp.replies) {
    if (!r.verdict || r.seq === undefined) continue;
    items.push({ key: r.seq, tie: -1, ev: { kind: "question", verdict: { tone: toneFor(r.verdict), label: r.verdict, question: r.question } } });
  }
  items.sort((a, b) => a.key - b.key || a.tie - b.tie);
  return items.map((x) => x.ev);
}

let replayAbort: AbortController | null = null;
let replayURL: string | null = null;

function stopReplay(): void {
  replayAbort?.abort();
  replayAbort = null;
  if (replayURL) { URL.revokeObjectURL(replayURL); replayURL = null; }
}

function screenReplay(): void {
  stopReplay();
  const daily = sp.mode === "daily";
  // Spoiler rule, decided once: a daily replay never shows the answer and masks
  // the closest guesses; a practice round is a random word, so it shows all.
  const words: WordPolicy = daily ? HIDE_ANSWER : { showAnswer: true, answer: sp.secret };
  const timeline = buildTimeline(replayEvents(), sp.solved ? "solved" : "revealed", STANDARD_PACING, words);
  if (!timeline) { toast(t("replayFailed")); return; }

  const scored = sp.guesses.filter((g) => g.warmth !== null).length;
  const copy: ReplayCopy = {
    title: daily ? `Wick #${sp.puzzleNumber}` : `Wick · ${t("practice")}`,
    tagline: t("replayTagline"),
    stats: sp.solved ? t("revealShareSolved", sp.guesses.length) : t("replayRevealedAfter", scored),
    best: t("replayBest"),
    guessOf: (k, total) => t("replayGuessOf", k, total),
    fastForward: (k) => t("replayFastForward", k),
    revealed: t("replayRevealed"),
    playFree: t("replayPlayFree"),
    challenge: daily && sp.solved ? t("replayChallenge", sp.guesses.length) : undefined,
    domain: "guesswick.com",
    bandName: (b) => t("heat." + bandToken(b)),
    answerWas: (w) => t("replayAnswerWas", w),
  };
  // The server's rank list is about this long; only the meter's curve uses it.
  const scene = new ReplayScene(timeline, copy, 10_000);
  const name = daily ? `wick-replay-${sp.puzzleNumber}` : "wick-replay";

  clear("dark");
  const canvas = el("canvas", { class: "replay-media", width: REPLAY_W, height: REPLAY_H });
  const stage = el("div", { class: "replay-stage" }, [canvas]);
  const fill = el("div", { class: "replay-fill" });
  const bar = el("div", { class: "replay-bar" }, [fill]);
  const status = el("p", { class: "center muted" }, [t("replayRecording")]);
  const actions = el("div", { class: "row-actions" });
  const back = (): void => { stopReplay(); screenSolo(); };
  app.append(el("main", { class: "card" }, [
    el("div", { class: "solo-head" }, [
      el("button", { class: "icon-btn dark", onclick: back, title: t("back") }, ["←"]),
      el("span", { class: "solo-title dark" }, [t("replayTitle")]),
      el("span", {}, [""]),
    ]),
    stage, bar, status, actions,
  ]));

  if (!canRecord()) {
    const ctx = canvas.getContext("2d");
    if (ctx) scene.draw(ctx, scene.duration - 1);
    bar.remove();
    status.textContent = t("replayUnsupported");
    actions.append(el("button", { class: "btn secondary", onclick: back }, [t("back")]));
    return;
  }

  const abort = new AbortController();
  replayAbort = abort;
  recordReplay(scene, canvas, (p) => { fill.style.width = `${Math.round(p * 100)}%`; }, abort.signal)
    .then((rec) => { if (!abort.signal.aborted) showReplayReady(rec, name, stage, bar, status, actions); })
    .catch((e: unknown) => {
      if ((e as { name?: string }).name === "AbortError" || abort.signal.aborted) return;
      bar.remove();
      status.textContent = t("replayFailed");
      actions.replaceChildren(el("button", { class: "btn primary", onclick: screenReplay }, [t("replayTryAgain")]));
    });
}

function showReplayReady(rec: Recording, name: string, stage: HTMLElement, bar: HTMLElement,
  status: HTMLElement, actions: HTMLElement): void {
  replayURL = URL.createObjectURL(rec.blob);
  const video = el("video", { class: "replay-media", src: replayURL, autoplay: true, loop: true, muted: true, controls: true });
  video.playsInline = true;
  stage.replaceChildren(video);
  bar.remove();
  status.textContent = rec.ext === "webm" ? `${t("replayReady")} ${t("replayWebmNote")}` : t("replayReady");

  const download = (): void => {
    if (downloadVideo(rec, name) === "downloaded") toast(t("replaySaved"));
    else toast(t("replayFailed"));
  };
  const buttons: HTMLElement[] = [];
  if (canShareFile(rec, name)) {
    buttons.push(el("button", {
      class: "btn primary",
      onclick: () => {
        void playSound("tap");
        void shareVideo(rec, name).then((o) => { if (o === "failed") download(); });
      },
    }, [t("replayShareVideo")]));
  }
  buttons.push(el("button", { class: `btn ${buttons.length ? "secondary" : "primary"}`, onclick: download }, [t("replayDownload")]));
  buttons.push(el("button", { class: "btn secondary", onclick: () => { stopReplay(); screenSolo(); } }, [t("back")]));
  actions.replaceChildren(...buttons);
}

/** 3.7: the Ghost Race was removed. A race link someone shared before that
 *  (/r/<run> or ?r=<run>) still works: it opens the same word as an ordinary
 *  round, with no replay to race against. Only the link's mode and puzzle (or
 *  pool index) are used. */
function openRaceLink(run: GhostRun): void {
  track("race_link_opened", run.mode === "daily" ? { n: run.ref } : {});
  if (run.mode === "practice") {
    const w = practiceAt(run.ref);
    if (!w) { toast(t("raceUnavailable")); goHome(); return; }
    sp.mode = "practice";
    sp.lang = playLang();
    sp.secret = wordText(w, sp.lang);
    sp.secretWord = w;
    sp.puzzleNumber = 0;
    sp.guesses = [];
    sp.replies = [];
    sp.solved = false;
    sp.revealed = false;
    startRoundClock();
    sp.practiceIndex = run.ref;
  } else {
    const today = todaysDaily();
    const word = today.puzzleNumber === run.ref
      ? today.word
      : pastPuzzles().find((p) => p.puzzleNumber === run.ref)?.word;
    if (!word) { toast(t("raceUnavailable")); goHome(); return; }
    enterDailyPuzzle(run.ref, word);
  }
  screenSolo();
}

/** The word was just found: end the round and start the solved sequence. */
function celebrateSolve(): void {
  sp.solved = true;
  sp.solveFresh = true;
  sp.reaction = null;
  if (reactionTimer !== null) { clearTimeout(reactionTimer); reactionTimer = null; }
  void playSound("solved");
  // The line lands on the recovery beat, after the shock, never before the result.
  const line = solvedLine(sp.guesses.length, `${sp.mode}:${sp.puzzleNumber}`);
  if (line && getLang() === "en") window.setTimeout(() => { if (sp.solved) toast(line); }, 900);
}

function screenSolo(): void {
  clear("dark");
  // A new board starts closed, on a fresh window into the day's pool.
  suggestOpen = false;
  suggestOffset = 0;
  const input = el("input", { class: "field", placeholder: t("guessOrAskPlaceholder"), autocomplete: "off", spellcheck: false });
  // 3.8: Wick glances at the field while the player types (wickmotion.ts).
  input.addEventListener("focus", () => soloWick?.input(true));
  input.addEventListener("blur", () => soloWick?.input(false));
  input.addEventListener("input", () => soloWick?.input(true, true));
  const submit = () => {
    const text = input.value.trim();
    if (!text || sp.solved || sp.revealed) return;

    // A question → ask the Keeper (Gemini). A word → a guess.
    if (looksLikeQuestion(text) && !sameWord(text, sp.secret)) {
      input.value = "";
      askSolo(text);
      return;
    }

    const correct = sameWord(text, sp.secret);
    const g: Guess = { word: text, warmth: correct ? 1 : null, correct, ...stampAction() }; // null = scoring…
    sp.guesses.unshift(g);
    if (correct) {
      celebrateSolve();
      if (sp.mode === "daily") {
        track("daily_solve", { n: sp.puzzleNumber, g: sp.guesses.length });
        // 3.6: remember the day's result. It is posted only if the player taps Submit.
        recordResult({ n: sp.puzzleNumber, g: sp.guesses.length, ms: sp.elapsedMs, lang: sp.lang, gu: false });
      }
    }
    input.value = "";
    renderSolo();
    saveDaily();
    if (!correct) {
      // 3.9: the player's own last words, so the server can say how alike they are.
      const near = sp.guesses.slice(1, 1 + ROUTE.recentWindow).map((x) => x.word);
      fetchWarmth(httpBase, soloTarget(), text, sp.lang, near).then((r) => applyGuessWarmth(g, r, true, near));
    }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });

  app.append(
    el("main", { class: "card" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn", onclick: goHome, title: "Home" }, ["←"]),
        el("span", {
          class: "solo-title",
          onclick: sp.mode === "practice" ? tapPracticeTitle : undefined,
        }, [sp.mode === "daily" ? t("dailyTitle", sp.puzzleNumber) : sp.mode === "word" ? t("leaveTile") : t("practice")]),
        personalityLabUnlocked && sp.mode === "practice"
          ? el("button", {
              class: `personality-lab-toggle ${sp.personalityLabOpen ? "on" : ""}`,
              onclick: () => { sp.personalityLabOpen = !sp.personalityLabOpen; renderPersonalityLab(); },
              title: "Inspect Wick's personality direction",
            }, ["Director"])
          : el("span", {}, [""]),
      ]),
      ...(DIVE ? [el("h1", { id: "dive-title", class: "dive-title" }, t("diveTitle").split("*").map((s, i) => i % 2 ? el("em", {}, [s]) : s))] : []),
      el("div", { id: "hero", class: "hero" }),
      el("div", { id: "latest", class: "latest" }),
      el("div", { id: "keeper", class: "keeper" }),
      el("div", { class: "guess-row", id: "grow" }, [
        input,
        el("button", { class: "send", onclick: submit, title: "Guess or ask" }, ["↑"]),
      ]),
      el("p", { class: "hint" }, [t("guessOrAskHint")]),
      el("div", { id: "suggest", class: "suggest" }),
      el("div", { id: "giveup-slot", class: "giveup-slot" }),
      el("div", { id: "personality-lab" }),
      el("div", { id: "solo-log-head", class: "log-head" }),
      el("ul", { id: "my-guesses", class: "guesses" }),
    ]),
  );
  input.focus();
  renderSolo();
}

/** Reveal the word and end the round (parity with iOS "Give up"). */
function giveUpSolo(): void {
  if (sp.solved || sp.revealed) return;
  if (sp.mode === "word") { void giveUpLeft(); return; }
  sp.revealed = true;
  void playSound("gaveup");
  if (sp.mode === "daily") {
    track("daily_giveup", { n: sp.puzzleNumber, g: sp.guesses.length });
    // A give-up is the day's result too (at the bottom if submitted), so a
    // quick re-solve afterward can't replace it.
    recordResult({ n: sp.puzzleNumber, g: sp.guesses.length, ms: sp.elapsedMs, lang: sp.lang, gu: true });
  }
  saveDaily();
  renderSolo();
}

/** Best score so far on a 0..100 scale, or null if nothing is scored yet.
 *  Mirrors iOS `GameViewModel.bestScore` — BEST, not latest, so the background
 *  only ever warms within a round. */
function bestScore(gs: Guess[]): number | null {
  let best: number | null = null;
  for (const g of gs) {
    if (g.warmth === null) continue;
    const s = g.warmth * 100;
    if (best === null || s > best) best = s;
  }
  return best;
}

function renderSolo(): void {
  const latest = sp.guesses[0];
  const over = sp.solved || sp.revealed;
  setBackdropHeat(sp.revealed ? null : bestScore(sp.guesses));
  // A late answer can land after the player left the round.
  const diveTitle = document.querySelector<HTMLElement>("#app #dive-title");
  if (diveTitle) {
    diveTitle.hidden = over || sp.guesses.length > 0 || sp.replies.length > 0;
    showDive({
      over,
      solved: sp.solved,
      lang: sp.lang,
      words: sp.guesses.filter((g) => g.warmth !== null).map((g) => ({
        word: g.word, rank: g.correct ? 1 : g.rank ?? rankFromScore(g.warmth! * 100), color: scoreColor(g.warmth! * 100),
      })),
    });
  }
  const heroWick = renderHero("#hero", "solo", latest, sp.revealed, false, soloThinking(), sp.reaction?.face ?? null, {
    neutral: !!sp.reaction?.neutral,
    firstGuess: sp.guesses.length === 1,
    onSolveDone: onSolveSequenceDone,
    cue: sp.wickCue,
  });
  soloWick = heroWick ?? null;
  const latestEl = document.querySelector<HTMLDivElement>("#latest");
  // In the dive, one thing under Wick at a time: the last guess, or the last question.
  const asked = !over && !!sp.replies[0] && (sp.replies[0].seq ?? 0) > (latest?.seq ?? -1);
  latestEl?.classList.toggle("aside", DIVE && asked);
  document.querySelector("#keeper")?.classList.toggle("aside", DIVE && !asked);
  if (latestEl) {
    if (sp.solved) {
      // The map goes FIRST. It is the only artifact of ours that nobody else has;
      // the emoji grid is the same shape as every Wordle clone since 2022 and
      // earns no clicks. Leading with the grid at the moment of the win was
      // spending our best surface on our most generic asset.
      // (PLAN_3.2 decided against auto-opening the map — this promotes the
      // button instead, which respects that call.)
      const actions: HTMLElement[] = [];
      const hasMap = sp.guesses.some((g) => g.warmth !== null);
      if (hasMap) {
        actions.push(el("button", { class: "btn secondary", onclick: () => { void screenReveal(); } }, [t("revealSeeMap")]));
        if (sp.mode !== "word") actions.push(el("button", { class: "btn secondary", onclick: () => { void playSound("tap"); screenReplay(); } }, [t("replayShare")]));
      }
      if (sp.mode === "daily") {
        // A solved daily reopened later: fetch the board once to show the place.
        if (lastBoard?.n !== sp.puzzleNumber && !boardFetching) {
          boardFetching = true;
          void fetchBoard(httpBase, sp.puzzleNumber).then((b) => {
            boardFetching = false;
            if (b) { lastBoard = b; if (sp.solved && sp.mode === "daily") renderSolo(); }
          });
        }
        actions.unshift(nextStep());
        if (dailyOver()) actions.splice(1, 0, el("button", { class: "btn secondary", onclick: quickRace }, ["🏁 " + t("duelRace")]));
        actions.push(el("button", { class: `btn ${hasMap ? "secondary" : "primary"}`, onclick: () => { void shareDaily(); } }, ["📋 " + t("shareResult")]));
        actions.push(el("button", { class: "btn secondary", onclick: screenStats }, ["📊 " + t("statsTitle")]));
        actions.push(el("button", { class: "btn secondary", onclick: goHome }, [t("backHome")]));
        actions.push(el("a", { class: "btn secondary linkbtn get-app-btn", href: APP_STORE_URL, target: "_blank", rel: "noopener" }, [t("getApp")]));
      } else if (sp.mode === "word") {
        actions.unshift(...leftActions());
      } else {
        actions.push(el("button", { class: `btn ${hasMap ? "secondary" : "primary"}`, onclick: startPractice }, [t("newWord")]));
      }
      latestEl.classList.toggle("solve-enter", sp.solveFresh);
      latestEl.replaceChildren(
        ...(DIVE ? answerTiles(`${t("solvedTitle")} ${t("theWordWas")}`)
          : [el("span", { class: "word" }, [`${t("solvedTitle")} ${t("theWordWas")} "${withGloss(sp.secret, soloAnswerMeaning())}".`])]),
        el("div", { class: "row-actions" }, actions),
      );
    } else if (sp.revealed) {
      // The map goes FIRST. It is the only artifact of ours that nobody else has;
      // the emoji grid is the same shape as every Wordle clone since 2022 and
      // earns no clicks. Leading with the grid at the moment of the win was
      // spending our best surface on our most generic asset.
      // (PLAN_3.2 decided against auto-opening the map — this promotes the
      // button instead, which respects that call.)
      const actions: HTMLElement[] = [];
      const hasMap = sp.guesses.some((g) => g.warmth !== null);
      if (hasMap) {
        actions.push(el("button", { class: "btn secondary", onclick: () => { void screenReveal(); } }, [t("revealSeeMap")]));
        if (sp.mode !== "word") actions.push(el("button", { class: "btn secondary", onclick: () => { void playSound("tap"); screenReplay(); } }, [t("replayShare")]));
      }
      if (sp.mode === "daily") {
        if (lastBoard?.n !== sp.puzzleNumber && !boardFetching) {
          boardFetching = true;
          void fetchBoard(httpBase, sp.puzzleNumber).then((b) => {
            boardFetching = false;
            if (b) { lastBoard = b; if (sp.revealed && sp.mode === "daily") renderSolo(); }
          });
        }
        actions.unshift(nextStep());
        if (dailyOver()) actions.splice(1, 0, el("button", { class: "btn secondary", onclick: quickRace }, ["🏁 " + t("duelRace")]));
        actions.push(el("button", { class: `btn ${hasMap ? "secondary" : "primary"}`, onclick: () => { void shareDaily(); } }, ["📋 " + t("shareResult")]));
        actions.push(el("button", { class: "btn secondary", onclick: screenStats }, ["📊 " + t("statsTitle")]));
        actions.push(el("button", { class: "btn secondary", onclick: goHome }, [t("backHome")]));
        actions.push(el("a", { class: "btn secondary linkbtn get-app-btn", href: APP_STORE_URL, target: "_blank", rel: "noopener" }, [t("getApp")]));
      } else if (sp.mode === "word") {
        actions.unshift(...leftActions());
      } else {
        actions.push(el("button", { class: `btn ${hasMap ? "secondary" : "primary"}`, onclick: startPractice }, [t("newWord")]));
      }
      latestEl.replaceChildren(
        ...(DIVE ? answerTiles(t("theWordWas"), " lost")
          : [el("span", { class: "word reveal" }, [`${t("theWordWas")} "${withGloss(sp.secret, soloAnswerMeaning())}".`])]),
        el("div", { class: "row-actions" }, actions),
      );
    } else {
      renderLatestChip(latestEl, latest, DIVE);
    }
  }
  // Input row + give-up button only while the round is live.
  const grow = document.querySelector<HTMLDivElement>("#grow");
  if (grow) grow.style.display = over ? "none" : "";
  renderSuggest(over);
  renderGiveUpSlot(over);
  renderPersonalityLab();
  renderSoloLog();
}

/** The answer, one chunky tile per letter. Screen readers get it as one word. */
function answerTiles(lead: string, look = ""): HTMLElement[] {
  const letters = el("span", { class: `letters${look}` }, [...sp.secret].map((ch, i) => {
    const tile = el("span", { class: "letter" }, [ch]);
    tile.style.setProperty("--i", String(i));
    return tile;
  }));
  letters.setAttribute("role", "img");
  letters.setAttribute("aria-label", sp.secret);
  const meaning = soloAnswerMeaning();
  return [el("span", { class: "word" }, [lead]), letters, ...(meaning ? [el("span", { class: "muted" }, [meaning])] : [])];
}

/** The first button when a daily is over. A past puzzle leads to today's, until
 *  that is done too; today's leads to the board. */
function nextStep(): HTMLElement {
  const today = todaysDaily().puzzleNumber;
  const todayOver = ["solved", "revealed"].includes(dailyStatus(today));
  if (sp.puzzleNumber !== today && !todayOver) {
    return el("button", { class: "btn primary", onclick: () => { void playSound("tap"); startDaily(); } }, [`▶ ${t("todaysPuzzle")} #${today}`]);
  }
  const me = lastBoard?.n === sp.puzzleNumber ? lastBoard.me : undefined;
  // Not posted yet: one big tap posts it (the player's choice) and opens the board.
  const toPost = notSubmitted(today) ? boardResultToday() : null;
  return el("button", { class: "btn primary", onclick: () => {
    void playSound("tap");
    if (toPost) void submitBoard(httpBase, toPost, live.kid).then(() => screenBoard());
    else void screenBoard();
  } }, [toPost ? "📤 " + t("boardSubmit") : "🏆 " + (me && lastBoard ? t("boardRankLine", me.rank, lastBoard.total) : t("boardOpen"))]);
}

/** Local-only practice instrumentation. It exposes direction, not player data,
 * and deliberately stays out of production builds and daily competition. */
function renderPersonalityLab(): void {
  const slot = document.querySelector<HTMLDivElement>("#personality-lab");
  if (!slot) return;
  if (!personalityLabUnlocked || sp.mode !== "practice" || !sp.personalityLabOpen) {
    slot.replaceChildren();
    return;
  }
  const active = sp.reaction;
  const state = sp.personality;
  const stat = (name: string, value: string) => el("div", { class: "personality-lab-stat" }, [
    el("span", {}, [name]), el("strong", {}, [value]),
  ]);
  const history = sp.personalityHistory.length
    ? sp.personalityHistory.map(({ label, reaction }) => el("li", { class: "personality-lab-event" }, [
        el("span", { class: `personality-lab-face face-${reaction.face}` }, [reaction.face]),
        el("div", {}, [
          el("strong", {}, [label]),
          el("small", {}, [reaction.reason]),
          ...(reaction.line ? [el("em", {}, [`“${reaction.line}”`])] : []),
        ]),
      ]))
    : [el("li", { class: "personality-lab-empty" }, ["No authored beat yet. Keep guessing naturally."])];
  slot.replaceChildren(el("aside", { class: "personality-lab" }, [
    el("div", { class: "personality-lab-head" }, [
      el("div", {}, [el("span", { class: "personality-lab-kicker" }, ["PERSONALITY DIRECTOR"]), el("strong", {}, [active ? `${active.face} · ${active.kind}` : "Wick is listening"])]),
      el("span", { class: `personality-lab-live ${active ? "on" : ""}` }, [active ? "PERFORMING" : "RESTING"]),
    ]),
    el("div", { class: "personality-lab-stats" }, [
      stat("Cold run", String(sp.coldReactionStreak)),
      stat("Topic run", state.lastTopic ? `${state.lastTopic} ×${state.topicRun}` : "none"),
      stat("Seen", state.seenTopics.size ? [...state.seenTopics].join(", ") : "none"),
    ]),
    el("ul", { class: "personality-lab-history" }, history),
  ]));
}

/** The "Give up" affordance (parity with iOS): a small button while the round is
 *  live, replaced by an inline confirm on the first tap so it can't misfire. */
function renderGiveUpSlot(over: boolean): void {
  const slot = document.querySelector<HTMLDivElement>("#giveup-slot");
  if (!slot) return;
  if (over) { slot.replaceChildren(); return; }
  const showButton = () =>
    slot.replaceChildren(
      el("button", { class: "giveup-btn", onclick: showConfirm }, [t("giveUp")]),
    );
  const showConfirm = () =>
    slot.replaceChildren(
      el("span", { class: "giveup-ask" }, [t("giveUpTitle")]),
      el("button", { class: "giveup-yes", onclick: giveUpSolo }, [t("revealBtn")]),
      el("button", { class: "giveup-no", onclick: showButton }, [t("keepTrying")]),
    );
  showButton();
}

/** Populate a "YOUR ROUND" log head with the shared Recent/Hottest toggle. Used by
 *  the solo board, the live match, and the dare — the sort pref is one setting. */
function renderSortHead(headSel: string, hasLog: boolean, rerender: () => void): void {
  const head = document.querySelector<HTMLDivElement>(headSel);
  if (!head) return;
  if (!hasLog) { head.replaceChildren(); return; }
  const chip = (hottest: boolean, label: string) =>
    el("button", {
      class: `sortchip ${soloSortHottest === hottest ? "on" : ""}`,
      onclick: () => { if (soloSortHottest !== hottest) { setSoloSort(hottest); rerender(); } },
    }, [label]);
  head.replaceChildren(
    el("span", { class: "log-title" }, [t("roundLog")]),
    el("div", { class: "sorttoggle" }, [chip(false, t("sortRecent")), chip(true, t("sortClosest"))]),
  );
}

/** The solo round log: asked questions + guesses, with a Recent/Hottest toggle. */
function renderSoloLog(): void {
  const hasLog = sp.guesses.length > 0 || sp.replies.length > 0;
  renderSortHead("#solo-log-head", hasLog, renderSolo);
  const gs = soloSortHottest ? sortGuessesHottest(sp.guesses) : sp.guesses;
  const list = document.querySelector<HTMLUListElement>("#my-guesses");
  if (list) list.replaceChildren(...sp.replies.map(questionRowEl), ...gs.map(guessRowEl));
}

/** Emoji square for a warmth score (0..100) — the shareable grid, warm→cold. */
function warmthSquare(score: number): string {
  if (score >= 100) return "🟩"; // solved
  if (score >= 60) return "🟥";  // boiling
  if (score >= 45) return "🟧";  // hot
  if (score >= 30) return "🟨";  // warm
  if (score >= 8) return "🟦";   // cool / cold
  return "⬜";                    // freezing
}

/** Wordle-style shareable result for today's daily (mirrors iOS shareText). */
function dailyShareText(): string {
  const title = `Wick #${sp.puzzleNumber}`;
  // Oldest → newest, scored guesses only; the winning guess is 🟩.
  const known = [...sp.guesses].reverse().filter((g) => g.warmth !== null);
  const squares = known.map((g) => warmthSquare(g.correct ? 100 : g.warmth! * 100));
  const grid: string[] = [];
  for (let i = 0; i < squares.length; i += 10) grid.push(squares.slice(i, i + 10).join(""));
  let stats = sp.solved ? `solved in ${sp.guesses.length}` : "unsolved";
  if (sp.replies.length > 0) stats += ` · ${sp.replies.length} question${sp.replies.length === 1 ? "" : "s"}`;
  return `${title}: ${stats}\n${grid.join("\n")}\nPlay at ${location.origin}`;
}

async function shareDaily(): Promise<void> {
  track("share_grid", { n: sp.puzzleNumber });
  const text = dailyShareText();
  if (typeof navigator.share === "function") {
    try { await navigator.share({ text }); return; }
    catch (e) { if ((e as { name?: string }).name === "AbortError") return; } // cancelled
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Result copied. Paste it anywhere!");
  } catch {
    toast("Couldn't copy automatically. Long-press to select the result.");
  }
}

function sortGuessesHottest(gs: Guess[]): Guess[] {
  return [...gs].sort((a, b) => {
    if (a.warmth === null && b.warmth === null) return 0;
    if (a.warmth === null) return -1; // still-scoring floats to the top
    if (b.warmth === null) return 1;
    return b.warmth - a.warmth;
  });
}

/** The Keeper's verdict is an English tag on the wire; show it in the menu language. */
function verdictLabel(v: string): string {
  const key = "verdict." + v;
  const s = t(key);
  return s === key ? v : s;
}

function questionRowEl(r: SoloReply): HTMLElement {
  const kind = r.verdict.toLowerCase().replace(/[^a-z]/g, "");
  return el("li", { class: "qrow" }, [
    el("div", { class: "qtop" }, [
      r.verdict ? el("span", { class: `kbadge ${kind}` }, [verdictLabel(r.verdict)]) : el("span", { class: "qmark" }, ["🔥"]),
      el("span", { class: "qtext" }, [r.question]),
    ]),
    ...(r.reply ? [el("div", { class: "qreply" }, [r.reply])] : []),
  ]);
}

/** Shared hero (ring + mascot). Handles a pending (null-warmth) guess with a
 *  neutral "Scoring…" state so there's no misleading placeholder flash.
 *  Wick is built once per screen and only told his new mood here, so a
 *  re-render every second (live races) never restarts his motion. `dance` is
 *  on for the live race, where he moves to the race music. */
function renderHero(
  sel: string, id: string, latest: Guess | undefined, revealed = false, dance = false, thinking = false,
  reactionFace: WickOptions["face"] = null,
  extra: { neutral?: boolean; firstGuess?: boolean; onSolveDone?: (skipped: boolean) => void; cue?: { seq: number; kind: string | null } } = {},
): Wick | undefined {
  const hero = document.querySelector<HTMLDivElement>(sel);
  if (!hero) return undefined;
  let gauge = hero.querySelector<HTMLDivElement>(".gauge");
  let wrap = hero.querySelector<HTMLDivElement>(".mascot-wrap");
  if (!gauge || !wrap) {
    gauge = el("div", { class: "gauge" });
    wrap = el("div", { class: "mascot-wrap" });
    hero.replaceChildren(gauge, wrap);
  }
  const setGauge = (fill: number, color: string, big: string, small: string): void => {
    gauge!.replaceChildren(
      raw("", ringSVG(fill, color)),
      el("div", { class: "gauge-label" }, [
        el("span", { class: "big" }, [big]),
        el("span", { class: "small" }, [small]),
      ]),
    );
  };
  if (revealed) {
    // Gave up: a defeated, unimpressed grey Wick, and no warmth ring reading.
    setGauge(0, scoreColor(null), "Revealed", "the word is below");
    return ensureWick(wrap, { score: null, neutral: true, size: 116, id, dance, race: dance, face: reactionFace });
  }
  const pending = !!latest && latest.warmth === null;
  const w = latest && latest.warmth !== null ? latest.warmth : null;
  const score = w !== null ? w * 100 : null;
  const rankBig = latest && latest.rank != null && latest.rank <= 100 ? `#${latest.rank}` : null;
  const big = !latest ? t("ready") : pending ? t("scoringBig") : latest.correct ? t("heat.Solved!") : rankBig ?? t("heat." + scoreLabel(score!).label);
  const small = !latest ? t("makeGuess") : pending ? t("oneSec") : t("heatHint." + scoreLabel(score!).label);
  setGauge(w ?? 0, scoreColor(score), big, small);
  // Faces: Sly when cold, Flustered when close, Shocked when cracked,
  // Serious in a live race, Focus while an Ask Wick question is being answered.
  // Before the first guess of a solo round he shows off every face (3.7).
  const showcase = !latest && !dance && !thinking;
  // A grey beat (the long stall) borrows the gave-up color for a moment.
  const neutral = !!extra.neutral && !(latest?.correct);
  return ensureWick(wrap, {
    score, neutral, size: 116, id, dance, race: dance, focus: thinking, showcase, face: thinking ? null : reactionFace,
    firstGuess: extra.firstGuess, onSolveDone: extra.onSolveDone, cue: extra.cue,
  });
}

/** One compact line under a guess's warmth: a glyph and a word, muted, with no
 *  card around it. An empty line still holds its height, so a guess with no
 *  signal does not nudge the input. */
function signalLine(g: Guess): HTMLElement {
  const line = el("span", { class: "signal", role: "status" });
  if (!g.signal) return line;
  const emphasis = signalEmphasis(g.signal, prefersReducedMotion());
  const glyph = el("span", { class: "signal-glyph" }, [SIGNAL_GLYPH[g.signal]]);
  glyph.setAttribute("aria-hidden", "true");
  line.append(glyph, t(SIGNAL_KEY[g.signal]));
  // The gain stays here too, for anyone who misses the burst or has it off.
  if (g.hit) line.append(` +${g.hit.gain}\u00B0`);
  if (emphasis !== "none") {
    line.classList.add("gold");
    if (emphasis === "pulse" && !g.pulsed) line.classList.add("pulse");
    g.pulsed = true;
  }
  return line;
}

/** What Wick said back, in a small bubble. The slot keeps its height when he
 *  is quiet, so the input never jumps. */
function talkLine(g: Guess): HTMLElement {
  const slot = el("div", { class: "talk-slot" });
  if (!g.talkKey) return slot;
  const bubble = el("span", { class: `talk${g.talked ? "" : " pop"}`, role: "status" }, [t(g.talkKey)]);
  g.talked = true;
  slot.append(bubble);
  return slot;
}

function renderLatestChip(latestEl: HTMLDivElement, latest: Guess | undefined, dive = false): void {
  if (!latest) {
    latestEl.replaceChildren(el("span", { class: "muted" }, [t("firstGuessHint")]));
    return;
  }
  if (latest.warmth === null) {
    latestEl.replaceChildren(el("span", { class: "word" }, [latest.word]), el("span", { class: "muted" }, [t("scoringDots")]));
    return;
  }
  const score = latest.warmth * 100;
  // The dive hides the gauge, so the tile carries the rank.
  const rank = dive && latest.rank != null && latest.rank <= 100 ? `#${latest.rank}  ` : "";
  const chip = el("span", { class: "chip" }, [rank + t("heat." + scoreLabel(score).label)]);
  const word = el("span", { class: "word" }, [latest.word]);
  if (dive) {
    // It flies in once per guess, not on every redraw.
    const fresh = latestEl.dataset.tile !== String(latest.seq);
    latestEl.dataset.tile = String(latest.seq);
    latestEl.replaceChildren(el("div", { class: `dive-tile${fresh ? " fly" : ""}` }, [word, chip]), signalLine(latest), talkLine(latest));
    return;
  }
  chip.style.background = scoreColorA(score, 0.18);
  chip.style.color = scoreColor(score);
  latestEl.replaceChildren(word, chip, signalLine(latest), talkLine(latest));
}

// ════════════════════════════════════════════════════════════════════════════
//  TUTORIAL LEVEL (3.6)
// ════════════════════════════════════════════════════════════════════════════
//
//  A hands-on first round with a secret animal. Four steps, each one waits for
//  the player to actually do it: guess, guess warmer, ask Wick a question,
//  solve. Wick coaches in one short line, everything else on the card dims, and
//  the control to touch next pulses. The rules live in game/tutorial.ts.
//
//  Its own round state (`tut`), never `sp`: the tutorial cannot touch the
//  daily, stats, the race board or anything else saved. Only the done flag is.

const TUT_ANIMALS = tutorialPool(Array.from({ length: POOL_SIZE }, (_, i) => practiceAt(i)!));
const TUT_ICONS: Record<TutStep, string> = { guess: "🎯", warmer: "🔥", ask: "💬", solve: "🏆", done: "✓" };
const TUT_BADGE: Record<TutStep, string> = {
  guess: "tutBadgeGuess", warmer: "tutBadgeWarmer", ask: "tutBadgeAsk", solve: "tutBadgeSolve", done: "tutDoneTitle",
};
/** What stays lit on each step. From the solve step on, the board is theirs. */
const TUT_LIT: Record<TutStep, string[]> = {
  guess: ["tut-coach", "tut-row"],
  warmer: ["tut-coach", "tut-hero", "tut-row"],
  ask: ["tut-coach", "tut-row"],
  solve: [],
  done: [],
};

const tut = {
  word: null as DailyWord | null,
  secret: "",
  lang: "en" as PlayLang,
  guesses: [] as Guess[],
  replies: [] as SoloReply[],
  state: freshState() as TutState,
  used: new Set<string>(),
  solved: false,
  asking: false,
  /** Bumped for every new animal, so a late server reply for the old one is dropped. */
  round: 0,
};
let tutTypeTimer: number | null = null;
let tutFillTimer: number | null = null;

function tutorialDone(): boolean {
  try { return localStorage.getItem(TUTORIAL_DONE_KEY) === "1"; } catch { return false; }
}
function markTutorialDone(): void {
  try { localStorage.setItem(TUTORIAL_DONE_KEY, "1"); } catch { /* storage off */ }
}
function storageKeys(): string[] {
  try { return Object.keys(localStorage); } catch { return []; }
}
/** A buzz on phones that support it (Android). Silent everywhere else. */
function buzz(pattern: number | number[]): void {
  try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
}
function stopTutorialTimers(): void {
  if (tutTypeTimer !== null) { window.clearInterval(tutTypeTimer); tutTypeTimer = null; }
  if (tutFillTimer !== null) { window.clearInterval(tutFillTimer); tutFillTimer = null; }
}

/** Start (or replay) the tutorial from step 1 with a random animal. */
function startTutorial(): void {
  track("tutorial_start");
  tut.used = new Set();
  tut.state = freshState();
  newTutorialAnimal();
  screenTutorial();
}

function newTutorialAnimal(): void {
  const w = pickAnimal(TUT_ANIMALS, tut.used);
  tut.used.add(w.en);
  tut.word = w;
  tut.lang = playLang();
  tut.secret = wordText(w, tut.lang);
  tut.guesses = [];
  tut.replies = [];
  tut.solved = false;
  tut.asking = false;
  tut.round++;
}

function skipTutorial(): void {
  if (tut.state.step !== "done") track("tutorial_skip", { n: stepNumber(tut.state.step) });
  markTutorialDone();
  goHome();
}

/** "Is it alive?" in the round's play language: what step 3 types for you. */
function tutorialQuestionFor(lang: PlayLang): string {
  const item = STARTER_CATEGORIES.flatMap((c) => c.items).find((i) => i.key === "alive");
  if (!item) return "Is it alive?";
  return lang === "en" ? item.full : starterText(item, lang);
}

function screenTutorial(): void {
  clear("dark");
  const input = el("input", {
    id: "tut-input", class: "field", placeholder: t("guessOrAskPlaceholder"), autocomplete: "off", spellcheck: false,
  });
  const send = el("button", { id: "tut-send", class: "send", title: t("guessOrAskPlaceholder"), onclick: () => submitTutorial() }, ["↑"]);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submitTutorial(); });
  input.addEventListener("input", renderTutorialSend);

  app.append(
    el("main", { id: "tut-card", class: "card tut-card" }, [
      el("div", { class: "solo-head tut-head lit" }, [
        el("div", { id: "tut-badges", class: "tut-badges" }),
        el("span", { class: "solo-title" }, [t("tutTitle")]),
        el("button", { id: "tut-skip", class: "tut-skip", onclick: () => { void playSound("tap"); skipTutorial(); } }, [t("tutSkip")]),
      ]),
      el("div", { id: "tut-hero", class: "hero" }),
      el("div", { id: "tut-coach", class: "tut-coach" }),
      el("div", { id: "tut-row", class: "guess-row" }, [input, send]),
      el("div", { id: "tut-done" }),
      el("ul", { id: "tut-log", class: "guesses" }),
    ]),
  );
  renderTutorial(true);
  window.setTimeout(() => input.focus(), 350);
}

/** Redraw the tutorial board. `beat` = a step was just cleared (hop + poke). */
function renderTutorial(beat = false): void {
  const card = document.querySelector<HTMLElement>("#tut-card");
  if (!card) return;
  const s = tut.state;
  const done = s.step === "done";
  const latest = tut.guesses[0];
  setBackdropHeat(bestScore(tut.guesses));

  // Step badges: a little level map.
  const now = stepNumber(s.step);
  const badges = document.querySelector<HTMLElement>("#tut-badges");
  if (badges) {
    badges.replaceChildren(...TUT_STEPS.map((st, i) => {
      const n = i + 1;
      return el("span", { class: n < now ? "tut-badge done" : n === now ? "tut-badge now" : "tut-badge" },
        [n < now ? "✓" : TUT_ICONS[st]]);
    }));
    badges.setAttribute("role", "img");
    badges.setAttribute("aria-label", t("tutStepOf", Math.min(now, TUT_STEPS.length), TUT_STEPS.length));
  }

  // The real heat reading, once there is a guess.
  const hero = document.querySelector<HTMLElement>("#tut-hero");
  if (hero) {
    hero.style.display = latest && !done ? "" : "none";
    if (latest && !done) renderHero("#tut-hero", "tut", latest);
  }

  renderTutorialCoach(beat);

  const row = document.querySelector<HTMLElement>("#tut-row");
  if (row) row.style.display = done ? "none" : "";
  // Finished: the finish card has the ways out, so Skip goes.
  const skip = document.querySelector<HTMLElement>("#tut-skip");
  if (skip) skip.style.visibility = done ? "hidden" : "";
  renderTutorialSend();
  renderTutorialDone();

  const log = document.querySelector<HTMLElement>("#tut-log");
  if (log) log.replaceChildren(...tut.replies.map(questionRowEl), ...tut.guesses.map((g) => guessRowElFor(g, tut.lang)));

  // Spotlight: dim everything but the lesson, ring the field to use next.
  const lit = TUT_LIT[s.step];
  card.classList.toggle("spot", lit.length > 0);
  for (const id of ["tut-hero", "tut-coach", "tut-row", "tut-done", "tut-log"]) {
    document.getElementById(id)?.classList.toggle("lit", lit.includes(id));
  }
  document.querySelector("#tut-input")?.classList.toggle("tut-ring", s.step === "guess" || s.step === "warmer" || s.step === "ask");
}

/** The coaching card: Wick, his line, and the step's one helper. Rebuilt only
 *  when what it says changes, so the typewriter and the heat bar don't restart
 *  every time a warmth reply lands. */
function renderTutorialCoach(beat: boolean): void {
  const box = document.querySelector<HTMLElement>("#tut-coach");
  if (!box) return;
  const s = tut.state;
  if (s.step === "done") { box.replaceChildren(); box.style.display = "none"; return; }
  box.style.display = "";

  let wickHost = box.querySelector<HTMLElement>(".tut-wick");
  let body = box.querySelector<HTMLElement>(".tut-body");
  if (!wickHost || !body) {
    wickHost = el("div", { class: "tut-wick" });
    body = el("div", { class: "tut-body" });
    box.replaceChildren(wickHost, body);
  }
  const wick = ensureWick(wickHost, { score: coachScore(), neutral: s.note === "notAWord", focus: tut.asking, size: 64, id: "tutcoach" });
  if (beat) {
    wick.poke();
    box.classList.remove("hop");
    void box.offsetWidth;
    box.classList.add("hop");
  }

  const latest = tut.guesses[0];
  const heat = latest && latest.warmth !== null ? t("heat." + scoreLabel(latest.warmth * 100).label) : t("heat.Cold");
  const ctx = { t, heat, verdictLabel, secret: tut.secret, animal: tut.word?.en ?? "" };
  const line = tutorialLine(s, ctx);
  // The clues so far (the newest is Wick's line).
  const earlier = tutorialClues(s, ctx).slice(0, -1);
  const showBar = s.step === "warmer" && !!latest && latest.warmth !== null && s.note !== "notAWord";
  const sig = `${s.step}|${line}|${showBar ? latest!.warmth : ""}|${tut.asking}`;
  if (body.dataset.sig === sig) return;
  body.dataset.sig = sig;

  const lineEl = el("p", { class: "tut-line" });
  typewrite(lineEl, line);
  const kids: HTMLElement[] = [lineEl];
  if (showBar) kids.push(heatBar(latest!.warmth));
  if (s.step === "ask") kids.push(tut.asking ? el("div", { class: "tut-thinking" }, ["…"]) : askBubble());
  if (earlier.length > 0) {
    kids.push(el("ul", { class: "tut-clues" }, earlier.map((c) => el("li", {}, ["💡 " + c]))));
  }
  body.replaceChildren(...kids);
}

/** Wick's face follows what just happened. */
function coachScore(): number | null {
  const s = tut.state;
  if (tut.asking) return null;
  if (s.note === "warmer" || s.note === "lucky") return 100;
  if (s.note === "colder") return 12;
  if (s.note === "answered") return 50;
  const latest = tut.guesses[0];
  if (s.step === "warmer" && latest && latest.warmth !== null) return latest.warmth * 100;
  return null;
}

/** Text that types itself out. The part not typed yet is drawn clear, so the
 *  lines wrap where they will end up and nothing jumps. Click to finish. */
function typewrite(node: HTMLElement, text: string): void {
  if (tutTypeTimer !== null) { window.clearInterval(tutTypeTimer); tutTypeTimer = null; }
  node.setAttribute("aria-label", text);
  node.setAttribute("role", "status");
  const chars = [...text];
  const shown = el("span");
  const rest = el("span", { class: "tut-rest" });
  shown.setAttribute("aria-hidden", "true");
  rest.setAttribute("aria-hidden", "true");
  node.replaceChildren(shown, rest);
  if (prefersReducedMotion()) { shown.textContent = text; return; }
  let n = 0;
  rest.textContent = text;
  const paint = () => {
    shown.textContent = chars.slice(0, n).join("");
    rest.textContent = chars.slice(n).join("");
  };
  node.onclick = () => { n = chars.length; paint(); };
  tutTypeTimer = window.setInterval(() => {
    n = Math.min(chars.length, n + 1);
    paint();
    if (n >= chars.length && tutTypeTimer !== null) { window.clearInterval(tutTypeTimer); tutTypeTimer = null; }
  }, 16);
}

/** Freezing to Boiling as one bar. `fill` (0..1) drops a marker on it. */
function heatBar(fill: number | null): HTMLElement {
  const bar = el("div", { class: "tut-heat-bar" });
  if (fill !== null) {
    const marker = el("i", { class: "tut-heat-marker" });
    bar.append(marker);
    // Slide in from Freezing so the eye follows it.
    const pct = `${Math.round(Math.max(0, Math.min(1, fill)) * 100)}%`;
    requestAnimationFrame(() => requestAnimationFrame(() => { marker.style.left = pct; }));
  }
  return el("div", { class: "tut-heat" }, [
    bar,
    el("div", { class: "tut-heat-ends" }, [
      el("span", { class: "cold" }, ["❄ " + t("heat.Freezing")]),
      el("span", { class: "hot" }, ["🔥 " + t("heat.Boiling")]),
    ]),
  ]);
}

/** Step 3: "Is it alive?" as a speech bubble. Clicking types it into the real
 *  field; the player still presses send, so they learn questions go there. */
function askBubble(): HTMLElement {
  const q = tutorialQuestionFor(tut.lang);
  return el("button", { class: "tut-ask", onclick: () => { void playSound("tap"); typeIntoTutorialField(q); } }, [
    el("span", { class: "tut-ask-icon" }, ["💬"]),
    el("span", { class: "tut-ask-q" }, [q]),
    el("span", { class: "tut-tap" }, ["👆"]),
  ]);
}

function typeIntoTutorialField(q: string): void {
  const input = document.querySelector<HTMLInputElement>("#tut-input");
  if (!input || tutFillTimer !== null) return;
  input.focus();
  input.value = "";
  const chars = [...q];
  let n = 0;
  tutFillTimer = window.setInterval(() => {
    n++;
    input.value = chars.slice(0, n).join("");
    if (n >= chars.length && tutFillTimer !== null) {
      window.clearInterval(tutFillTimer);
      tutFillTimer = null;
      renderTutorialSend();
    }
  }, 28);
}

/** The send button pulses once a question is typed in step 3. */
function renderTutorialSend(): void {
  const input = document.querySelector<HTMLInputElement>("#tut-input");
  const send = document.querySelector<HTMLElement>("#tut-send");
  if (!input || !send) return;
  const q = input.value.trim();
  send.classList.toggle("tut-pulse", tut.state.step === "ask" && q !== "" && looksLikeQuestion(q, tut.lang));
}

function submitTutorial(): void {
  const input = document.querySelector<HTMLInputElement>("#tut-input");
  if (!input || tutFillTimer !== null) return;
  const text = input.value.trim();
  if (!text || tut.solved || tut.state.step === "done") return;
  input.value = "";
  renderTutorialSend();

  if (looksLikeQuestion(text, tut.lang) && !sameWord(text, tut.secret)) {
    askTutorial(text);
    return;
  }
  if (sameWord(text, tut.secret)) {
    tutorialFound(text);
    return;
  }

  const g: Guess = { word: text, warmth: null, correct: false };
  tut.guesses.unshift(g);
  renderTutorial();
  const round = tut.round;
  void fetchWarmth(httpBase, tut.secret, text, tut.lang).then((r) => {
    if (round !== tut.round || !document.querySelector("#tut-card")) return;
    if (r === "not_a_word") {
      const i = tut.guesses.indexOf(g);
      if (i >= 0) tut.guesses.splice(i, 1);
      tut.state = afterNotAWord(tut.state);
      buzz(30);
      renderTutorial();
      return;
    }
    g.warmth = r === null ? 0 : Math.max(0, Math.min(1, r.score / 100));
    g.rank = r === null ? null : r.rank;
    playGuessTone(g.warmth);
    buzz(g.warmth > 0.45 ? 40 : 15);
    // Warmer than every OTHER scored guess (the first one always is).
    const others = bestScore(tut.guesses.filter((x) => x !== g));
    applyTutorialChange(afterGuess(tut.state, others === null || g.warmth * 100 > others));
  });
}

function askTutorial(q: string): void {
  if (tut.asking) return;
  const r: SoloReply = { question: q, verdict: "", reply: "…" };
  tut.replies.unshift(r);
  tut.asking = true;
  renderTutorial();
  const round = tut.round;
  void askKeeper(httpBase, tut.secret, q, tut.lang, tut.word?.en).then((ans) => {
    if (round !== tut.round || !document.querySelector("#tut-card")) return;
    tut.asking = false;
    if (!ans || !ans.verdict) {
      // No answer: keep the question so they can see it, and let them try again.
      r.reply = ans?.reply || t("tutWickQuiet");
      renderTutorial();
      return;
    }
    r.verdict = ans.verdict;
    r.reply = ans.reply;
    void playSound("tap");
    applyTutorialChange(afterAnswer(tut.state, ans.verdict));
  });
}

function applyTutorialChange(c: TutChange): void {
  tut.state = c.state;
  if (c.cheer) tutorialCheer("warmer");
  if (c.advanced) {
    // The level-up beat: a bright sparkle and a little buzz.
    void playSound("sparkle");
    buzz([20, 40, 30]);
  }
  renderTutorial(c.advanced);
  if (c.advanced) {
    window.setTimeout(() => document.querySelector<HTMLInputElement>("#tut-input")?.focus(), 250);
  }
}

/** The animal was typed. In the solve step that's the win; before it, it's a
 *  lucky early find, and a bonus animal carries the lessons on. */
function tutorialFound(text: string): void {
  if (tut.state.step !== "solve") {
    void playSound("solved");
    buzz([30, 50, 30]);
    tutorialCheer("lucky");
    launchConfetti(90);
    tut.state = afterLucky(tut.state);
    newTutorialAnimal();
    renderTutorial(true);
    return;
  }
  tut.guesses.unshift({ word: text, warmth: 1, correct: true });
  tut.solved = true;
  tut.state = { ...tut.state, step: "done", note: "none" };
  markTutorialDone();
  track("tutorial_done", { g: tut.guesses.length });
  void playSound("solved");
  buzz([40, 60, 40, 60, 90]);
  tutorialCheer("solved");
  launchConfetti();
  renderTutorial(true);
  document.querySelector("#tut-done")?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
}

/** The big pop in the middle of the screen. */
function tutorialCheer(kind: "warmer" | "lucky" | "solved"): void {
  document.querySelector(".tut-cheer")?.remove();
  const icon = kind === "warmer" ? "🔥" : kind === "lucky" ? "✨" : "🏆";
  const text = t(kind === "warmer" ? "tutCheerWarmer" : kind === "lucky" ? "tutCheerLucky" : "tutCheerSolved");
  const node = el("div", { class: `tut-cheer ${kind}` }, [
    el("div", { class: "tut-cheer-icon" }, [icon]),
    el("div", { class: "tut-cheer-text" }, [text]),
  ]);
  node.setAttribute("aria-hidden", "true");
  document.body.append(node);
  window.setTimeout(() => node.remove(), 1500);
}

/** The finish line: the four skills stamped, then the two real places to go,
 *  Today's puzzle (the big button) and the race board. */
function renderTutorialDone(): void {
  const box = document.querySelector<HTMLElement>("#tut-done");
  if (!box) return;
  if (tut.state.step !== "done") { box.replaceChildren(); box.className = ""; return; }
  if (box.childElementCount > 0) return;   // built once
  box.className = "tut-done lit";
  const stamps = TUT_STEPS.map((st, i) => {
    const stamp = el("div", { class: "tut-stamp" }, [
      el("span", { class: "tut-stamp-icon" }, [TUT_ICONS[st]]),
      el("span", { class: "tut-stamp-lbl" }, [t(TUT_BADGE[st])]),
    ]);
    stamp.style.animationDelay = `${0.6 + i * 0.16}s`;
    return stamp;
  });
  box.append(
    wickBox("mascot-wrap", { score: 100, size: 110, id: "tutdone" }),
    el("h2", { class: "tut-done-title" }, [t("tutDoneTitle")]),
    el("p", { class: "center muted" }, [t("tutDoneWord", tut.secret.toLocaleUpperCase())]),
    el("div", { class: "tut-stamps" }, stamps),
    el("p", { class: "tut-headline" }, [t("tutDoneHeadline")]),
    el("button", { class: "btn primary", onclick: () => { void playSound("tap"); startDaily(); } }, ["▶ " + t("tutPlayDaily")]),
    el("button", { class: "btn secondary", onclick: () => { void playSound("tap"); void screenBoard(); } }, ["🏆 " + t("boardOpen")]),
  );
}

/** How to play (3.6): a glance, not a read. The big button replays the
 *  tutorial; under it, three rules of a few words each, shown, not told. */
function screenHowTo(): void {
  clear("light");
  const rule = (icon: string, text: string, extra?: HTMLElement): HTMLElement =>
    el("div", { class: "howto-rule" }, [
      el("div", { class: "howto-top" }, [el("span", { class: "howto-icon" }, [icon]), el("span", { class: "howto-text" }, [text])]),
      ...(extra ? [extra] : []),
    ]);
  app.append(
    el("main", { class: "card howto" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn dark", onclick: goHome, title: t("back") }, ["←"]),
        el("span", { class: "solo-title" }, [t("howToPlay")]),
        el("span", {}, [""]),
      ]),
      el("button", { class: "tut-play", onclick: () => { void playSound("tap"); startTutorial(); } }, [
        wickBox("tut-play-wick", { score: null, size: 60, id: "howto" }),
        el("span", { class: "tut-play-text" }, [
          el("b", {}, [t("tutPlayTutorial")]),
          el("small", {}, [t("tutPlayTutorialSub")]),
        ]),
        el("span", { class: "tut-play-go" }, ["▶"]),
      ]),
      rule("🌡️", t("howGuessLine"), heatBar(null)),
      rule("💬", t("howAskLine"), el("div", { class: "qtop" }, [
        el("span", { class: "kbadge yes" }, [verdictLabel("Yes")]),
        el("span", { class: "qtext" }, [tutorialQuestionFor(playLang())]),
      ])),
      rule("🏆", t("howDailyLine")),
      el("button", { class: "btn primary", onclick: goHome }, [t("letsPlay")]),
    ]),
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  STREAMER QUALITY OF LIFE (3.6 web)
// ════════════════════════════════════════════════════════════════════════════
//
//  - A music switch that is always on screen (top right) and the M key, so race
//    music can be killed in one move, on stream, from any screen.
//  - The Race tile on Home pulses a red LIVE dot with the real queue count,
//    and one click puts you in Quick Match. R does the same from Home.
//  - Enter on the result screen races again.
//  - A race found while the tab is in the background flashes the tab title.

let musicHintShown = false;

/** The corner music switch. Lives on <body>, outside #app, so no screen
 *  change can remove it. */
function mountMusicPill(): void {
  if (document.querySelector("#music-pill")) return;
  const pill = el("button", { id: "music-pill", class: "music-pill", onclick: () => { toggleMusic(); } });
  document.body.append(pill);
  renderMusicPill();
}

function renderMusicPill(): void {
  const pill = document.querySelector<HTMLButtonElement>("#music-pill");
  if (!pill) return;
  const on = musicEnabled();
  pill.classList.toggle("off", !on);
  pill.replaceChildren(el("span", { class: "music-pill-icon" }, [homeIcon(on ? "speaker" : "speakerOff")]), el("span", { class: "music-pill-lbl" }, [on ? t("musicOn") : t("musicOff")]));
  pill.title = t("musicToggleTitle");
  pill.setAttribute("aria-label", t("musicToggleTitle"));
  pill.setAttribute("aria-pressed", on ? "true" : "false");
}

function toggleMusic(): void {
  const on = !musicEnabled();
  setMusicEnabled(on);   // turning it off fades the music out right away
  renderMusicPill();
  // Turned back on mid-race: start it again, from a fade.
  if (on && live.snapshot && app.querySelector("#arena")) {
    void startRaceMusic().then(() => { if (live.snapshot) updateRaceMusic(live.snapshot.clock.remainingMs); });
  }
  toast(on ? "🔊 " + t("musicOn") : "🔇 " + t("musicOff"));
}

/** Once per visit, the first time race music starts: say where the switch is. */
function maybeShowMusicHint(): void {
  if (musicHintShown || !musicEnabled()) return;
  musicHintShown = true;
  toast(t("musicFirstToast"));
}

/** Flash the tab title while the page is in the background. */
function flashTitle(message: string): void {
  if (!document.hidden) return;
  const original = document.title;
  let on = false;
  const timer = window.setInterval(() => { on = !on; document.title = on ? message : original; }, 900);
  const stop = () => {
    if (document.hidden) return;
    window.clearInterval(timer);
    document.title = original;
    document.removeEventListener("visibilitychange", stop);
  };
  document.addEventListener("visibilitychange", stop);
}

/** M: music on or off. R on Home: race now. Enter on a result: race again.
 *  Never while typing in a field (guesses are typed with these letters). */
function armHotkeys(): void {
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
    const key = e.key.toLowerCase();
    if (key === "m") { e.preventDefault(); toggleMusic(); return; }
    if (key === "r" && document.querySelector(".home-wrap")) { e.preventDefault(); quickRace(); return; }
    if (e.key === "Enter") {
      const again = document.querySelector<HTMLButtonElement>("#result-again");
      if (again) { e.preventDefault(); again.click(); }
    }
  });
}

/** The Race tile on Home: a pulsing red LIVE dot, the real queue count, and
 *  one click into Quick Match. */
function raceTile(): HTMLElement {
  if (!dailyOver()) {
    return el("button", { class: "tile duel live-tile locked", onclick: quickRace }, [
      el("div", { class: "tile-icon" }, [homeIcon("lock")]),
      el("div", { class: "tile-title" }, [t("duelRace")]),
      el("div", { class: "tile-sub" }, [t("raceLocked")]),
    ]);
  }
  const sub = el("div", { class: "tile-sub" }, [t("homeRaceSub")]);
  const tileEl = el("button", { class: "tile duel live-tile", onclick: quickRace, title: "R" }, [
    el("span", { class: "live-badge" }, [el("i", { class: "live-dot" }), t("liveBadge")]),
    el("div", { class: "tile-icon" }, [homeIcon("flag")]),
    el("div", { class: "tile-title" }, [t("duelRace")]),
    sub,
  ]);
  // Honest numbers only: humans racing, someone waiting, or the plain line.
  const refresh = () => {
    fetchLiveCounts(httpBase).then((c) => {
      if (!sub.isConnected) return;
      sub.textContent = c && c.racing > 0 ? t("liveRacingNow", c.racing)
        : c && c.waiting > 1 ? t("liveWaiting", c.waiting)
        : c && c.waiting === 1 ? t("liveOneWaiting")
        : t("homeRaceSub");
    });
  };
  window.setTimeout(refresh, 0);
  if (liveCountTimer !== null) window.clearInterval(liveCountTimer);
  liveCountTimer = window.setInterval(refresh, 15_000);
  return tileEl;
}

// ════════════════════════════════════════════════════════════════════════════
//  LIVE MATCH
// ════════════════════════════════════════════════════════════════════════════

/** Race a friend (3.6 web): invite with a link and a code, or join with a
 *  code. Live only; the web no longer makes ghost-race links (it still opens
 *  old ones as a normal round, see openRaceLink). */
function screenFriend(): void {
  clear("dark");
  const codeInput = el("input", { class: "field", placeholder: t("friendCodePlaceholder"), spellcheck: false, autocomplete: "off" });
  const join = () => {
    const c = codeInput.value.trim();
    if (!c) { toast(t("friendEnterCode")); return; }
    startLive("casual", c, false); // JOIN an existing invite
  };
  codeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  app.append(
    el("main", { class: "card" }, [
      el("div", { class: "solo-head" }, [
        el("button", { class: "icon-btn dark", onclick: goHome, title: t("back") }, ["←"]),
        el("span", { class: "solo-title dark" }, [t("friendTitle")]),
        el("span", {}, [""]),
      ]),
      wickBox("mascot-wrap", { score: null, size: 96, id: "friend" }),
      el("p", { class: "center muted" }, [t("friendBlurb")]),
      el("button", { class: "btn primary", onclick: () => { void playSound("tap"); hostRace(); } }, [t("friendInvite")]),
      el("p", { class: "hint center" }, [t("friendInviteSub")]),
      el("div", { class: "lbl" }, [t("friendJoin")]),
      el("div", { class: "row" }, [codeInput, el("button", { class: "btn secondary join", onclick: join }, [t("friendJoinBtn")])]),
    ]),
  );
}

/** One click to a live race: straight into Quick Match, once the daily is over. */
function quickRace(): void {
  void playSound("tap");
  if (!dailyOver()) { startDaily(); toast(t("raceLocked")); return; } // warm up first
  startLive("casual");
}

/** Host a Race: generate a code, host it, and offer the share link on the next screen. */
function hostRace(): void {
  startLive("casual", genCode(), true);
}

function startLive(mode: MatchMode, friendCode?: string, create?: boolean, opts?: { fillNow?: boolean; keepScreen?: boolean }): void {
  resetRace();
  live.opponentKind = null;
  live.snapshot = null;
  live.guesses = [];
  live.replies = [];
  live.clues = [];
  live.opponentLeft = false;
  live.mode = mode;
  live.friendCode = friendCode;
  live.hosting = create === true;
  live.startsAt = null;
  stopRaceMusic();
  live.client?.close();
  // An intentionally closed client still reports its close (and, while it was
  // connecting, an error). Only the CURRENT client may show an error screen, so
  // leaving the queue (Cancel, Race a friend instead, Home) never flashes
  // "Lost connection" over the next screen.
  let me: WickMatchClient | null = null;
  live.client = me = new WickMatchClient({
    serverBase,
    kid: live.kid,
    // "Race a flame now": the server expedites this queue so the next tick
    // bot-fills it instead of waiting for the shared start.
    query: opts?.fillNow ? { fill: "now" } : undefined,
    handlers: {
      // The menu language rides along so race clues can carry a help line in it.
      onOpen: () => live.client?.queue(mode, friendCode, create, playLang(), getLang()),
      onPaired: (f) => {
        live.opponentKind = f.opponentKind;
        screenMatch();
        void startRaceMusic().then(maybeShowMusicHint);
        // Queued and tabbed away (a streamer on their stream deck): flash the tab.
        flashTitle(t("raceFoundTitle"));
      },
      // Use the duration, not the server's wall time, so a skewed clock can't
      // show a countdown that is already over or an hour long.
      onQueued: (f) => { live.startsAt = Date.now() + f.waitMs; if (!live.snapshot && !opts?.keepScreen) screenSearching(); },
      onState: (f) => {
        live.snapshot = f.state;
        raceOnState(f.state);
        if (app.querySelector("#arena")) renderMatch();
        // A resumed match skips `paired`, so make sure the music is going.
        void startRaceMusic().then(() => updateRaceMusic(f.state.clock.remainingMs));
      },
      onScored: (f) => {
        if (f.notAWord) {
          const i = live.guesses.findIndex((x) => normalize(x.word) === normalize(f.guess) && x.warmth === null);
          if (i >= 0) {
            live.guesses.splice(i, 1); // a non-word never counted — drop it
            toast(t("notAWordToast"));
            renderMatch();
          }
          return;
        }
        const g = live.guesses.find((x) => normalize(x.word) === normalize(f.guess) && x.warmth === null);
        if (g) {
          g.warmth = Math.max(0, Math.min(1, f.score / 100));
          g.rank = f.rank ?? null;
          race.youCue = { seq: race.youCue.seq + 1, kind: null };   // one reaction per scored guess
          race.trails.push("you", heatBand(raceYouBest(), raceYouSolved()), 1);
          renderMatch();
        }
      },
      onAnswer: (f) => {
        const r = live.replies.find((x) => x.question === f.question && x.pending);
        if (r) { r.verdict = f.verdict; r.reply = f.reply; r.pending = false; renderMatch(); }
      },
      onClue: (f) => {
        // A reconnect re-sends the race's clues; keep each one once.
        if (race.ended || live.clues.some((c) => c.n === f.n)) return;
        live.clues.push(f);
        void playSound("sparkle", 0.6);
        renderMatch();
      },
      onResult: (f) => { stopRaceMusic(); screenResult(f.result, f.word, f.words); },
      onOpponentLeft: () => { live.opponentLeft = true; renderMatch(); },
      onError: (e) => { if (live.client === me) handleLiveError(e, create); },
      // A drop mid-race is a network problem, not a loss: its own screen.
      onClose: ({ clean }) => {
        if (live.client !== me || clean || race.ended) return;
        if (live.snapshot) screenRaceConnLost(); else showError(t("connLost"));
      },
    },
  });
  if (!opts?.keepScreen) screenSearching();
  live.client.connect();
}

/** 3.1 invite errors: a code collision while hosting → regenerate + re-host (silent,
 *  astronomically rare); a dead/expired invite while joining → a friendly nudge. */
function handleLiveError(e: { code: string; message: string }, create?: boolean): void {
  if (e.code === "code_taken" && create) {
    startLive("casual", genCode(), true);
    return;
  }
  if (e.code === "too_early") {
    toast(t("liveGiveUpTooEarly"));
    const b = app.querySelector<HTMLButtonElement>("#give-up");
    if (b) b.disabled = false;
    return;
  }
  if (e.code === "no_such_invite") {
    toast(t("inviteExpired"));
    leaveLive();
    return;
  }
  showError(e.message);
}

function screenSearching(): void {
  clear("dark");
  const code = live.friendCode;
  const kids: (Node | string)[] = [
    wickBox("mascot-wrap", { score: null, size: 156, id: "search" }),
    el("h2", {}, [live.hosting ? t("searchWaitingFriend") : code ? t("searchJoining") : t("searchFinding")]),
  ];
  if (code && live.hosting) {
    kids.push(el("p", { class: "code" }, [code]));
    kids.push(
      el("button", { class: "btn primary", onclick: () => shareInvite(inviteURL(code, "race"), t("inviteText")) }, [t("searchShareInvite")]),
    );
    kids.push(el("p", { class: "hint" }, [t("searchShareHint")]));
    kids.push(qrImage(inviteURL(code, "race")));
    kids.push(el("p", { class: "hint" }, [t("searchScanHint")]));
  } else if (code) {
    kids.push(el("p", { class: "code" }, [code]));
  } else if (live.startsAt !== null) {
    // 3.3 shared start: everyone in Quick Match counts down to the same
    // moment, so two people a minute apart still race each other. If someone
    // shows up sooner the server pairs early and `paired` replaces this screen.
    const clock = el("p", { class: "code" }, [fmtCountdown(live.startsAt)]);
    kids.push(el("p", { class: "center muted" }, [t("liveRaceBlurb")]));
    kids.push(el("p", { class: "center muted" }, [t("liveNextRaceIn")]));
    kids.push(clock);
    kids.push(el("p", { class: "center muted" }, [t("livePracticeFlameSteps")]));
    clockTimer = window.setInterval(() => { clock.textContent = fmtCountdown(live.startsAt ?? Date.now()); }, 250);
  } else {
    kids.push(el("p", { class: "center muted" }, [t("livePracticeFlameSteps")]));
  }
  // Never a dead-end spinner. After 15 s (20 s when hosting, since a friend
  // may still be tapping the link) offer two ways out: a bot race right now, or
  // the friend's-ghost race. Both leave this queue.
  const fallback = el("div", { class: "search-fallback", hidden: true }, [
    el("p", { class: "center muted" }, [t("searchStillLooking")]),
    el("button", { class: "btn primary", onclick: () => { void playSound("tap"); startLive("casual", undefined, undefined, { fillNow: true }); } }, [t("searchRaceFlame")]),
  ]);
  kids.push(fallback);
  searchFallbackTimer = window.setTimeout(() => { fallback.removeAttribute("hidden"); }, live.hosting ? 20_000 : 15_000);
  // Quick Match can switch to a friend race without going Home first.
  if (!code) {
    kids.push(el("button", { class: "btn secondary", onclick: () => {
      void playSound("tap");
      live.client?.close();
      live.client = null;
      screenFriend();
    } }, [t("raceFriendInstead")]));
  }
  kids.push(el("button", { class: "btn ghost", onclick: leaveLive }, [t("searchCancel")]));
  app.append(el("main", { class: "card" }, kids));
}

/** m:ss until `at`, clamped at 0:00. */
function fmtCountdown(at: number): string {
  const s = Math.max(0, Math.ceil((at - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ── 3.8 Race Showdown: two seats, one clock ──
//
//  The race state itself (bands, lead, phases, momentum, trails, recap) is
//  pure and lives in game/raceshow.ts, in lockstep with iOS. This part only
//  draws it. The opponent seat is built from opponentSeat(), which copies the
//  four public progress fields and nothing else.

const race = {
  show: new RaceShow(),
  trails: new TrailRecorder(),
  /** 3.9: the opponent's public progress, one sample per guess. */
  oppProgress: new ProgressRecorder(),
  /** The last server clock and when it arrived (Date.now()). */
  clock: null as ClockFix | null,
  /** This match opened inside its first three seconds: play the face-off. */
  faceOff: false,
  frame: null as RaceFrame | null,
  youCue: { seq: 0, kind: null as string | null },
  oppCue: { seq: 0, kind: null as string | null },
  oppSeen: 0,
  raf: null as number | null,
  /** What the arena last painted, so a frame only touches what changed. */
  paint: { lead: "", timer: "", phase: "", step: "", count: "", event: 0, style: "" },
  /** The result has arrived: nothing may show "connection lost" over it. */
  ended: false,
};
/** One rematch per recap (a new recap gets a new gate). */
let recapGate = new RematchGate();

function resetRace(): void {
  if (race.raf !== null) cancelAnimationFrame(race.raf);
  race.show = new RaceShow();
  race.trails = new TrailRecorder();
  race.oppProgress = new ProgressRecorder();
  race.clock = null;
  race.faceOff = false;
  race.frame = null;
  race.youCue = { seq: 0, kind: null };
  race.oppCue = { seq: 0, kind: null };
  race.oppSeen = 0;
  race.raf = null;
  race.paint = { lead: "", timer: "", phase: "", step: "", count: "", event: 0, style: "" };
  race.ended = false;
}

/** The server clock carried forward to now. */
function raceClock(): { elapsedMs: number; remainingMs: number } | null {
  return race.clock ? clockAt(race.clock, Date.now()) : null;
}

/** The local seat's best warmth: the server's, or a fresher scored guess. */
function raceYouBest(): number {
  const own = live.guesses.reduce((m, g) => (g.warmth !== null && g.warmth > m ? g.warmth : m), 0);
  return Math.max(live.snapshot?.you.bestWarmth ?? 0, own);
}
function raceYouSolved(): boolean {
  return !!live.snapshot?.you.solved || live.guesses.some((g) => g.warmth !== null && g.warmth >= 1);
}

/** Speak to screen readers through the polite live region. */
function raceSay(text: string): void {
  const r = app.querySelector<HTMLDivElement>("#race-voice");
  if (!r) return;
  r.textContent = "";
  window.setTimeout(() => { r.textContent = text; }, 30);
}

/** Feed the public state into the momentum machine and act on what it says. */
function raceStep(): RaceFrame | null {
  const snap = live.snapshot;
  const c = raceClock();
  if (!snap || !c || race.ended) return null;
  const f = race.show.update({
    now: Date.now(),
    youBest: raceYouBest(), themBest: snap.opponent.bestWarmth,
    youSolved: raceYouSolved(), themSolved: snap.opponent.solved,
    remainingMs: c.remainingMs, result: false,
  });
  race.frame = f;
  // The Wick that just took the lead gets one attention accent (the perk clip).
  if (f.accent === "you") race.youCue = { seq: race.youCue.seq + 1, kind: "leap" };
  if (f.accent === "them") race.oppCue = { seq: race.oppCue.seq + 1, kind: "leap" };
  if (f.accent) renderSeats();
  for (const k of f.voice) raceSay(t(k));
  return f;
}

/** A new public snapshot: the clock, the trails, the opponent's cue. */
function raceOnState(s: StateSnapshot): void {
  const first = race.clock === null;
  race.clock = { elapsedMs: s.clock.elapsedMs, remainingMs: s.clock.remainingMs, at: Date.now() };
  if (first) {
    race.faceOff = faceOffEligible(s.clock.elapsedMs);
    race.oppSeen = s.opponent.guessCount;
    if (race.faceOff) raceSay(t("raceFoundVoice"));
  }
  // The opponent Wick only moves when their public progress changes.
  if (s.opponent.guessCount !== race.oppSeen) {
    race.oppSeen = s.opponent.guessCount;
    race.oppCue = { seq: race.oppCue.seq + 1, kind: null };
  }
  race.trails.push("you", heatBand(raceYouBest(), raceYouSolved()), Math.max(s.you.guessCount, live.guesses.filter((g) => g.warmth !== null).length));
  race.trails.push("them", heatBand(s.opponent.bestWarmth, s.opponent.solved), s.opponent.guessCount);
  race.oppProgress.push(s.opponent.guessCount, s.opponent.bestWarmth);
}

function raceSeatSize(): number {
  return window.innerWidth < 380 ? 64 : window.innerWidth >= 720 ? 96 : 80;
}

/** The face-off pose for one seat right now, or null once it is over. */
function raceStance(side: 1 | -1): Stance | null {
  if (!race.faceOff) return null;
  const c = raceClock();
  if (!c || c.elapsedMs >= FACEOFF_MS + 200) return null;
  return faceOffStance(c.elapsedMs, side, prefersReducedMotion());
}

/** The opponent seat's label. Anonymous for a person; a practice flame (a
 *  bot) is always labeled honestly. */
function opponentLabel(): string {
  const kind = live.opponentKind ?? "human";
  return kind === "bot" ? t("livePracticeFlame").toLocaleUpperCase() : kind === "ghost" ? t("liveGhost").toLocaleUpperCase() : t("raceSeatOpponent");
}

function seatEl(side: "you" | "them"): HTMLDivElement {
  return el("div", { id: `seat-${side}`, class: `seat seat-${side}`, role: "group" }, [
    el("div", { class: "seat-label" }, [side === "you" ? t("raceSeatYou") : opponentLabel()]),
    el("div", { class: "seat-wick" }),
    el("div", { class: "seat-status" }),
    el("div", { class: "seat-count" }),
  ]);
}

/** Both Wicks, their public temperature and guess counts. */
function renderSeats(): void {
  const snap = live.snapshot;
  const you = app.querySelector<HTMLDivElement>("#seat-you");
  const them = app.querySelector<HTMLDivElement>("#seat-them");
  if (!you || !them) return;
  const c = raceClock();
  const phase = c ? racePhase(c.remainingMs, false) : "opening";
  const style = phaseDance(phase);
  const size = raceSeatSize();
  // Local seat: color and face from the latest scored guess, status from the best.
  const latest = live.guesses.find((g) => g.warmth !== null);
  const youScore = latest ? latest.warmth! * 100 : null;
  const youCount = Math.max(snap?.you.guessCount ?? 0, live.guesses.filter((g) => g.warmth !== null).length);
  const youBand = heatBand(raceYouBest(), raceYouSolved());
  ensureWick(you.querySelector<HTMLDivElement>(".seat-wick")!, {
    score: youScore, size, id: "race-you", race: true, dance: style !== null, danceStyle: style ?? undefined,
    cue: race.youCue, stance: () => raceStance(1),
  });
  // Opponent seat: public progress only, painted by band.
  const seat = opponentSeat(snap?.opponent ?? { bestWarmth: 0, guessCount: 0, solved: false, connected: true });
  ensureWick(them.querySelector<HTMLDivElement>(".seat-wick")!, {
    score: seat.paintScore, size, id: "race-them", race: true, dance: style !== null, danceStyle: style ?? undefined,
    cue: race.oppCue, stance: () => raceStance(-1),
  });
  paintSeat(you, youBand, youCount, youScore === null ? null : BAND_SCORE[youBand], t("raceSeatYou"), true);
  paintSeat(them, seat.band, seat.guessCount, seat.paintScore, opponentLabel(), seat.connected);
}

function paintSeat(seat: HTMLDivElement, band: HeatBand, count: number, paint: number | null, label: string, connected: boolean): void {
  const status = seat.querySelector<HTMLDivElement>(".seat-status")!;
  const text = connected ? t(BAND_KEY[band]) : t("raceReconnecting");
  if (status.textContent !== text) status.textContent = text;
  status.style.color = paint === null || !connected ? "" : scoreColor(paint);
  const countText = t("liveGuessesCount", count);
  const countEl = seat.querySelector<HTMLDivElement>(".seat-count")!;
  if (countEl.textContent !== countText) countEl.textContent = countText;
  seat.dataset.band = band;
  seat.setAttribute("aria-label", t("raceSeatVoice", label, text, count));
}

function screenMatch(): void {
  clear("dark");
  const input = el("input", { class: "field", placeholder: t("guessOrAskPlaceholder"), autocomplete: "off", spellcheck: false });
  const submit = () => {
    const text = input.value.trim();
    if (!text || input.disabled) return;
    // A question (space or "?") → ask Wick; the server answers on the room
    // secret and replies via `answer`. A single bare word → a guess.
    if (looksLikeQuestion(text)) {
      live.replies.unshift({ question: text, verdict: "", reply: THINKING, pending: true });
      live.client?.ask(text);
      input.value = "";
      renderMatch();
      return;
    }
    liveGuess(text);
    input.value = "";
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  // The arena: two equal seats, then the lead, the clock and one slot for
  // momentum events. Fixed heights, so nothing below it ever moves.
  const arena = el("section", { id: "arena", class: "arena", "aria-label": t("liveLiveRace") } as Partial<HTMLElement>, [
    el("div", { class: "seats" }, [seatEl("you"), seatEl("them")]),
    el("div", { class: "arena-center" }, [
      el("div", { class: "faceoff", hidden: true }, [
        el("div", { class: "faceoff-title" }, [t("raceFaceOffTitle")]),
        el("div", { class: "faceoff-step", "aria-hidden": "true" } as Partial<HTMLElement>),
      ]),
      el("div", { class: "arena-live" }, [
        el("div", { class: "lead" }, [el("span", { class: "lead-text" })]),
        el("div", { class: "timer-row" }, [
          el("div", { class: "timer", role: "timer" }),
          el("div", { class: "final-count", "aria-hidden": "true" } as Partial<HTMLElement>),
        ]),
      ]),
      el("div", { class: "momentum", "aria-hidden": "true" } as Partial<HTMLElement>),
    ]),
  ]);
  app.append(
    el("main", { class: "card race-card" }, [
      arena,
      el("div", { id: "latest", class: "latest" }),
      el("div", { id: "race-clue", class: "race-clue", "aria-live": "polite" } as Partial<HTMLElement>),
      el("div", { id: "banner", class: "banner" }),
      el("div", { class: "guess-row" }, [
        input,
        el("button", { class: "send", onclick: submit, title: t("guessOrAskPlaceholder"), "aria-label": t("guessOrAskPlaceholder") } as Partial<HTMLButtonElement>, ["↑"]),
      ]),
      giveUpButton(),
      el("div", { id: "keeper", class: "keeper" }),
      el("div", { id: "live-log-head", class: "log-head" }),
      el("ul", { id: "my-guesses", class: "guesses" }),
      el("div", { id: "race-voice", class: "sr-only", "aria-live": "polite" } as Partial<HTMLElement>),
    ]),
  );
  input.focus();
  renderMatch();
  if (race.raf !== null) cancelAnimationFrame(race.raf);
  race.raf = requestAnimationFrame(raceLoop);
}

/** 3.9: Give up, shown after the first 30 seconds (raceLoop reveals it). The
 *  first click arms it ("Tap again to give up"); a second click within 3
 *  seconds ends the race, the other player wins, and both see the word. */
const GIVE_UP_AFTER_MS = 30_000;
function giveUpButton(): HTMLButtonElement {
  const btn = el("button", { id: "give-up", class: "give-up", hidden: true }, [t("liveGiveUp")]) as HTMLButtonElement;
  let armTimer: number | null = null;
  const disarm = () => {
    if (armTimer !== null) { window.clearTimeout(armTimer); armTimer = null; }
    btn.classList.remove("armed");
    btn.textContent = t("liveGiveUp");
  };
  btn.onclick = () => {
    if (race.ended) return;
    if (btn.classList.contains("armed")) {
      disarm();
      btn.disabled = true;
      live.client?.giveUp();
      return;
    }
    btn.classList.add("armed");
    btn.textContent = t("liveGiveUpConfirm");
    void playSound("tap");
    armTimer = window.setTimeout(disarm, 3000);
  };
  return btn;
}

/** Send a race guess. Warmth is scored by the server (authoritative); the row
 *  shows "scoring…" until the `scored` frame arrives, no placeholder number. */
function liveGuess(word: string): void {
  live.guesses.unshift({ word, warmth: null, correct: false });
  live.client?.guess(word);
  renderMatch();
}

/** 3.9: the newest of Wick's race clues. Both players get the same kind at
 *  the same moment: a warmer word to try (one tap guesses it), or a written
 *  clue, with a line in the menu language when the round is in another one. */
function renderClue(): void {
  const box = document.querySelector<HTMLDivElement>("#race-clue");
  if (!box) return;
  const clue = live.clues[live.clues.length - 1];
  if (!clue) { box.classList.remove("show"); box.replaceChildren(); return; }
  if (box.dataset.n === String(clue.n) && box.dataset.guessed === String(guessedClue(clue))) return;
  box.dataset.n = String(clue.n);
  box.dataset.guessed = String(guessedClue(clue));
  const body: (Node | string)[] = [el("div", { class: "clue-title" }, [t("liveClueTitle", clue.n).toLocaleUpperCase()])];
  if (clue.kind === "word") {
    const line = el("div", { class: "clue-word" }, [
      el("span", { class: "muted" }, [t("liveClueTry")]), " ",
      el("strong", {}, [clue.text]),
    ]);
    if (clue.rank) line.append(" ", el("span", { class: "clue-rank" }, [`#${clue.rank}`]));
    body.push(line);
  } else {
    body.push(el("div", { class: "clue-text" }, [clue.text]));
    if (clue.help) body.push(el("div", { class: "clue-help" }, [clue.help]));
  }
  const kids: (Node | string)[] = [el("span", { class: "clue-icon", "aria-hidden": "true" } as Partial<HTMLElement>, ["💡"]), el("div", { class: "clue-body" }, body)];
  if (clue.kind === "word" && !guessedClue(clue)) {
    kids.push(el("button", { class: "btn primary clue-go", onclick: () => { if (!race.ended) liveGuess(clue.text); } }, [t("liveClueGuess")]));
  }
  box.replaceChildren(...kids);
  box.classList.remove("show");
  void box.offsetWidth; // restart the entrance animation for a new clue
  box.classList.add("show");
}

function guessedClue(clue: ClueFrame): boolean {
  return clue.kind === "word" && live.guesses.some((g) => normalize(g.word) === normalize(clue.text));
}

/** One arena frame: clock, phase, face-off, lead, momentum. Touches the DOM
 *  only where something changed. */
function raceLoop(): void {
  race.raf = null;
  const arena = app.querySelector<HTMLElement>("#arena");
  if (!arena) return;
  const f = raceStep();
  const c = raceClock();
  const rm = prefersReducedMotion();
  const p = race.paint;
  if (c) {
    const phase = racePhase(c.remainingMs, false);
    if (p.phase !== phase) {
      p.phase = phase;
      arena.dataset.phase = phase;
      renderSeats();                       // the dance vocabulary follows the phase
      const frozen = phase === "expired";
      app.querySelectorAll<HTMLInputElement | HTMLButtonElement>(".race-card .guess-row input, .race-card .guess-row button")
        .forEach((n) => { n.disabled = frozen; });
    }
    // 3.9: Give up appears after 30 seconds, and goes once the clock runs out.
    const giveUp = app.querySelector<HTMLButtonElement>("#give-up");
    if (giveUp) {
      const show = c.elapsedMs >= GIVE_UP_AFTER_MS && phase !== "expired" && !raceYouSolved();
      if (giveUp.hidden === show) giveUp.hidden = !show;
    }
    // Face-off: 3, 2, 1, GUESS over the first seconds of the real clock.
    const step = race.faceOff ? faceOffStep(c.elapsedMs) : null;
    const stepKey = step === null ? "" : String(step);
    if (p.step !== stepKey) {
      const wasGo = p.step === "0";
      p.step = stepKey;
      const box = arena.querySelector<HTMLDivElement>(".faceoff")!;
      box.hidden = step === null;
      arena.classList.toggle("in-faceoff", step !== null);
      const n = box.querySelector<HTMLDivElement>(".faceoff-step")!;
      n.textContent = step === null ? "" : step === 0 ? t("raceFaceOffGo") : String(step);
      n.classList.remove("hit");
      void n.offsetWidth;                  // restart the planted pulse
      if (step !== null) n.classList.add("hit");
      if (step === 0 && !wasGo) {
        const inp = app.querySelector<HTMLInputElement>(".race-card .guess-row input");
        if (inp && document.activeElement !== inp) inp.focus();
      }
    }
    // Timer: the strongest text in the final 15 seconds, one pulse a second.
    const timerText = phase === "expired" ? t("raceTimeUpWaiting") : fmtRaceClock(c.remainingMs);
    const timer = arena.querySelector<HTMLDivElement>(".timer")!;
    if (p.timer !== timerText) { p.timer = timerText; timer.textContent = timerText; }
    const pulse = timerPulse(c.remainingMs, rm);
    const grow = phase === "final15" ? TIMER_GROW : 1;
    timer.style.transform = grow * pulse.scale === 1 ? "" : `scale(${(grow * pulse.scale).toFixed(3)})`;
    timer.style.opacity = pulse.opacity === 1 ? "" : pulse.opacity.toFixed(3);
    const count = finalCount(c.remainingMs);
    const countText = count === null ? "" : String(count);
    if (p.count !== countText) {
      p.count = countText;
      const fc = arena.querySelector<HTMLDivElement>(".final-count")!;
      fc.textContent = countText;
      fc.classList.remove("hit");
      void fc.offsetWidth;
      if (count !== null) fc.classList.add("hit");
    }
  }
  if (f) {
    // Lead: the old label out over 100 ms, the new one in over 160 ms.
    if (p.lead !== f.lead) {
      const first = p.lead === "";
      p.lead = f.lead;
      const lead = arena.querySelector<HTMLDivElement>(".lead")!;
      const text = lead.querySelector<HTMLSpanElement>(".lead-text")!;
      const apply = () => {
        text.textContent = t(LEAD_KEY[f.lead]);
        lead.dataset.lead = f.lead;
        lead.classList.remove("out");
        if (!first) { lead.classList.remove("in"); void lead.offsetWidth; lead.classList.add("in"); }
      };
      if (first) apply();
      else { lead.classList.remove("in"); lead.classList.add("out"); window.setTimeout(apply, 100); }
    }
    // Momentum: one slot under the clock, 800 ms, never over the input.
    if (f.event && p.event !== f.eventAt) {
      p.event = f.eventAt;
      const m = arena.querySelector<HTMLDivElement>(".momentum")!;
      m.textContent = t(MOMENTUM_KEY[f.event]);
      m.dataset.event = f.event;
      m.classList.remove("show");
      void m.offsetWidth;
      m.classList.add("show");
    }
  }
  race.raf = requestAnimationFrame(raceLoop);
}

function renderMatch(): void {
  if (!app.querySelector("#arena")) return;
  renderSeats();
  const latest = live.guesses[0];
  setBackdropHeat(bestScore(live.guesses));
  const latestEl = document.querySelector<HTMLDivElement>("#latest");
  if (latestEl) renderLatestChip(latestEl, latest);
  // Wick's most recent in-match answer (if any).
  const reply = live.replies[0];
  if (reply) showKeeper(reply.verdict, reply.reply);
  renderClue();
  renderSortHead("#live-log-head", live.guesses.length > 0, renderMatch);
  renderGuessList("#my-guesses", soloSortHottest ? sortGuessesHottest(live.guesses) : live.guesses);
  const banner = document.querySelector<HTMLDivElement>("#banner");
  if (banner && live.opponentLeft) {
    banner.textContent = t("liveOppLeftHangTight");
    banner.classList.add("show");
  }
}

/** A heat trail as dots, oldest first, painted by band (no scores). `jumpNode`
 *  puts a gold ring on one dot. */
function trailEl(bands: readonly HeatBand[], jumpNode: number | null = null): HTMLElement {
  const capped = capTrail(bands);
  const row = el("span", { class: "trail", role: "img", "aria-label": capped.map((b) => t(BAND_KEY[b])).join(", ") } as Partial<HTMLElement>);
  capped.forEach((b, i) => {
    if (i > 0) row.append(el("i", { class: "trail-link" }));
    const dot = el("i", { class: `trail-dot band-${b}${i === jumpNode ? " jump" : ""}` });
    dot.style.background = scoreColor(BAND_SCORE[b]);
    row.append(dot);
  });
  return row;
}

/** Two miniature routes and one neutral sentence, under the race recap. It
 *  draws bands, counts and a marker only: never a word or an exact opponent
 *  score. An opponent has no Efficiency here, because the protocol hides the
 *  guesses where they went colder. */
function comparisonEl(c: PathComparison): HTMLElement {
  const row = (name: string, seat: ComparisonSeat) =>
    el("div", { class: "cmp-row" }, [
      el("span", { class: "cmp-name" }, [name, el("span", { class: "cmp-count" }, [`${t("raceRecapGuesses")} ${seat.guessCount}`])]),
      trailEl(seat.bands, seat.jumpNode),
      el("span", { class: "cmp-eff" }, seat.efficiency === null ? [] : [String(seat.efficiency), el("small", {}, [t("pathStatEfficiency")])]),
    ]);
  return el("section", { class: "cmp" }, [
    el("div", { class: "cmp-title" }, [t("pathCmpTitle").toLocaleUpperCase()]),
    row(t("raceSeatYou"), c.you),
    row(opponentLabel(), c.them),
    el("p", { class: "cmp-line" }, [t(c.sentenceKey)]),
  ]);
}

function screenResult(result: MatchResult, word?: string, words?: Record<string, string>): void {
  race.ended = true;
  clear("dark");
  recapGate = new RematchGate();
  const recap = recapOf(result, live.kid);
  const leadChanges = race.frame?.leadChanges ?? 0;
  const headline: Record<Headline, string> = {
    turnedGreen: t("raceYouTurnedGreen"),
    gotThereFirst: t("raceTheyGotThere"),
    won: t("resultWon"),
    lost: t("resultLost"),
    draw: t("resultDraw"),
    void: t("reasonVoid"),
  };
  const reason: Record<MatchResult["reason"], string> = {
    solved: t("reasonSolved"),
    timeout: t("reasonTimeout"),
    forfeit: t("reasonForfeit"),
    void: t("reasonVoid"),
  };

  // The arena in its final state: only a seat the server marks solved is green.
  const arena = el("section", { class: `arena arena-result outcome-${recap.outcome}` }, [
    el("div", { class: "seats" }, [seatEl("you"), seatEl("them")]),
  ]);
  const youSeat = arena.querySelector<HTMLDivElement>("#seat-you")!;
  const themSeat = arena.querySelector<HTMLDivElement>("#seat-them")!;
  youSeat.classList.toggle("green", recap.youGreen);
  themSeat.classList.toggle("green", recap.themGreen);
  arena.classList.toggle("even", recap.outcome === "draw" || recap.outcome === "void");

  // The word is revealed to BOTH players — winner in green, loser in red.
  const revealColor = recap.outcome === "win" ? "rgb(77,158,71)" : recap.outcome === "loss" ? "rgb(232,66,54)" : "rgb(125,92,235)";
  const reveal = el("div", { class: "reveal" }, [
    el("p", { class: "center muted reveal-label" }, [t("theWordWas")]),
  ]);
  if (word) {
    const w = el("p", { class: "reveal-word" }, [word]);
    w.style.color = revealColor;
    reveal.append(w);
    // A cross-language race: show what the other player was hunting.
    const theirs = words ? Object.entries(words).find(([, v]) => v !== word) : undefined;
    if (theirs) reveal.append(el("p", { class: "center muted reveal-label" }, [t("raceTheirWord", theirs[1], LANG_LABEL[theirs[0] as Lang] ?? theirs[0])]));
    // 3.9: the clues Wick gave, under the answer, so a learner sees how each
    // one pointed at the word.
    if (live.clues.length > 0) {
      reveal.append(el("div", { class: "clue-recap" }, [
        el("div", { class: "clue-title" }, [`💡 ${t("liveCluesYouGot").toLocaleUpperCase()}`]),
        ...live.clues.map((c) => el("div", { class: "clue-recap-row" }, [
          el("div", {}, [c.kind === "word" ? `${t("liveClueTry")} ${c.text}${c.rank ? ` #${c.rank}` : ""}` : c.text]),
          ...(c.help ? [el("div", { class: "clue-help" }, [c.help])] : []),
        ])),
      ]));
    }
  }

  const stat = (label: string, you: Node | string, them: Node | string) =>
    el("div", { class: "recap-row" }, [el("span", { class: "recap-k" }, [label]), el("span", { class: "recap-v" }, [you]), el("span", { class: "recap-v" }, [them])]);
  const stats = el("div", { class: "recap" }, [
    el("div", { class: "recap-row recap-head" }, [el("span"), el("span", { class: "recap-v" }, [t("raceSeatYou")]), el("span", { class: "recap-v" }, [t("raceSeatOpponent")])]),
    stat(t("raceRecapGuesses"), String(recap.youGuesses), String(recap.themGuesses)),
    stat(t("raceRecapBest"), t(BAND_KEY[recap.youBand]), t(BAND_KEY[recap.themBand])),
  ]);
  if (race.trails.you.length > 0) {
    // The opponent trail only shows when this client saw their progress live.
    stats.append(stat(t("raceRecapTrail"), trailEl(race.trails.you), race.trails.them.length > 0 ? trailEl(race.trails.them) : ""));
  }
  // 3.9: your own route from your own scores, and theirs from public progress.
  // The word that solved a race never comes back scored, so it is added here.
  const yourScores = [...live.guesses].reverse().filter((g) => g.warmth !== null).map((g) => (g.warmth as number) * 100);
  if (recap.youGreen && yourScores[yourScores.length - 1] !== 100) yourScores.push(100);
  const themResult = result.players.find((p) => p.id !== live.kid);
  const comparison = comparisonOf({
    voided: result.reason === "void",
    you: { scores: yourScores, guessCount: recap.youGuesses, solved: recap.youGreen },
    them: { samples: race.oppProgress.samples, guessCount: recap.themGuesses, best: themResult?.bestWarmth ?? 0, solved: recap.themGreen },
  });
  const raceCard: CardMeta | null = yourScores.length === 0 ? null : (() => {
    const path = pathFacts(yourScores, recap.youGreen, recap.youGuesses);
    const brand = t("cardBrandRace");
    return { puzzleNumber: 0, brand, guesses: recap.youGuesses, solved: recap.youGreen, heat: yourScores, host: location.host, path, alt: pathCardLine(brand, path, location.host, t) };
  })();

  // Finish time when someone solved; a timeout already says so in the line above.
  const summary = el("p", { class: "center recap-line" }, [
    recap.finishMs !== null ? `${t("raceRecapFinish")} ${fmtElapsed(recap.finishMs)} · ` : "",
    `${t("raceRecapLeadChanges")} ${leadChanges}`,
  ]);

  // One tap: a friend rematch re-presents the same code; a Quick Match races
  // someone new. The gate makes a second tap do nothing.
  const again = el("button", { id: "result-again", class: "btn primary" }, [live.friendCode ? t("raceRematch") : t("raceSomeoneNew")]);
  again.onclick = () => {
    if (!recapGate.request()) return;
    void playSound("tap");
    again.disabled = true;
    if (live.friendCode) {
      again.textContent = t("raceWaitingRematch");
      // Stay on this recap until both have tapped; pairing opens the face-off.
      startLive(live.mode, live.friendCode, undefined, { keepScreen: true });
    } else {
      startLive(live.mode);
    }
  };

  app.append(
    el("main", { class: "card race-card" }, [
      arena,
      el("h2", { class: `recap-title outcome-${recap.outcome}` }, [headline[recap.headline]]),
      el("p", { class: "center muted" }, [
        result.gaveUp ? t(result.gaveUp === live.kid ? "liveYouGaveUp" : "liveOppGaveUp") : reason[result.reason],
      ]),
      ...(word ? [reveal] : []),
      summary,
      stats,
      ...(comparison ? [comparisonEl(comparison)] : []),
      again,
      el("button", { class: "btn secondary", onclick: () => { void shareRaceResult(recap.outcome, recap.youGuesses, raceCard); } }, [t("raceShareResult")]),
      el("button", { class: "btn ghost", onclick: () => { leaveLive(); } }, [t("backHome")]),
    ]),
  );

  // The Wicks act out the result. A local solve plays the solved sequence and
  // stays green; the opponent freezes in its last public color. A loss turns
  // only the opponent green, with a short accent, and the local Wick gives one
  // annoyed side-eye. Timeouts and draws keep both non-green and still.
  const size = raceSeatSize();
  const latest = live.guesses.find((g) => g.warmth !== null && g.warmth < 1);
  const youStart = latest ? latest.warmth! * 100 : recap.youGuesses > 0 ? BAND_SCORE[recap.youBand === "solved" ? "danger" : recap.youBand] : null;
  const youWick = ensureWick(youSeat.querySelector<HTMLDivElement>(".seat-wick")!, {
    score: youStart, size, id: "recap-you", race: true, dance: false,
    stance: recap.outcome === "loss" ? () => SIDE_EYE : null,
  });
  if (recap.youGreen) youWick.setScore(100);
  else if (recap.outcome === "loss") youWick.cue("repeat");
  const themWick = ensureWick(themSeat.querySelector<HTMLDivElement>(".seat-wick")!, {
    score: recap.themGreen ? 100 : BAND_SCORE[recap.themBand], size, id: "recap-them", race: true, dance: false,
  });
  if (recap.themGreen) themWick.cue("leap");
  paintSeat(youSeat, recap.youBand, recap.youGuesses, recap.youGreen ? 100 : BAND_SCORE[recap.youBand], t("raceSeatYou"), true);
  paintSeat(themSeat, recap.themBand, recap.themGuesses, recap.themGreen ? 100 : BAND_SCORE[recap.themBand], opponentLabel(), true);

  if (recap.outcome === "win") launchConfetti();
  document.querySelector<HTMLButtonElement>("#result-again")?.focus({ preventScroll: true });
}

/** Share a public-safe line: the outcome and guess count, never the word. */
async function shareRaceResult(outcome: Outcome, guesses: number, card: CardMeta | null = null): Promise<void> {
  const text = outcome === "win" ? t("raceShareWon", guesses) : outcome === "loss" ? t("raceShareLost") : t("raceShareDraw");
  const url = "https://guesswick.com";
  // 3.9: the Path Card goes along where the share sheet takes files. Your own
  // route only, as numbers. Anywhere else this stays the text line it always was.
  const file = card ? await cardPng(card) : null;
  const nav = navigator as Navigator & { canShare?: (d?: ShareData) => boolean };
  if (file && typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], text: `${text} ${url}` }); return; }
    catch (e) { if ((e as { name?: string }).name === "AbortError") return; }
  }
  if (typeof navigator.share === "function") {
    try { await navigator.share({ text, url }); return; }
    catch (e) { if ((e as { name?: string }).name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast(t("duelCopied")); }
  catch { toast(`${text} ${url}`); }
}

/** A generous confetti burst over the whole viewport (winner celebration). */
function launchConfetti(count = 160): void {
  const layer = document.createElement("div");
  layer.className = "confetti-layer";
  const colors = ["#4d9e47", "#e84236", "#ed6b2e", "#f2a624", "#7d5ceb", "#f0b030", "#59bdb5"];
  for (let i = 0; i < count; i++) {
    const bit = document.createElement("i");
    bit.className = "confetti-bit";
    const size = 6 + Math.random() * 9;
    bit.style.left = Math.random() * 100 + "vw";
    bit.style.width = size + "px";
    bit.style.height = size * (0.4 + Math.random() * 0.8) + "px";
    bit.style.background = colors[Math.floor(Math.random() * colors.length)]!;
    bit.style.opacity = String(0.75 + Math.random() * 0.25);
    bit.style.animationDuration = 1.8 + Math.random() * 2.0 + "s";
    bit.style.animationDelay = Math.random() * 0.7 + "s";
    layer.appendChild(bit);
  }
  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), 5000);
}

function leaveLive(): void {
  stopRaceMusic();
  live.client?.close();
  live.client = null;
  screenHome();
}

function showError(message: string): void {
  stopRaceMusic();
  clear("dark");
  app.append(
    el("main", { class: "card" }, [
      wickBox("mascot-wrap", { score: 5, size: 120, id: "err" }),
      el("h2", {}, ["Something went sideways"]),
      el("p", { class: "center muted" }, [message]),
      el("button", { class: "btn primary", onclick: goHome }, [t("back")]),
    ]),
  );
}

/** A dropped race: clearly a network problem, never drawn as a loss. */
function screenRaceConnLost(): void {
  stopRaceMusic();
  race.ended = true;
  clear("dark");
  const icon = el("div", { class: "conn-icon", "aria-hidden": "true" } as Partial<HTMLElement>);
  icon.innerHTML = '<svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8.8a15 15 0 0 1 20 0"/><path d="M5.5 12.3a10 10 0 0 1 13 0"/><path d="M9 15.8a5 5 0 0 1 6 0"/><circle cx="12" cy="19.2" r="0.9" fill="currentColor"/><path d="M3 3l18 18"/></svg>';
  app.append(
    el("main", { class: "card race-card conn-lost" }, [
      icon,
      el("h2", {}, [t("raceConnLostTitle")]),
      el("p", { class: "center muted" }, [t("raceConnLostBody")]),
      el("button", { class: "btn primary", onclick: () => { void playSound("tap"); startLive(live.mode, live.friendCode); } }, [t("retry")]),
      el("button", { class: "btn ghost", onclick: leaveLive }, [t("backHome")]),
    ]),
  )
}

// ── shared ──
/** The answer's meaning for the solved/revealed line: the menu-language word
 *  when playing in English, the English word when playing in another language. */
function soloAnswerMeaning(): string | null {
  if (sp.lang === "en") return answerGloss(sp.secretWord, getLang());
  return sp.secretWord ? sp.secretWord.en : null;
}

function guessRowEl(g: Guess): HTMLElement {
  return guessRowElFor(g, sp.lang);
}
/** A guess row for a round played in `lang` (the tutorial has its own round). */
function guessRowElFor(g: Guess, lang: PlayLang): HTMLElement {
  const pending = g.warmth === null;
  const fill = el("i");
  fill.style.width = pending ? "0%" : `${Math.round(g.warmth! * 100)}%`;
  if (!pending) fill.style.background = scoreColor(g.warmth! * 100);
  // Meanings help a learner playing in English. In a round played in the
  // menu language the guesses already are that language, so nothing to add.
  const meaning = lang === "en" ? guessGloss(g.word, getLang()) : null;
  return el("li", { class: "guess-item" }, [
    el("span", { class: "gw" }, meaning ? [g.word, el("small", { class: "gm" }, [` · ${meaning}`])] : [g.word]),
    el("span", { class: "gb" }, [fill]),
    el("span", { class: pending ? "gp muted" : "gp" }, [heatText(g)]),
  ]);
}
function renderGuessList(sel: string, guesses: Guess[]): void {
  const list = document.querySelector<HTMLUListElement>(sel);
  if (!list) return;
  list.replaceChildren(...guesses.map(guessRowEl));
}

// ── boot ──
//  A shared invite link lands at guesswick.com/p/<code>?m=… , which the server
//  redirects to "/?p=<code>&m=…". Read that here and drop straight into the match.
//  No app needed; anyone with the link can play. Dare links (m=dare) were retired
//  in 3.3: they land on Home with a short note instead of a dead match.
/** Mirror the menu language onto <html lang> and fetch its meanings dictionary
 *  (zh only today). When it arrives mid-round, redraw so the rows pick it up. */
function applyLang(): void {
  const lang = getLang();
  document.documentElement.lang = lang === "zh" ? "zh-Hans" : lang;
  void loadGloss(lang).then((fresh) => {
    if (fresh && document.querySelector("#latest")) renderSolo();
  });
}

function boot(): void {
  applyLang();
  mountMusicPill();
  armHotkeys();
  mountBackdrop();
  initEvents(httpBase, live.kid);
  // A daily solved offline goes onto the race board once we can reach the server.
  void flushBoard(httpBase, todaysDaily().puzzleNumber);
  window.addEventListener("online", () => { void flushBoard(httpBase, todaysDaily().puzzleNumber); });
  // Browsers refuse to start audio outside a user gesture, so the AudioContext
  // is only built on the first real tap or keypress.
  armAudioUnlock(musicEnabled);
  scheduleReminder();
  const params = new URLSearchParams(location.search);

  // An old ghost-race link (the Ghost Race was removed in 3.7). It opens the
  // same word as a normal round. Both shapes: /r/<run> and ?r=<run>.
  const pathRun = /^\/r\/(.+)$/.exec(location.pathname)?.[1];
  const r = (pathRun ?? params.get("r") ?? "").trim();
  if (r) {
    const run = decodeRun(r);
    // "/" not location.pathname: for a /r/<run> link the pathname IS the run, so
    // reusing it would leave the whole payload sitting in the address bar.
    history.replaceState(null, "", "/");
    if (run) {
      openRaceLink(run);
      return;
    }
    console.warn("[wick] old race link was malformed, ignored");
  }

  // A puzzle's own link, for a video or a bio: guesswick.com/1483. Not /p/1483,
  // which is a race invite and opens the iPhone app. A day to come goes Home.
  const n = Number(/^\/(\d{1,6})$/.exec(location.pathname)?.[1]);
  if (n) {
    history.replaceState(null, "", "/");
    const past = pastPuzzles().find((p) => p.puzzleNumber === n);
    if (past) { startArchivePuzzle(past); return; }
    if (n === todaysDaily().puzzleNumber) { startDaily(); return; }
  }

  // Leave a Word: /w/<code> lands here as ?w=. Kept in the address bar, so a
  // refresh comes back to the same round.
  const left = params.get("w")?.trim();
  if (left) { void screenLeft(left); return; }

  const code = params.get("p")?.trim();
  const m = params.get("m");
  if (code) {
    // Clean the URL so a refresh doesn't try to rejoin a now-consumed invite.
    history.replaceState(null, "", location.pathname);
    if (m === "dare") {
      screenHome();
      toast(t("dareRetired"));
      return;
    }
    startLive("casual", code, false);
    return;
  }
  // The daily comes first. Home (and the tutorial) is one tap back, and it is
  // the landing page again once today's puzzle is over.
  if (dailyOver()) screenHome(); else startDaily();
}
initPwa();
boot();
