import { describe, expect, test } from "vitest";
import { jobFor } from "../../jobs";
import { fence } from "../../jobs/fence";
import { bread } from "../../jobs/bread";
import { garden } from "../../jobs/garden";
import { landsOn, sameWords, tidy } from "../../convex/listen";
import fixture from "./corrections.fixture.tsv?raw";
import sentences from "./sentences.fixture.tsv?raw";
import heldoutGarden from "./heldout-garden.fixture.tsv?raw";
import heldoutBread from "./heldout-bread.fixture.tsv?raw";
import heldoutFence from "./heldout-fence.fixture.tsv?raw";
import tuneBread from "./tune-bread.fixture.tsv?raw";
import tuneFence from "./tune-fence.fixture.tsv?raw";

const read = (table: string) =>
  table
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .map(([key, words, expected]) => ({ key, words, expected }));
const rows = read(fixture);

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** How many corrections he acts on, and how much chat he leaves alone, out of each set. */
const score = (slug: string, table: string) => {
  const all = read(table);
  const steps = jobFor(slug).steps;
  const right = (expected: string) =>
    all.filter(
      (row) =>
        row.expected === expected &&
        landsOn(
          steps.find((s) => s.key === row.key)!,
          row.words,
        ) ===
          (expected === "match"),
    ).length;
  return { rows: all.length, heard: right("match"), leftAlone: right("unknown") };
};

/*
 * Each set has 180 sentences: 24 corrections and 12 bits of chat for each of the five steps.
 * Model-written, not real families. Codex wrote the tuning sets and the bread and fence word lists
 * were tuned on them. Gemini wrote the held-out sets, which were scored once, after tuning, and
 * must never be used to tune: the hashes stop them changing. The numbers are what was measured on
 * 2026-12-21; a change that scores lower fails here.
 */
const SETS = [
  [
    "garden",
    "held out",
    heldoutGarden,
    "a5892b6a28b7b6424f6e0a11d8262ab9f8b16399cb2e6ba88bce1c5bbafe711f",
    104,
    54,
  ],
  [
    "bread",
    "held out",
    heldoutBread,
    "90fe59c43c77fe6666a001a80e44b5a60fa6ccb0845076a61a9e46a318dd0228",
    106,
    51,
  ],
  [
    "fence",
    "held out",
    heldoutFence,
    "4da24c8ef75f8c081def0a5d63678175d2f2ceb3b74f1a4c1137b73c603647f6",
    95,
    52,
  ],
  [
    "bread",
    "tuning",
    tuneBread,
    "0be145e59da07facf5c7dd4f23e6749b127efc94516db7300f43899e6cde01c1",
    118,
    60,
  ],
  [
    "fence",
    "tuning",
    tuneFence,
    "e6e87c62fb300b5c50f2c4d7450301c0d12911c6b6c955748c629fd559f05954",
    116,
    57,
  ],
] as const;

describe("sentences from other models, per job", () => {
  test.each(SETS)("%s, %s set", async (slug, _kind, table, hash, heard, leftAlone) => {
    expect(await sha256(table)).toBe(hash);
    const got = score(slug, table);
    expect(got.rows).toBe(180);
    expect(got.heard).toBeGreaterThanOrEqual(heard);
    expect(got.leftAlone).toBeGreaterThanOrEqual(leftAlone);
  });
});

describe("held-out sentences stay unseen", () => {
  /** The words the way he reads them: case, apostrophes and punctuation don't count. */
  const plainly = (words: string) =>
    words
      .toLowerCase()
      .replace(/['\u2019]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const said = (table: string) => read(table).map((row) => plainly(row.words));
  const SHARED = ["wrong way up", "wrong one", "not down there"];
  /** The set without the sentences a tuning set also has. */
  const unseen = (table: string) =>
    table
      .split("\n")
      .filter((line, i) => i === 0 || !SHARED.includes(plainly(line.split("\t")[1] ?? "")))
      .join("\n");
  const corrections = (table: string) => read(table).filter((r) => r.expected === "match").length;

  // Two models can write the same short sentence, and three times they did. "Wrong way up!" is in
  // the garden's held-out and tuning sets, "Not down there!" in both fence sets, and "Wrong one!" in
  // the fence held-out set and the garden's tuning set, which tuned the phrase lists every job
  // shares. Every other held-out sentence is new to the words.
  test("no held-out sentence is one the words were tuned on, but the three known", () => {
    const tuned = new Set([fixture, sentences, tuneBread, tuneFence].flatMap(said));
    const shared = [heldoutGarden, heldoutBread, heldoutFence]
      .flatMap(said)
      .filter((words) => tuned.has(words));
    expect(shared).toEqual(SHARED);
  });

  test("without them, the garden acts on 103 of 119 and fence on 93 of 118 corrections", () => {
    const garden = score("garden", unseen(heldoutGarden));
    expect(corrections(unseen(heldoutGarden))).toBe(119);
    expect(garden.heard).toBeGreaterThanOrEqual(103);
    const fence = score("fence", unseen(heldoutFence));
    expect(corrections(unseen(heldoutFence))).toBe(118);
    expect(fence.heard).toBeGreaterThanOrEqual(93);
  });
});

describe("what counts as a correction", () => {
  test("the fixture is all there", () => {
    expect(rows).toHaveLength(40);
    expect(rows.filter((row) => row.expected === "unknown")).toHaveLength(5);
  });

  test.each(rows)("$key: $words -> $expected", ({ key, words, expected }) => {
    const step = garden.steps.find((s) => s.key === key)!;
    expect(landsOn(step, words)).toBe(expected === "match");
  });

  // A family's own job gets its taps from the writer, and its word lists may not catch them. A tap
  // is the step's own answer, so it always puts him right, even with the gateway down.
  test("a step's own tap always counts, even when its words would read as chat", () => {
    const step = {
      ...garden.steps[0],
      about: ["chain"],
      taps: ["You used to oil it first", "Put the tea down and look"],
    };
    expect(landsOn(step, "You used to oil it first.")).toBe(true);
    expect(landsOn(step, "put the tea down and look")).toBe(true);
    // Only the whole tap counts. Part of it is still chat.
    expect(landsOn(step, "You used to oil it")).toBe(false);
  });

  // Written by two AI models that saw the pictures and never saw the rules. Not real families.
  // The garden's word lists were tuned on these, so this is a regression check, not a fair score.
  test("540 sentences the garden's words were tuned on", () => {
    const all = read(sentences);
    expect(all).toHaveLength(540);
    const right = (expected: string) => {
      const group = all.filter((row) => row.expected === expected);
      const hits = group.filter(({ key, words }) => {
        const step = garden.steps.find((s) => s.key === key)!;
        return landsOn(step, words) === (expected === "match");
      });
      return hits.length / group.length;
    };
    expect(right("match")).toBeGreaterThan(0.95);
    expect(right("unknown")).toBeGreaterThan(0.95);
  });

  test("every sentence offered as a tap lands on its own step", () => {
    for (const step of garden.steps) {
      expect(step.taps.length).toBeGreaterThan(1);
      for (const tap of step.taps) expect([tap, landsOn(step, tap)]).toEqual([tap, true]);
    }
  });
});

describe("things in the room", () => {
  const [dip, paint] = fence.steps;

  test("are chat, while he is doing a job without them", () => {
    expect(landsOn(garden.steps[0], "Coffee first, then the hole")).toBe(false);
    expect(landsOn(paint, "Is that coffee on the grass")).toBe(false);
    expect(landsOn(paint, "Put the kettle on, the fence can wait")).toBe(false);
  });

  test("a tea towel is kitchen kit, not a cup of tea", () => {
    const rise = jobFor("bread").steps[2];
    expect(landsOn(rise, "Put it somewhere warm under a tea towel")).toBe(true);
    expect(landsOn(rise, "Cover it with a tea towel")).toBe(true);
    expect(landsOn(rise, "Is it time for a cup of tea yet")).toBe(false);
  });

  test("are the mistake when the job has them in the picture", () => {
    expect(landsOn(dip, "That's your coffee")).toBe(true);
    expect(landsOn(dip, "There's tea in there, love")).toBe(true);
    // Another thing in the room is still chat on the same step.
    expect(landsOn(dip, "Shut the curtains, the glare")).toBe(false);
  });
});

describe("tidy", () => {
  test("keeps the person's own words and only trims the edges", () => {
    expect(tidy("  Turn it   round,\nmate!  ")).toBe("Turn it round, mate!");
  });
  test("cuts a very long answer", () => {
    expect(tidy("a".repeat(500))).toHaveLength(200);
  });
  test("drops control characters", () => {
    expect(tidy("roots\u0000 down\u202e")).toBe("roots down");
  });
});

describe("sameWords", () => {
  test("knows his own line when the microphone hears it", () => {
    expect(sameWords(garden.steps[0].doing, "I start with the hole.")).toBe(true);
    expect(sameWords(garden.steps[0].doing, "Start with the metal end")).toBe(false);
    // One word of his can still be an answer to him.
    expect(sameWords(garden.steps[2].doing, "Enough!")).toBe(false);
    // One word of his said again and again is still an answer, not most of his line.
    expect(sameWords(garden.steps[2].doing, "Enough, enough, enough, enough")).toBe(false);
  });

  test("hears his words only in his order, so a correction made of them still counts", () => {
    // Bread's first line is "First the flour goes in. Like this?"
    expect(sameWords(bread.steps[0].doing, "First the flour goes in.")).toBe(true);
    expect(sameWords(bread.steps[0].doing, "The flour goes in first.")).toBe(false);
    // The microphone can hear a word twice.
    expect(sameWords(bread.steps[0].doing, "First the flour flour goes in. Like this?")).toBe(true);
  });
});
