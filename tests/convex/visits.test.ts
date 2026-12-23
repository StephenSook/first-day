import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { bread } from "../../jobs/bread";
import { garden } from "../../jobs/garden";
import schema from "../../convex/schema";
import { modules } from "./test.setup";
import { limiter } from "../../convex/limits";
import { ERASED } from "../../convex/text";
import { KEEP_DAYS, REFUSE_DAYS } from "../../convex/visits";

const DAY = 24 * 60 * 60 * 1000;

const keys = (n = 1) => ({
  token: `token-${n}`.padEnd(32, "x"),
  filmKey: `film-${n}`.padEnd(32, "x"),
});

/** A test visit. Without a job, every call is like one from before there was a choice. */
function start(job?: string) {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  const visit = keys();
  const picked = job ? { job } : {};
  return {
    t,
    visit,
    get: () => t.query(api.visits.get, { token: visit.token }),
    film: () => t.query(api.visits.film, { filmKey: visit.filmKey }),
    say: (step: number, words: string, asides = 0) =>
      t.mutation(api.visits.tell, { ...visit, ...picked, step, asides, words, how: "typed" }),
    next: (step: number) => t.mutation(api.visits.next, { token: visit.token, step }),
  };
}

describe("a visit", () => {
  test("does not exist until somebody speaks to him", async () => {
    const { get } = start();
    expect(await get()).toBeNull();
  });

  test("runs all five steps and ends with the film", async () => {
    const { say, next, get, film } = start();
    for (const [step, { taps }] of garden.steps.entries()) {
      expect(await film()).toBeNull();
      await say(step, taps[0]);
      expect(await get()).toMatchObject({ step, phase: "right" });
      await next(step);
    }
    expect(await get()).toMatchObject({ phase: "done" });
    expect((await film())?.notes.map((n) => n.words)).toEqual(garden.steps.map((s) => s.taps[0]));
  });

  test("the film link carries the one line a step it shows, never the room's other sentences", async () => {
    const { say, next, get, film } = start();
    // Chat on the first step goes in his notebook as an aside, then a correction puts him right.
    await say(0, "I like your apron");
    await say(0, garden.steps[0].taps[0], 1);
    await next(0);
    for (const [step, { taps }] of garden.steps.entries()) {
      if (step === 0) continue;
      await say(step, taps[0]);
      await next(step);
    }
    expect(await get()).toMatchObject({ phase: "done" });
    expect((await get())?.notes).toHaveLength(garden.steps.length + 1);
    const notes = (await film())?.notes ?? [];
    expect(notes.map((n) => n.words)).toEqual(garden.steps.map((s) => s.taps[0]));
    expect(JSON.stringify(notes)).not.toContain("apron");
  });

  test("writes down a sentence that is not about the mistake, and asks once", async () => {
    const { say, get } = start();
    await say(0, "I like your apron");
    expect(await get()).toMatchObject({
      step: 0,
      phase: "wrong",
      asides: 1,
      notes: [{ words: "I like your apron", acted: false }],
    });
  });

  test("never traps anybody: the second sentence always moves him on", async () => {
    const { say, get } = start();
    await say(0, "I like your apron");
    await say(0, "it was my mother's", 1);
    expect(await get()).toMatchObject({ phase: "right", asides: 0 });
  });

  test("can go on with no correction at all", async () => {
    const { t, visit, get } = start();
    await t.mutation(api.visits.letHim, { ...visit, step: 0 });
    expect(await get()).toMatchObject({ phase: "right", notes: [] });
  });

  test("ignores the second of two screens answering at once", async () => {
    const { say, get } = start();
    await say(0, "other way up");
    await say(0, "turn it round");
    expect((await get())?.notes).toHaveLength(1);
  });

  test("does not take the same aside from two screens as an answer", async () => {
    const { say, get } = start();
    await say(0, "I like your apron");
    await say(0, "I like your apron");
    expect(await get()).toMatchObject({ phase: "wrong", asides: 1 });
    expect((await get())?.notes).toHaveLength(1);
  });

  test("moves on once when both screens finish the clip", async () => {
    const { say, next, get } = start();
    await say(0, "other way up");
    await next(0);
    await next(0);
    expect(await get()).toMatchObject({ step: 1, phase: "wrong" });
  });

  test("does nothing with an empty sentence", async () => {
    const { say, get } = start();
    await say(0, "   ");
    expect(await get()).toBeNull();
  });

  test("puts a name on the card and takes it off again", async () => {
    const { t, visit, say, get } = start();
    await say(0, "other way up");
    await t.mutation(api.visits.sign, { token: visit.token, teacher: "  Grandad  " });
    expect((await get())?.teacher).toBe("Grandad");
    await t.mutation(api.visits.sign, { token: visit.token, teacher: "" });
    expect((await get())?.teacher).toBeUndefined();
  });
});

describe("keys", () => {
  test("refuses short keys, equal keys and a film key that is already used", async () => {
    const { t, say } = start();
    const tell = (token: string, filmKey: string) =>
      t.mutation(api.visits.tell, {
        token,
        filmKey,
        step: 0,
        asides: 0,
        words: "wrong end",
        how: "typed",
      });
    await expect(tell("short", keys().filmKey)).rejects.toThrow("not complete");
    await expect(tell(keys().token, keys().token)).rejects.toThrow("not complete");
    await say(0, "wrong end");
    await expect(tell(keys(2).token, keys(1).filmKey)).rejects.toThrow("not complete");
  });

  test("the film link cannot talk to him, and shows neither key", async () => {
    const { t, visit, say, next, film } = start();
    for (const [step, { taps }] of garden.steps.entries()) {
      await say(step, taps[0]);
      await next(step);
    }
    expect(await t.query(api.visits.get, { token: visit.filmKey })).toBeNull();
    expect(JSON.stringify(await film())).not.toMatch(/token-1|film-1/);
  });

  test("two visits on one backend never see each other's words", async () => {
    const { t, say, get, film } = start();
    const other = keys(2);
    await say(0, "I like your apron");
    await t.mutation(api.visits.tell, {
      ...other,
      step: 0,
      asides: 0,
      words: "Lovely weather today",
      how: "typed",
    });
    expect((await get())?.notes.map((n) => n.words)).toEqual(["I like your apron"]);
    const theirs = await t.query(api.visits.get, { token: other.token });
    expect(theirs?.notes.map((n) => n.words)).toEqual(["Lovely weather today"]);
    expect(await film()).toBeNull();
    expect(await t.query(api.visits.film, { filmKey: other.filmKey })).toBeNull();
  });
});

describe("limits and erasing", () => {
  test("stops one visit from flooding the notebook", async () => {
    const { t, visit } = start();
    await t.mutation(api.visits.open, visit);
    const flood = async () => {
      for (let i = 0; i < 40; i++) {
        await t.run(async (ctx) => {
          const doc = await ctx.db.query("visits").first();
          await ctx.db.patch("visits", doc!._id, { phase: "wrong", step: 0, asides: 0 });
        });
        await t.mutation(api.visits.tell, {
          ...visit,
          step: 0,
          asides: 0,
          words: "stop",
          how: "typed",
        });
      }
    };
    await expect(flood()).rejects.toThrow(/RateLimited/);
  });

  test("says whether a visit's keys were erased, and nothing for keys never seen", async () => {
    const { t, visit, say } = start();
    const asked = () => t.query(api.visits.erased, { token: visit.token });
    expect(await asked()).toBe(false);
    expect(await t.query(api.visits.erased, { token: "short" })).toBe(false);
    await say(0, "other way up");
    expect(await asked()).toBe(false);
    await t.mutation(api.visits.erase, { token: visit.token });
    expect(await asked()).toBe(true);
    // The film key alone counts too, the same as when a visit is opened.
    const other = keys(2);
    expect(await t.query(api.visits.erased, { token: other.token, filmKey: visit.filmKey })).toBe(
      true,
    );
    expect(await t.query(api.visits.erased, other)).toBe(false);
  });

  test("erase removes the visit, the notes and the film", async () => {
    const { t, visit, say, get } = start();
    await say(0, "other way up");
    await t.mutation(api.visits.erase, { token: visit.token });
    expect(await get()).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("notes").collect())).toEqual([]);
  });

  test("erase also clears the visit's own rate counters", async () => {
    const { t, visit, say } = start();
    await say(0, "other way up");
    await t.mutation(internal.speech.allow, visit);
    const id = await t.run(async (ctx) => (await ctx.db.query("visits").first())!._id);
    const left = (name: "tellHim" | "listen") =>
      t.run(async (ctx) => (await limiter.getValue(ctx, name, { key: id })).value);
    expect(await left("tellHim")).toBeLessThan(20);
    expect(await left("listen")).toBeLessThan(4);
    await t.mutation(api.visits.erase, { token: visit.token });
    expect(await left("tellHim")).toBe(20);
    expect(await left("listen")).toBe(4);
  });

  test("the nightly sweep erases old visits and leaves today's", async () => {
    vi.useFakeTimers();
    try {
      const { t, say } = start();
      await say(0, "other way up");
      vi.advanceTimersByTime((KEEP_DAYS + 1) * 24 * 60 * 60 * 1000);
      await t.mutation(api.visits.open, keys(2));
      expect(await t.mutation(internal.visits.sweep, {})).toBe(1);
      const left = await t.run((ctx) => ctx.db.query("visits").collect());
      expect(left.map((v) => v.token)).toEqual([keys(2).token]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an erased visit's keys can't open a visit while kept, and what is kept holds no key or word", async () => {
    const { t, visit, say, film } = start();
    await say(0, "other way up");
    await t.mutation(api.visits.erase, { token: visit.token });
    // A screen still holding the keys cannot bring it back, so a film link never shows a newer visit.
    await expect(say(0, "other way up")).rejects.toThrow(ERASED);
    await expect(
      t.mutation(api.visits.open, { ...keys(3), filmKey: visit.filmKey }),
    ).rejects.toThrow(ERASED);
    await expect(t.mutation(api.visits.open, { ...keys(4), token: visit.token })).rejects.toThrow(
      ERASED,
    );
    expect(await film()).toBeNull();
    const kept = await t.run((ctx) => ctx.db.query("erased").collect());
    expect(kept).toHaveLength(2);
    for (const row of kept) {
      expect(row.key).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toMatch(/token-1|film-1|other way up/);
    }
  });

  test("a finished visit's film goes when it is erased, and its keys can't bring it back", async () => {
    const { t, visit, say, next, film } = start();
    for (const [step, { taps }] of garden.steps.entries()) {
      await say(step, taps[0]);
      await next(step);
    }
    expect((await film())?.notes).toHaveLength(garden.steps.length);
    await t.mutation(api.visits.erase, { token: visit.token });
    expect(await film()).toBeNull();
    await expect(say(0, garden.steps[0].taps[0])).rejects.toThrow(ERASED);
    expect(await film()).toBeNull();
  });

  test("the sweep lets go of old hashes in batches, and keeps the ones still in time", async () => {
    vi.useFakeTimers();
    try {
      const { t } = start();
      await t.run(async (ctx) => {
        for (let i = 0; i < 60; i++) await ctx.db.insert("erased", { key: `old-${i}`, at: 0 });
      });
      vi.advanceTimersByTime((REFUSE_DAYS + 1) * DAY);
      await t.run(async (ctx) => {
        await ctx.db.insert("erased", { key: "in-time", at: Date.now() - (REFUSE_DAYS - 1) * DAY });
        await ctx.db.insert("erased", { key: "today", at: Date.now() });
      });
      await t.mutation(internal.visits.sweep, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await t.run((ctx) => ctx.db.query("erased").collect());
      expect(left.map((row) => row.key).sort()).toEqual(["in-time", "today"]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("keys the nightly sweep erased stay refused for over a year, then are let go", async () => {
    vi.useFakeTimers();
    try {
      const { t, say } = start();
      await say(0, "other way up");
      vi.advanceTimersByTime((KEEP_DAYS + 1) * DAY);
      await t.mutation(internal.visits.sweep, {});
      await expect(say(0, "other way up")).rejects.toThrow(ERASED);
      vi.advanceTimersByTime((REFUSE_DAYS - 1) * DAY);
      await t.mutation(internal.visits.sweep, {});
      expect(await t.run((ctx) => ctx.db.query("erased").collect())).toHaveLength(2);
      vi.advanceTimersByTime(2 * DAY);
      await t.mutation(internal.visits.sweep, {});
      expect(await t.run((ctx) => ctx.db.query("erased").collect())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("limits", () => {
  test("one caller opening visit after visit does not shut everybody else out", async () => {
    const { t } = start();
    const from = (ip: string) => t.withRequestMetadata({ ip });
    for (let n = 0; n < 40; n++) await from("203.0.113.7").mutation(api.visits.open, keys(n));
    await expect(from("203.0.113.7").mutation(api.visits.open, keys(40))).rejects.toThrow(
      /RateLimited/,
    );
    await from("198.51.100.9").mutation(api.visits.open, keys(41));
  });

  test("the caller's address is not stored with the visit", async () => {
    const { t } = start();
    await t.withRequestMetadata({ ip: "203.0.113.7" }).mutation(api.visits.open, keys());
    const visit = await t.run((ctx) => ctx.db.query("visits").first());
    expect(JSON.stringify(visit)).not.toContain("203.0.113");
  });
});

describe("the job", () => {
  test("a bread visit runs all five steps to a film of bread's taps", async () => {
    const { say, next, get, film } = start("bread");
    for (const [step, { taps }] of bread.steps.entries()) {
      await say(step, taps[0]);
      expect(await get()).toMatchObject({ job: "bread", step, phase: "right" });
      await next(step);
    }
    expect(await film()).toMatchObject({ job: "bread" });
    expect((await film())?.notes.map((n) => n.words)).toEqual(bread.steps.map((s) => s.taps[0]));
  });

  test("he hears each step of his own job, not the garden's", async () => {
    const baking = start("bread");
    await baking.say(0, bread.steps[0].taps[0]);
    expect(await baking.get()).toMatchObject({ phase: "right", asides: 0 });
    // The same words are not about the garden's first mistake, so he asks which bit.
    const digging = start("garden");
    await digging.say(0, bread.steps[0].taps[0]);
    expect(await digging.get()).toMatchObject({ phase: "wrong", asides: 1 });
  });

  test("refuses a job it does not know, and starts nothing", async () => {
    const { t, visit, say, get } = start("pottery");
    await expect(say(0, "other way up")).rejects.toThrow("doesn't know that job");
    await expect(t.mutation(api.visits.open, { ...visit, job: "" })).rejects.toThrow("that job");
    await expect(
      t.mutation(api.visits.letHim, { ...visit, step: 0, job: "Garden" }),
    ).rejects.toThrow("that job");
    // Even words that tidy away to nothing are refused, not quietly passed.
    await expect(
      t.mutation(api.visits.tell, {
        ...visit,
        step: 0,
        asides: 0,
        words: "   ",
        how: "typed",
        job: "pottery",
      }),
    ).rejects.toThrow("that job");
    expect(await get()).toBeNull();
  });

  test("whichever screen starts the visit picks the job, and it stays", async () => {
    const { t, visit, get } = start();
    await t.mutation(api.visits.open, { ...visit, job: "fence" });
    await t.mutation(api.visits.tell, {
      ...visit,
      job: "garden",
      step: 0,
      asides: 0,
      words: "That's your coffee",
      how: "tapped",
    });
    // The tell answered the garden, which this visit never asked, so it changes nothing.
    expect(await get()).toMatchObject({ job: "fence", phase: "wrong", asides: 0, notes: [] });
  });

  test("an old visit from before there was a choice is still the garden", async () => {
    const { t, visit, say, next, get, film } = start();
    await t.run((ctx) =>
      ctx.db.insert("visits", {
        ...visit,
        job: "garden",
        step: 0,
        phase: "wrong",
        asides: 0,
        touchedAt: Date.now(),
      }),
    );
    expect(await get()).toMatchObject({ job: "garden", step: 0 });
    for (const [step, { taps }] of garden.steps.entries()) {
      await say(step, taps[0]);
      await next(step);
    }
    expect(await film()).toMatchObject({ job: "garden" });
    expect((await film())?.notes).toHaveLength(5);
  });

  test("a visit whose job has gone away falls back to the garden", async () => {
    const { t, visit, get } = start();
    await t.run((ctx) =>
      ctx.db.insert("visits", {
        ...visit,
        job: "pottery",
        step: 0,
        phase: "wrong",
        asides: 0,
        touchedAt: Date.now(),
      }),
    );
    expect(await get()).toMatchObject({ job: "garden" });
  });
});
