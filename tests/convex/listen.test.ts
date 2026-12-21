import { describe, expect, test } from "vitest";
import { fence } from "../../jobs/fence";
import { garden } from "../../jobs/garden";
import { landsOn, sameWords, tidy } from "../../convex/listen";
import fixture from "./corrections.fixture.tsv?raw";
import sentences from "./sentences.fixture.tsv?raw";

const read = (table: string) =>
  table
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .map(([key, words, expected]) => ({ key, words, expected }));
const rows = read(fixture);

describe("what counts as a correction", () => {
  test("the fixture is all there", () => {
    expect(rows).toHaveLength(40);
    expect(rows.filter((row) => row.expected === "unknown")).toHaveLength(5);
  });

  test.each(rows)("$key: $words -> $expected", ({ key, words, expected }) => {
    const step = garden.steps.find((s) => s.key === key)!;
    expect(landsOn(step, words)).toBe(expected === "match");
  });

  // Written by two AI models that saw the pictures and never saw the rules. Not real families.
  test("540 sentences it was not written for", () => {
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
  });
});
