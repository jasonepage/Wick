import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addsToVerdict } from "../src/net/api.ts";
import { GUESS_IDEAS } from "../src/game/guessideas.ts";
import { closerSlots, depthOf, flight, overlaps, wordUnder } from "../src/game/dive.ts";

const w = (word: string, rank: number) => ({ word, rank, color: "#fff" });

test("closer is always a shorter distance, and the secret is at zero", () => {
  assert.equal(depthOf(1), 0);
  assert.ok(depthOf(7) < depthOf(51) && depthOf(51) < depthOf(4000));
});

test("the ring holds exactly the words closer than the latest guess", () => {
  assert.equal(closerSlots([w("monster", 7)]).length, 5);
  assert.equal(closerSlots([w("closest", 2)]).length, 0);
  assert.equal(closerSlots([w("magic", 51)]).length, 0);
  assert.equal(closerSlots([]).length, 0);
});

test("only the player's own words are ever named", () => {
  const ring = closerSlots([w("monster", 7), w("vampire", 4), w("pizza", 5000)]);
  assert.deepEqual(ring.filter((s) => s.word).map((s) => s.word), ["vampire"]);
});

test("the scenery and the word ideas never show a daily or practice answer", () => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../src/game/${f}.json`, import.meta.url), "utf8"));
  const pool: Record<string, string>[] = read("dailyPool");
  for (const [lang, words] of Object.entries(read("diveWords") as Record<string, string[]>)) {
    const answers = new Set(pool.map((w) => w[lang]!.toLowerCase()));
    assert.ok(words.length >= 150, lang);
    const ideas = GUESS_IDEAS[lang as keyof typeof GUESS_IDEAS];
    assert.ok(ideas.length >= 20, lang);
    assert.deepEqual([...words, ...ideas].filter((w) => answers.has(w.toLowerCase())), [], lang);
  }
});

test("a frame stamped before the takeoff does not break the flight", () => {
  for (const slow of [false, true]) {
    assert.equal(flight(285, 60, -0.004, slow), 285);
    for (let t = -0.02; t < 4; t += 0.01) assert.ok(Number.isFinite(flight(285, 60, t, slow)));
  }
});

test("a tap guesses the front word, or the nearest within a fingertip", () => {
  const at = (word: string, x: number) => ({ word, x, y: 0, w: 40, h: 20 });
  const field = [at("back", 0), at("front", 10), at("far", 200)];
  assert.equal(wordUnder(field, 5, 0), "front");
  assert.equal(wordUnder(field, 228, 0), "far");
  assert.equal(wordUnder(field, 100, 0), null);
});

test("two words touch only when their boxes do, gap included", () => {
  const box = (x: number, y: number) => ({ x, y, w: 40, h: 20 });
  assert.equal(overlaps(box(0, 0), box(39, 0), 0), true);
  assert.equal(overlaps(box(0, 0), box(41, 0), 0), false);
  assert.equal(overlaps(box(0, 0), box(41, 0), 9), true);
  assert.equal(overlaps(box(0, 0), box(0, 21), 0), false);
});

test("a reply that only repeats the verdict is not shown twice", () => {
  assert.equal(addsToVerdict("Yes.", "Yes", "Yes"), false);
  assert.equal(addsToVerdict("Sí.", "Yes", "Sí"), false);
  assert.equal(addsToVerdict("是。", "Yes", "是"), false);
  assert.equal(addsToVerdict("", "No", "No"), false);
  assert.equal(addsToVerdict("Yes, sadly.", "Yes", "Yes"), true);
});
