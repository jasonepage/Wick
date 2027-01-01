// SPDX-License-Identifier: MPL-2.0
//
//  leftwords.ts: Leave a Word. Someone picks a secret word and shares one link;
//  a friend, or a whole group chat, hunts for it whenever they like. The
//  sender sees how each person got there.
//
//  The word never leaves the server until a player has finished (solved or gave
//  up), and nobody sees anyone's guesses before that either. Guesses are scored
//  through /warmth and /keeper by the link's code.
//
//  What can be typed for others to see: a name and a one-line tease. Both are
//  short, links are refused, and the tease may not name the word. Guesses are
//  shown only when they are real words.
//
//  Kept in memory and, with a data folder (WICK_DATA_DIR), in left-words.json.
//  A word and everything about it is deleted after KEEP_MS.
//

import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { hashId } from "./board.js";
import { isRealWord } from "./dictionary.js";
import { leaksSecret } from "./keeper.js";
import { type Lang } from "./lang.js";
import { isBlockedGuess, isBlockedSecret, isSlur } from "./moderation.js";
import { normalizeWord, sameWord } from "./room.js";
import { mentionsSecret } from "./tally.js";

export const KEEP_MS = 30 * 86_400_000;
/** Anyone may finish; only this many results, the latest, are kept and shown. */
export const MAX_PLAYS = 50;
// shortcut: past this many on one link, the earliest players count twice if they come back.
const MAX_EARLIER = 20_000;
export const MAX_GUESSES = 300;
// shortcut: the whole store is one JSON file, move to a database if this cap is ever reached.
const MAX_WORDS = 5_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LEN = 8;

export interface PathStep { w: string; s: number }
export interface Play { name: string; g: number; q: number; gu: boolean; path: PathStep[] }
interface StoredPlay extends Play { key: string; back?: boolean }
interface LeftWord {
  code: string; word: string; lang: Lang; from: string; hook: string;
  owner: string; at: number; opened: boolean; plays: StoredPlay[];
  /** Everyone who finished, and the keys of those whose result has made way. */
  total: number; earlier: string[]; earlierBack: number;
}

export interface WordView {
  code: string; lang: Lang; from: string; hook: string; mine: boolean; done: boolean;
  /** Only for the sender and for players who have finished. */
  word?: string;
  /** The latest results, oldest first. `total` counts everyone. */
  plays?: Play[];
  total?: number;
}

export type LeaveError = "bad_id" | "bad_word" | "bad_text" | "hook_leaks" | "full" | "gone" | "not_solved";
type Fail = { ok: false; reason: LeaveError };
const fail = (reason: LeaveError): Fail => ({ ok: false, reason });

/** A short line others will see, tidied; null when it may not be shown. */
export function cleanLine(raw: unknown, max: number, blocked: (w: string) => boolean): string | null {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[\p{C}\s]+/gu, " ").trim();
  if ([...s].length > max || /[/@]|\w\.\w{2,}/.test(s)) return null;
  return [s, ...s.split(" ")].some((w) => blocked(w)) ? null : s;
}

function playerKey(kid: unknown): string | null {
  return typeof kid === "string" && kid.length >= 8 && kid.length <= 128 ? hashId(kid) : null;
}

const publicPlay = ({ name, g, q, gu, path }: StoredPlay): Play => ({ name, g, q, gu, path });

const hasFinished = (w: LeftWord, key: string): boolean => w.plays.some((p) => p.key === key) || w.earlier.includes(key);

export class LeftWords {
  private readonly words = new Map<string, LeftWord>();
  private file: string | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly now: () => number) {}

  /** `word` must already have passed validateSecret. `re` is the code of the
   *  word this one answers ("Leave one back"). */
  leave(input: { word: string; lang: Lang; from?: unknown; hook?: unknown; kid: unknown; re?: unknown }): { ok: true; code: string } | Fail {
    const owner = playerKey(input.kid);
    if (!owner) return fail("bad_id");
    const word = normalizeWord(input.word);
    if (!word || /\s/.test(word) || word.length > 64 || isBlockedSecret(word)) return fail("bad_word");
    const from = cleanLine(input.from, 24, isSlur);
    const hook = cleanLine(input.hook, 80, isBlockedSecret);
    if (from === null || hook === null) return fail("bad_text");
    if (leaksSecret(hook, word) || mentionsSecret(hook, [word])) return fail("hook_leaks");
    this.prune();
    if (this.words.size >= MAX_WORDS) return fail("full");
    let code: string;
    do { code = Array.from({ length: CODE_LEN }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(""); } while (this.words.has(code));
    this.words.set(code, { code, word, lang: input.lang, from, hook, owner, at: this.now(), opened: false, plays: [], total: 0, earlier: [], earlierBack: 0 });
    const answered = this.find(input.re)?.plays.find((p) => p.key === owner);
    if (answered) answered.back = true;
    this.scheduleSave();
    return { ok: true, code };
  }

  /** The secret behind a code, for scoring. Never send it to a player. */
  secretOf(code: unknown): { word: string; lang: Lang } | null {
    const w = this.find(code);
    return w ? { word: w.word, lang: w.lang } : null;
  }

  /** What the link preview may say. */
  card(code: string): { from: string; hook: string } | null {
    const w = this.find(code);
    return w ? { from: w.from, hook: w.hook } : null;
  }

  open(code: unknown, kid: unknown): WordView | null {
    const w = this.find(code);
    const key = playerKey(kid);
    if (!w || !key) return null;
    const mine = w.owner === key;
    const done = hasFinished(w, key);
    if (!mine && !w.opened) { w.opened = true; this.scheduleSave(); }
    const view: WordView = { code: w.code, lang: w.lang, from: w.from, hook: w.hook, mine, done };
    if (mine || done) { view.word = w.word; view.plays = w.plays.map(publicPlay); view.total = w.total; }
    return view;
  }

  /** A finished round. The first one per player counts. */
  finish(code: unknown, input: { kid: unknown; name?: unknown; guesses?: unknown; q?: unknown; gu?: unknown }): { ok: true; view: WordView } | Fail {
    const w = this.find(code);
    if (!w) return fail("gone");
    const key = playerKey(input.kid);
    if (!key) return fail("bad_id");
    if (w.owner !== key && !hasFinished(w, key)) {
      const name = cleanLine(input.name, 24, isSlur);
      if (name === null) return fail("bad_text");
      const gu = input.gu === true;
      let steps = (Array.isArray(input.guesses) ? input.guesses.slice(-MAX_GUESSES) : []).flatMap((x): PathStep[] => {
        const o = x as { w?: unknown; s?: unknown } | null;
        return typeof o?.w === "string" && o.w.length <= 64 && typeof o.s === "number" && Number.isFinite(o.s)
          ? [{ w: normalizeWord(o.w), s: Math.round(Math.max(0, Math.min(100, o.s))) }] : [];
      });
      if (!gu) {
        const hit = steps.findIndex((x) => sameWord(x.w, w.word));
        if (hit < 0) return fail("not_solved");
        steps = steps.slice(0, hit + 1);
      }
      const q = typeof input.q === "number" && Number.isInteger(input.q) ? Math.max(0, Math.min(MAX_GUESSES, input.q)) : 0;
      const path = steps.filter((x) => sameWord(x.w, w.word) || (isRealWord(x.w, w.lang) && !isBlockedGuess(x.w)));
      w.plays.push({ key, name, g: steps.length, q, gu, path });
      w.total++;
      if (w.plays.length > MAX_PLAYS) {
        const out = w.plays.shift()!;
        w.earlier.push(out.key);
        if (w.earlier.length > MAX_EARLIER) w.earlier.shift();
        if (out.back) w.earlierBack++;
      }
      this.scheduleSave();
    }
    return { ok: true, view: this.open(code, input.kid)! };
  }

  /** The words this player left, newest first. */
  mine(kid: unknown): { code: string; word: string; plays: number }[] {
    const key = playerKey(kid);
    if (!key) return [];
    return [...this.words.values()]
      .filter((w) => w.owner === key && !this.expired(w))
      .sort((a, b) => b.at - a.at)
      .map((w) => ({ code: w.code, word: w.word, plays: w.total }));
  }

  /** Is it working? `returned` counts finished plays that left a word back. */
  stats(): { left: number; opened: number; finished: number; returned: number } {
    const all = [...this.words.values()].filter((w) => !this.expired(w));
    const sum = (f: (w: LeftWord) => number) => all.reduce((n, w) => n + f(w), 0);
    return {
      left: all.length, opened: all.filter((w) => w.opened).length, finished: sum((w) => w.total),
      returned: sum((w) => w.earlierBack + w.plays.filter((p) => p.back).length),
    };
  }

  private expired(w: LeftWord): boolean { return this.now() - w.at > KEEP_MS; }

  private find(code: unknown): LeftWord | null {
    const w = typeof code === "string" ? this.words.get(code.trim().toUpperCase()) : undefined;
    return w && !this.expired(w) ? w : null;
  }

  private prune(): void {
    for (const [code, w] of this.words) if (this.expired(w)) this.words.delete(code);
  }

  // ── persistence ─────────────────────────────────────────────────────────────

  persistTo(file: string): number {
    this.file = file;
    try {
      for (const w of JSON.parse(readFileSync(file, "utf8")) as LeftWord[]) {
        if (typeof w?.code === "string" && typeof w.word === "string" && Array.isArray(w.plays)) {
          // Files saved before links were unlimited have no totals.
          this.words.set(w.code, { ...w, total: w.total ?? w.plays.length, earlier: w.earlier ?? [], earlierBack: w.earlierBack ?? 0 });
        }
      }
    } catch (e) {
      // No file yet is normal. An unreadable one is set aside, not overwritten.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn(`[wick-api] could not read left words: ${String(e)}`);
        try { renameSync(file, `${file}.bad`); } catch { /* nothing to set aside */ }
      }
    }
    this.prune();
    return this.words.size;
  }

  private scheduleSave(): void {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveNow(); }, 3000);
    this.saveTimer.unref?.();
  }

  saveNow(): void {
    if (!this.file) return;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    this.prune();
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify([...this.words.values()]));
      renameSync(tmp, this.file);
    } catch (e) {
      console.warn(`[wick-api] could not save left words: ${String(e)}`);
    }
  }
}
