import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { garden } from "../../convex/jobs/garden";
import schema from "../../convex/schema";
import { modules } from "./test.setup";
import { KEEP_DAYS } from "../../convex/visits";

const keys = (n = 1) => ({
  token: `token-${n}`.padEnd(32, "x"),
  filmKey: `film-${n}`.padEnd(32, "x"),
});

function start() {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  const visit = keys();
  return {
    t,
    visit,
    get: () => t.query(api.visits.get, { token: visit.token }),
    film: () => t.query(api.visits.film, { filmKey: visit.filmKey }),
    say: (step: number, words: string, asides = 0) =>
      t.mutation(api.visits.tell, { ...visit, step, asides, words, how: "typed" }),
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

  test("erase removes the visit, the notes and the film", async () => {
    const { t, visit, say, get } = start();
    await say(0, "other way up");
    await t.mutation(api.visits.erase, { token: visit.token });
    expect(await get()).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("notes").collect())).toEqual([]);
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
