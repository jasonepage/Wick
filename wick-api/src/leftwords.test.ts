import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LeftWords, KEEP_MS, MAX_PLAYS } from "./leftwords.js";
import { renderInviteHtml, leftWordCopy } from "./preview.js";

const ANN = "web-ann-install", BOB = "web-bob-install", CAT = "web-cat-install";
function setup(extra: Record<string, unknown> = {}) {
  const clock = { t: 1_000_000 };
  const store = new LeftWords(() => clock.t);
  const r = store.leave({ word: "Lantern", lang: "en", from: "Ann", hook: "think camping", kid: ANN, ...extra });
  if (!r.ok) throw new Error(r.reason);
  return { clock, store, code: r.code };
}
const solve = [{ w: "tent", s: 40 }, { w: "zzqx", s: 1 }, { w: "lantern", s: 100 }, { w: "late", s: 3 }];

describe("Leave a Word", () => {
  it("hides the word and everyone's paths until a player finishes", () => {
    const { store, code } = setup();
    store.finish(code, { kid: BOB, name: "Bob", guesses: solve, q: 2 });
    const before = store.open(code, CAT)!;
    expect(before).toEqual({ code, lang: "en", from: "Ann", hook: "think camping", mine: false, done: false });
    expect(store.open(code, ANN)!.plays).toHaveLength(1); // the sender always sees
    const after = store.finish(code, { kid: CAT, guesses: [], gu: true });
    expect(after.ok && after.view.word).toBe("lantern");
    expect(after.ok && after.view.plays!.map((p) => p.name)).toEqual(["Bob", ""]);
    expect(JSON.stringify(after)).not.toContain("key");
  });

  it("only takes a solve that holds the word, and shows real words only", () => {
    const { store, code } = setup();
    expect(store.finish(code, { kid: BOB, guesses: [{ w: "tent", s: 100 }] })).toEqual({ ok: false, reason: "not_solved" });
    const r = store.finish(code, { kid: BOB, guesses: solve });
    expect(r.ok && r.view.plays![0]).toMatchObject({ g: 3, gu: false, path: [{ w: "tent", s: 40 }, { w: "lantern", s: 100 }] });
    store.finish(code, { kid: BOB, guesses: [], gu: true }); // the first result stands
    expect(store.open(code, ANN)!.plays).toHaveLength(1);
  });

  it("refuses links, slurs, a rude word and a tease that names the word", () => {
    const { store } = setup();
    const leave = (x: Record<string, unknown>) => store.leave({ word: "lantern", lang: "en", kid: ANN, ...x });
    expect(leave({ hook: "see evil.com" })).toEqual({ ok: false, reason: "bad_text" });
    expect(leave({ from: "http://x" })).toEqual({ ok: false, reason: "bad_text" });
    expect(leave({ from: "f4ggot" })).toEqual({ ok: false, reason: "bad_text" });
    expect(leave({ hook: "two lanterns" })).toEqual({ ok: false, reason: "hook_leaks" });
    expect(leave({ word: "shit" })).toEqual({ ok: false, reason: "bad_word" });
    expect(leave({ word: "ice cream" })).toEqual({ ok: false, reason: "bad_word" });
    expect(leave({ kid: "x" })).toEqual({ ok: false, reason: "bad_id" });
  });

  it("counts a word left back once, and only from someone who finished", () => {
    const { store, code } = setup();
    store.leave({ word: "river", lang: "en", kid: CAT, re: code });
    expect(store.stats().returned).toBe(0);
    store.finish(code, { kid: BOB, guesses: solve });
    store.leave({ word: "river", lang: "en", kid: BOB, re: code });
    store.leave({ word: "stone", lang: "en", kid: BOB, re: code });
    expect(store.stats()).toMatchObject({ left: 4, finished: 1, returned: 1 });
  });

  it("never fills up: everyone finishes and sees the word, the latest results show", () => {
    const file = join(mkdtempSync(join(tmpdir(), "wick-")), "left.json");
    const { clock, store, code } = setup();
    const n = MAX_PLAYS * 5;
    store.persistTo(file);
    for (let i = 0; i < n; i++) {
      const r = store.finish(code, { kid: `web-player-${i}`, name: `P${i}`, guesses: i % 2 ? solve : [], gu: i % 2 === 0 });
      expect(r.ok && r.view.word).toBe("lantern");
      if (i === 0) store.leave({ word: "river", lang: "en", kid: "web-player-0", re: code });
    }
    store.saveNow();
    const again = new LeftWords(() => clock.t);
    again.persistTo(file);
    for (const s of [store, again]) {
      const view = s.open(code, ANN)!;
      expect(view.total).toBe(n);
      expect(view.plays).toHaveLength(MAX_PLAYS);
      expect(view.plays!.at(-1)!.name).toBe(`P${n - 1}`);
      // The first player's result made way, but they are still done and not counted twice.
      expect(s.open(code, "web-player-0")).toMatchObject({ done: true, word: "lantern" });
      s.finish(code, { kid: "web-player-0", guesses: solve });
      expect(s.mine(ANN)[0]!.plays).toBe(n);
      expect(s.stats()).toMatchObject({ finished: n, returned: 1 });
    }
  });

  it("takes a solve after more guesses than it keeps", () => {
    const { store, code } = setup();
    const long = [...Array.from({ length: 400 }, () => ({ w: "tent", s: 40 })), { w: "lantern", s: 100 }];
    expect(store.finish(code, { kid: BOB, guesses: long }).ok).toBe(true);
  });

  it("reads a file saved before links were unlimited", () => {
    const file = join(mkdtempSync(join(tmpdir(), "wick-")), "left.json");
    const { clock, store, code } = setup();
    store.persistTo(file);
    store.finish(code, { kid: BOB, guesses: solve });
    store.saveNow();
    const old = JSON.parse(readFileSync(file, "utf8")).map(({ total, earlier, earlierBack, ...w }: Record<string, unknown>) => w);
    writeFileSync(file, JSON.stringify(old));
    const again = new LeftWords(() => clock.t);
    again.persistTo(file);
    expect(again.open(code, ANN)!.total).toBe(1);
    expect(again.finish(code, { kid: CAT, guesses: [], gu: true }).ok).toBe(true);
  });

  it("survives a restart and forgets after 30 days", () => {
    const file = join(mkdtempSync(join(tmpdir(), "wick-")), "left.json");
    const { clock, store, code } = setup();
    store.persistTo(file);
    store.saveNow();
    const again = new LeftWords(() => clock.t);
    expect(again.persistTo(file)).toBe(1);
    expect(again.mine(ANN)).toEqual([{ code, word: "lantern", plays: 0 }]);
    clock.t += KEEP_MS + 1;
    expect(again.open(code, BOB)).toBeNull();
    expect(again.secretOf(code)).toBeNull();
    expect(again.mine(ANN)).toEqual([]);
  });

  it("previews with the sender's name, escaped, and never the word", () => {
    const html = renderInviteHtml({ code: "X", copy: leftWordCopy({ from: "<b>Ann", hook: "think camping" }), playLink: "/?w=X", appLink: "/w/X" });
    expect(html).toContain("&lt;b&gt;Ann left a word with Wick");
    expect(html).toContain("think camping");
    expect(leftWordCopy(null).title).toBe("A word was left with Wick");
  });
});
