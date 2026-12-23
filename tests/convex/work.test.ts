import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { planFor } from "../../convex/hedra";
import type { LookSpec } from "../../convex/hedraSpecs";
import { POLL_MS, RETRY_MS } from "../../convex/hedra";
import { ASKS_MAX, KEEP_MADE_DAYS, MAX_MS, STALL_MS, WATCH_MS, WRITE_MS } from "../../convex/work";
import { EXAMPLE, MADE_ITEMS } from "../../convex/workSpec";
import schema from "../../convex/schema";
import { modules } from "./test.setup";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";
const fetchMock = vi.fn<typeof fetch>();

const keys = (n = 1) => ({
  token: `token-${n}`.padEnd(32, "x"),
  filmKey: `film-${n}`.padEnd(32, "x"),
});

function start() {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  return t;
}

type T = ReturnType<typeof start>;

const written = (content: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });

/** The calls of family number n, from an address of their own. */
const from = (t: T, n: number) => t.withRequestMetadata({ ip: `198.51.100.${n}` });

/** Asks for a job and lets the stubbed writer answer with the garden example. */
async function asked(t: T, n = 1, reply: Response = written(EXAMPLE)) {
  // Each family asks from its own address: one group of callers gets one job a day.
  const slug = await from(t, n).mutation(api.work.start, {
    token: keys(n).token,
    words: "planting a sunflower",
  });
  fetchMock.mockResolvedValueOnce(reply);
  await t.action(internal.work.write, { slug });
  return slug;
}

const rowOf = (t: T, slug: string) => t.query(internal.work.row, { slug });

/** Marks every picture and clip of a made job as made, as Hedra's polls would. */
async function madeAll(t: T, slug: string) {
  const row = await rowOf(t, slug);
  const names = planFor(JSON.parse(row!.spec!) as LookSpec).map(({ name }) => name);
  await t.run(async (ctx) => {
    for (const [i, name] of names.entries()) {
      const storageId = await ctx.storage.store(new Blob([name]));
      await ctx.db.insert("hedraJobs", {
        name,
        model: i < 11 ? "nano-banana-3" : "minimax-h3-max-turbo",
        input: '{"prompt":"words from the family"}',
        estimate: 0.05,
        cost: 0.05,
        idem: `idem-${i}`,
        status: "done",
        jobId: `job-${i}`,
        assetId: `asset-${i}`,
        storageId,
      });
    }
  });
  await t.mutation(internal.work.settle, { slug });
  return names;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("HEDRA_CAP_USD", "60");
  vi.stubEnv("HEDRA_API_KEY", "hedra-test-key");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "gateway-test-key");
  vi.stubEnv("HEDRA_MADE_PER_DAY", "5");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("the door to a job of their own", () => {
  test.each([
    ["no number a day", "HEDRA_MADE_PER_DAY", ""],
    ["a zero a day", "HEDRA_MADE_PER_DAY", "0"],
    ["no Hedra key", "HEDRA_API_KEY", ""],
    ["no Gateway key", "ASSEMBLYAI_API_KEY", " "],
    ["no cap", "HEDRA_CAP_USD", ""],
    ["a cap too small for one job", "HEDRA_CAP_USD", "3"],
  ])("is shut with %s", async (_, name, value) => {
    vi.stubEnv(name, value);
    const t = start();
    expect(await t.query(api.work.open, {})).toBe(false);
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" }),
    ).rejects.toThrow("He can't learn a new job today.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("is open with keys, a cap and a number a day", async () => {
    expect(await start().query(api.work.open, {})).toBe(true);
  });

  test("shuts after the number a day, and holds every unfinished job against the cap", async () => {
    vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
    const t = start();
    await from(t, 1).mutation(api.work.start, { token: keys(1).token, words: "fixing a bike" });
    await from(t, 2).mutation(api.work.start, { token: keys(2).token, words: "baking bread" });
    expect(await t.query(api.work.open, {})).toBe(false);
    vi.stubEnv("HEDRA_MADE_PER_DAY", "9");
    vi.stubEnv("HEDRA_CAP_USD", "10");
    // Two jobs held at $3.50 each, plus the next one, is over $10.
    expect(await t.query(api.work.open, {})).toBe(false);
    vi.stubEnv("HEDRA_CAP_USD", "10.5");
    expect(await t.query(api.work.open, {})).toBe(true);
  });

  describe("on the days set aside for more", () => {
    const MORE = "4 2026-12-28T05:00:00Z 2026-12-30T05:00:00Z";
    /** Adds jobs that finished a moment ago, so only the number a day can shut the door. */
    const finished = (t: T, n: number) =>
      t.run(async (ctx) => {
        for (let i = 0; i < n; i += 1)
          await ctx.db.insert("madeJobs", {
            slug: `made-done-${Date.now()}-${i}`,
            owner: "someone",
            words: "fixing a bike",
            status: "ready",
            at: Date.now(),
          });
      });

    test("opens for four a day between the two times, and for the usual number around them", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", MORE);
      const t = start();
      vi.setSystemTime(new Date("2026-12-28T04:00:00Z"));
      await finished(t, 2);
      expect(await t.query(api.work.open, {})).toBe(false);
      vi.setSystemTime(new Date("2026-12-28T05:00:00Z"));
      expect(await t.query(api.work.open, {})).toBe(true);
      await finished(t, 2);
      expect(await t.query(api.work.open, {})).toBe(false);
      vi.setSystemTime(new Date("2026-12-29T23:00:00Z"));
      await finished(t, 3);
      expect(await t.query(api.work.open, {})).toBe(true);
      vi.setSystemTime(new Date("2026-12-30T05:00:00Z"));
      expect(await t.query(api.work.open, {})).toBe(false);
    });

    test.each([
      ["no number", "2026-12-28T05:00:00Z 2026-12-30T05:00:00Z"],
      ["a word for a number", "four 2026-12-28T05:00:00Z 2026-12-30T05:00:00Z"],
      ["a time it cannot read", "4 2026-12-28 soon"],
      ["the end before the start", "4 2026-12-30T05:00:00Z 2026-12-28T05:00:00Z"],
      ["a day that does not exist", "4 2026-12-22T05:00:00Z 2027-02-30T05:00:00Z"],
      ["bare numbers for times", "4 0 2027"],
      ["times without a zone", "4 2026-12-28T05:00:00 2026-12-30T05:00:00"],
      ["a number too big to count", `${"9".repeat(309)} 2026-12-28T05:00:00Z 2026-12-30T05:00:00Z`],
    ])("keeps the usual number when it is given %s", async (_, value) => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", value);
      const t = start();
      vi.setSystemTime(new Date("2026-12-29T00:00:00Z"));
      await finished(t, 2);
      expect(await t.query(api.work.open, {})).toBe(false);
    });

    test("never opens a door the usual number keeps shut", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "0");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", MORE);
      vi.setSystemTime(new Date("2026-12-29T00:00:00Z"));
      expect(await start().query(api.work.open, {})).toBe(false);
    });
  });

  describe("when it opens again", () => {
    const MINUTE = 60 * 1000;
    const NOW = Date.UTC(2026, 11, 23, 18, 0, 0);
    /** A finished job made at `at`, so only the number a day can shut the door. */
    const madeAt = (t: T, at: number) =>
      t.run((ctx) =>
        ctx.db.insert("madeJobs", {
          slug: `made-at-${at}`,
          owner: "someone",
          words: "fixing a bike",
          status: "ready",
          at,
        }),
      );

    const shutTill = (again: number) => ({ open: false, again, next: again });

    test("is open with no time when there is room", async () => {
      expect(await start().query(api.work.doorAt, { now: NOW })).toEqual({
        open: true,
        again: null,
        next: null,
      });
    });

    test("names the minute the oldest of the day's jobs leaves, and opens then", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      const t = start();
      const first = NOW - 5 * 60 * 60 * 1000 + 12345;
      await madeAt(t, first);
      await madeAt(t, NOW - 60 * 60 * 1000);
      const again = Math.ceil((first + DAY) / MINUTE) * MINUTE;
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual(shutTill(again));
      // The page's own time changes the answer: at that minute the door is open.
      expect(await t.query(api.work.doorAt, { now: again })).toEqual({
        open: true,
        again: null,
        next: null,
      });
      // Starting a job reads the server's clock, not the page's.
      vi.setSystemTime(again - MINUTE);
      await expect(
        t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" }),
      ).rejects.toThrow("He can't learn a new job today.");
      vi.setSystemTime(again);
      expect(await t.query(api.work.open, {})).toBe(true);
      await t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" });
    });

    test("names the start of the days set aside for more when that comes first", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", "4 2026-12-23T18:30:00Z 2026-12-25T05:00:00Z");
      const t = start();
      await madeAt(t, NOW - 2 * 60 * 60 * 1000);
      await madeAt(t, NOW - 60 * 60 * 1000);
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual(
        shutTill(Date.UTC(2026, 11, 23, 18, 30, 0)),
      );
      // Open during them, it asks again when they end, when the number may drop.
      expect(await t.query(api.work.doorAt, { now: Date.UTC(2026, 11, 24, 12, 0, 0) })).toEqual({
        open: true,
        again: null,
        next: Date.UTC(2026, 11, 25, 5, 0, 0),
      });
    });

    // Codex, PR 49: a place freed a moment before the days set aside for more end rounds up to
    // their end, when the usual number is back and the door is shut again.
    test("checks each minute after rounding up, past the end of the days set aside for more", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", "4 2026-12-23T12:00:00Z 2026-12-23T18:30:00Z");
      const t = start();
      for (const leaves of ["18:29:10", "18:30:00", "20:00:00", "21:00:00"])
        await madeAt(t, Date.parse(`2026-12-23T${leaves}Z`) - DAY);
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual(
        shutTill(Date.UTC(2026, 11, 23, 20, 0, 0)),
      );
    });

    // Grok, PR 49: the page asks in whole minutes, so an edge between minutes is handed back
    // rounded up; asked at the minute before it, the page would get the same answer forever.
    test("rounds the end of the days set aside for more up to the next whole minute", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "1");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", "4 2026-12-23T12:00:00Z 2026-12-23T18:30:15Z");
      const t = start();
      await madeAt(t, NOW);
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual({
        open: true,
        again: null,
        next: Date.UTC(2026, 11, 23, 18, 31, 0),
      });
      expect(await t.query(api.work.doorAt, { now: Date.UTC(2026, 11, 23, 18, 31, 0) })).toEqual(
        shutTill(NOW + DAY),
      );
    });

    // Codex, PR 49: more of the day's jobs than were read made the oldest ones look like all of them.
    test("counts from the newest jobs, however many the day holds", async () => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      const t = start();
      for (let i = 1; i <= 52; i += 1) await madeAt(t, NOW + i * MINUTE - DAY);
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual(shutTill(NOW + 51 * MINUTE));
    });

    test.each([
      ["the cap", "HEDRA_CAP_USD", "3"],
      ["a missing key", "HEDRA_API_KEY", ""],
      ["a zero a day", "HEDRA_MADE_PER_DAY", "0"],
    ])("gives no time when %s shuts it, since no clock reopens that", async (_, name, value) => {
      vi.stubEnv("HEDRA_MADE_PER_DAY", "2");
      vi.stubEnv("HEDRA_MADE_PER_DAY_MORE", "4 2026-12-23T18:30:00Z 2026-12-25T05:00:00Z");
      const t = start();
      await madeAt(t, NOW - 2 * 60 * 60 * 1000);
      await madeAt(t, NOW - 60 * 60 * 1000);
      vi.stubEnv(name, value);
      expect(await t.query(api.work.doorAt, { now: NOW })).toEqual({
        open: false,
        again: null,
        next: null,
      });
    });
  });

  test("gives one visit one job, refuses odd words, and limits one group of callers", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, {
      token: keys(1).token,
      words: "fixing a bike",
    });
    expect(first).toMatch(/^made-[A-Za-z0-9_-]{20}$/);
    expect(await t.mutation(api.work.start, { token: keys(1).token, words: "other" })).toBe(first);
    await expect(
      t.mutation(api.work.start, { token: keys(2).token, words: "see https://x.example" }),
    ).rejects.toThrow("Name the job in a few words");
    await expect(
      t.mutation(api.work.start, { token: "short", words: "fixing a bike" }),
    ).rejects.toThrow("not complete");
    // One group of callers gets one job a day, so nobody can use up everybody's day.
    await expect(
      t.mutation(api.work.start, { token: keys(3).token, words: "laying bricks" }),
    ).rejects.toThrow(/RateLimited/);
    await t
      .withRequestMetadata({ ip: "198.51.100.9" })
      .mutation(api.work.start, { token: keys(4).token, words: "mending socks" });
  });
});

describe("writing the steps", () => {
  test("sends the words to the Gateway with the key as is, then starts the pictures", async () => {
    const t = start();
    const slug = await asked(t);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(GATEWAY);
    expect(init?.headers).toMatchObject({ Authorization: "gateway-test-key" });
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("claude-sonnet-4-6");
    expect(body.messages.at(-1).content).toBe("<job>planting a sunflower</job>");
    const row = await rowOf(t, slug);
    expect(row).toMatchObject({ status: "making", words: "" });
    expect(JSON.parse(row!.job!)).toMatchObject({ slug, media: "backend", title: EXAMPLE.title });
    expect(await t.query(api.work.status, { token: keys().token })).toEqual({
      slug,
      status: "making",
      title: EXAMPLE.title,
      done: 0,
      total: 21,
      reason: undefined,
      retry: false,
    });
  });

  test.each<[string, () => Response | Promise<never>, string]>([
    ["a refused request", () => new Response(null, { status: 401 }), "busy"],
    ["a lost connection", () => Promise.reject(new TypeError("network")), "busy"],
    [
      "a reply that is not JSON",
      () => Response.json({ choices: [{ message: { content: "{" } }] }),
      "busy",
    ],
    ["a job that breaks the rules", () => written({ ...EXAMPLE, steps: [] }), "busy"],
    ["something that is not a job", () => written({ ...EXAMPLE, fits: false }), "not a job"],
  ])("fails kindly on %s", async (_, reply, reason) => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    fetchMock.mockImplementationOnce(() => Promise.resolve().then(reply) as Promise<Response>);
    await t.action(internal.work.write, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason, words: "" });
  });
  test("never calls the Gateway without a key", async () => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    await t.action(internal.work.write, { slug });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a stalled job fails after STALL_MS, and a finished one stays", async () => {
    const t = start();
    const slug = await asked(t);
    vi.setSystemTime(Date.now() + STALL_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    const other = await asked(t, 2);
    await madeAll(t, other);
    await t.mutation(internal.work.stall, { slug: other });
    expect(await rowOf(t, other)).toMatchObject({ status: "ready" });
    expect(STALL_MS).toBe(30 * 60 * 1000);
  });

  test("a failed picture fails the job", async () => {
    const t = start();
    const slug = await asked(t);
    const row = await rowOf(t, slug);
    const [first] = planFor(JSON.parse(row!.spec!) as LookSpec);
    await t.run((ctx) =>
      ctx.db.insert("hedraJobs", {
        name: first.name,
        model: first.model,
        input: "{}",
        estimate: 0.05,
        idem: "x",
        status: "failed",
        error: "refused",
      }),
    );
    await t.mutation(internal.work.settle, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("the cap ends a job instead of leaving it waiting", async () => {
    const t = start();
    const slug = await asked(t);
    vi.stubEnv("HEDRA_CAP_USD", "0.01");
    fetchMock.mockResolvedValueOnce(Response.json({ estimated_cost: 0.06 }));
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });
});

describe("a job the writer turned down", () => {
  const turnDown = async (t: T, slug: string, reply = written({ ...EXAMPLE, fits: false })) => {
    fetchMock.mockResolvedValueOnce(reply);
    await t.action(internal.work.write, { slug });
  };

  test.each([
    ["not a job", written({ ...EXAMPLE, fits: false })],
    ["busy", new Response(null, { status: 503 })],
  ])("(%s) gives its place in the day to the next one the visit names", async (reason, reply) => {
    vi.stubEnv("HEDRA_MADE_PER_DAY", "1");
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    await turnDown(t, first, reply);
    expect(await rowOf(t, first)).toMatchObject({ status: "failed", reason });
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      slug: first,
      retry: true,
    });
    // It still holds the day's one place, so no other visit takes it.
    expect(await t.query(api.work.open, {})).toBe(false);
    // The same visit names another, from the same group of callers, and it starts.
    const second = await t.mutation(api.work.start, {
      token: keys().token,
      words: "laying bricks",
    });
    expect(second).not.toBe(first);
    expect(await rowOf(t, first)).toBeNull();
    expect(await rowOf(t, second)).toMatchObject({ status: "writing", asks: 2 });
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      slug: second,
      status: "writing",
    });
    expect(await t.query(api.work.open, {})).toBe(false);
    // The first one's stall timer finds nothing and leaves the new one alone.
    await t.mutation(internal.work.stall, { slug: first });
    expect(await rowOf(t, second)).toMatchObject({ status: "writing" });
  });

  test("is not a second job of the day for the group of callers", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys(1).token, words: "a job" });
    await turnDown(t, first);
    await t.mutation(api.work.start, { token: keys(1).token, words: "laying bricks" });
    await expect(
      t.mutation(api.work.start, { token: keys(2).token, words: "mending socks" }),
    ).rejects.toThrow(/RateLimited/);
  });

  test(`can be named again until the visit has named ${ASKS_MAX} in all`, async () => {
    const t = start();
    let slug = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    for (let named = 2; named <= ASKS_MAX; named++) {
      await turnDown(t, slug);
      slug = await t.mutation(api.work.start, { token: keys().token, words: `job ${named}` });
      expect(await rowOf(t, slug)).toMatchObject({ status: "writing", asks: named });
    }
    await turnDown(t, slug);
    // The door is open, so the visit's own count is what refuses it, and the screen knows.
    expect(await t.query(api.work.open, {})).toBe(true);
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      retry: false,
    });
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "one more" }),
    ).rejects.toThrow("He can't learn a new job today.");
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed" });
  });

  test("named on a later day is a new job of the day for the group of callers", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys(1).token, words: "a job" });
    await turnDown(t, first);
    vi.setSystemTime(Date.now() + 2 * DAY);
    // A visit kept from an earlier day uses the home's one job of the new day.
    await t.mutation(api.work.start, { token: keys(1).token, words: "laying bricks" });
    await expect(
      t.mutation(api.work.start, { token: keys(2).token, words: "mending socks" }),
    ).rejects.toThrow(/RateLimited/);
  });

  test("stays when the cap leaves no room for the next one", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    await turnDown(t, first);
    vi.stubEnv("HEDRA_CAP_USD", "3");
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "laying bricks" }),
    ).rejects.toThrow("He can't learn a new job today.");
    expect(await rowOf(t, first)).toMatchObject({ status: "failed", reason: "not a job" });
  });

  test("a chain of jobs named over is free only within a day of the first one's charge", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys(1).token, words: "a job" });
    await turnDown(t, first);
    vi.setSystemTime(Date.now() + 23 * HOUR);
    const second = await t.mutation(api.work.start, { token: keys(1).token, words: "job 2" });
    await turnDown(t, second);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    // A day has passed since the home was charged, so this one is the home's job of the new day.
    await t.mutation(api.work.start, { token: keys(1).token, words: "job 3" });
    await expect(
      t.mutation(api.work.start, { token: keys(2).token, words: "mending socks" }),
    ).rejects.toThrow(/RateLimited/);
  });

  test("a job that reached Hedra is never named over, even once it failed", async () => {
    const t = start();
    const slug = await asked(t);
    await t.mutation(internal.work.failed, { slug, reason: "busy" });
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      status: "failed",
      retry: false,
    });
    await expect(
      from(t, 1).mutation(api.work.start, { token: keys().token, words: "bricks" }),
    ).rejects.toThrow("He can't learn a new job today.");
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a failed job with written steps is never named over, even with no advancedAt", async () => {
    // Rows from before advancedAt existed could reach Hedra without it.
    const t = start();
    const slug = await asked(t);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("madeJobs")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      await ctx.db.patch("madeJobs", row!._id, {
        status: "failed",
        reason: "busy",
        advancedAt: undefined,
      });
    });
    await expect(
      from(t, 1).mutation(api.work.start, { token: keys().token, words: "bricks" }),
    ).rejects.toThrow("He can't learn a new job today.");
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a failed job the pictures started is never named over, even with no steps kept", async () => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    await turnDown(t, slug);
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("madeJobs")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      await ctx.db.patch("madeJobs", row!._id, { advancedAt: Date.now() });
    });
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      retry: false,
    });
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "bricks" }),
    ).rejects.toThrow("He can't learn a new job today.");
  });

  test("counts on /made as each job the visit named", async () => {
    const t = start();
    const first = await t.mutation(api.work.start, { token: keys().token, words: "a job" });
    await turnDown(t, first);
    await t.mutation(api.work.start, { token: keys().token, words: "laying bricks" });
    expect(await t.query(api.work.tally, {})).toEqual({ jobs: 2, made: 0, dollars: 0 });
  });
});

describe("a visit with their job", () => {
  test("cannot start until every picture and clip is made", async () => {
    const t = start();
    const slug = await asked(t);
    const visit = keys(7);
    await expect(t.mutation(api.visits.open, { ...visit, job: slug })).rejects.toThrow(
      "He doesn't know that job.",
    );
    expect(await t.query(api.hedra.media, { slug })).toBeNull();
    expect(await t.query(api.work.job, { slug })).toBeNull();
    const names = await madeAll(t, slug);
    const media = await t.query(api.hedra.media, { slug });
    expect(Object.keys(media ?? {}).sort()).toEqual([...names].sort());
    expect(await t.query(api.work.job, { slug })).toMatchObject({ slug, title: EXAMPLE.title });
    expect(await t.query(api.work.status, { token: keys().token })).toMatchObject({
      status: "ready",
      done: 21,
    });
  });

  test("runs its own five steps, hears corrections about them, and ends with its film", async () => {
    const t = start();
    const slug = await asked(t);
    await madeAll(t, slug);
    const visit = keys(1);
    await t.mutation(api.visits.open, { ...visit, job: slug });
    for (const [step, { taps }] of EXAMPLE.steps.entries()) {
      await t.mutation(api.visits.tell, {
        ...visit,
        job: slug,
        step,
        asides: 0,
        words: taps[0],
        how: "typed",
      });
      expect(await t.query(api.visits.get, { token: visit.token })).toMatchObject({
        job: slug,
        step,
        phase: "right",
      });
      await t.mutation(api.visits.next, { token: visit.token, step });
    }
    expect(await t.query(api.visits.film, { filmKey: visit.filmKey })).toMatchObject({ job: slug });
  });
});

describe("the totals on how he was made", () => {
  test("a job counts as made once all its pictures and clips came back, erased or not", async () => {
    const t = start();
    const erased = await asked(t, 1);
    await madeAll(t, erased);
    await t.mutation(api.visits.erase, { token: keys(1).token });
    const ready = await asked(t, 2);
    const names = await madeAll(t, ready);
    expect(names).toHaveLength(MADE_ITEMS);
    const two = start();
    const half = await asked(two, 3);
    const planned = await madeAll(two, half);
    // Erased with only some of its items back, it was asked for and charged, never made.
    await two.run(async (ctx) => {
      for (const name of planned.slice(5)) {
        const row = await ctx.db
          .query("hedraJobs")
          .withIndex("by_name", (q) => q.eq("name", name))
          .unique();
        await ctx.db.delete("hedraJobs", row!._id);
      }
    });
    await two.mutation(api.visits.erase, { token: keys(3).token });
    expect(await t.query(api.work.tally, {})).toEqual({ jobs: 2, made: 2, dollars: 2.1 });
    expect(await two.query(api.work.tally, {})).toEqual({ jobs: 1, made: 0, dollars: 0.25 });
  });

  test("a made job still counts after the nightly sweep takes its row", async () => {
    const t = start();
    const slug = await asked(t);
    await madeAll(t, slug);
    await t.mutation(api.visits.erase, { token: keys(1).token });
    vi.setSystemTime(Date.now() + (KEEP_MADE_DAYS + 1) * DAY);
    await t.mutation(internal.work.sweep, {});
    expect(await rowOf(t, slug)).toBeNull();
    expect(await t.query(api.work.tally, {})).toEqual({ jobs: 1, made: 1, dollars: 1.05 });
  });

  test("a redone item's first try and a name with no slash never make up a missing item", async () => {
    const t = start();
    const slug = await asked(t);
    const [missing, ...kept] = await madeAll(t, slug);
    const extra = (name: string) =>
      t.run(async (ctx) => {
        await ctx.db.insert("hedraJobs", {
          name,
          model: "nano-banana-3",
          input: "{}",
          estimate: 0.05,
          cost: 0.05,
          idem: name,
          status: "done",
        });
      });
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("hedraJobs")
        .withIndex("by_name", (q) => q.eq("name", missing))
        .unique();
      await ctx.db.delete("hedraJobs", row!._id);
    });
    await extra(`${kept[0]}-old-1`);
    await extra(`${slug}x`);
    await t.mutation(api.visits.erase, { token: keys(1).token });
    expect(await t.query(api.work.tally, {})).toMatchObject({ jobs: 1, made: 0 });
  });
});

describe("erasing", () => {
  test("erasing the visit erases the job, its files and its prompts, and keeps the charges", async () => {
    const t = start();
    const slug = await asked(t);
    const names = await madeAll(t, slug);
    const visit = keys(1);
    await t.mutation(api.visits.open, { ...visit, job: slug });
    await t.mutation(api.visits.erase, { token: visit.token });
    const tombstone = await rowOf(t, slug);
    expect(tombstone).toMatchObject({ status: "erased", owner: "", words: "" });
    expect([tombstone?.job, tombstone?.spec]).toEqual([undefined, undefined]);
    expect(await t.query(api.hedra.media, { slug })).toBeNull();
    await t.run(async (ctx) => {
      expect(await ctx.db.system.query("_storage").collect()).toEqual([]);
      for (const name of names) {
        const row = await ctx.db
          .query("hedraJobs")
          .withIndex("by_name", (q) => q.eq("name", name))
          .unique();
        expect(row).toMatchObject({ input: "{}", cost: 0.05, status: "done" });
        expect(row?.storageId).toBeUndefined();
      }
    });
  });

  test("erasing before the visit started still erases the job", async () => {
    const t = start();
    const slug = await asked(t);
    await t.mutation(api.visits.erase, { token: keys().token });
    expect(await rowOf(t, slug)).toMatchObject({ status: "erased", owner: "" });
    expect(await t.query(api.work.status, { token: keys().token })).toBeNull();
    // The key is done with: it asks for nothing and opens nothing again.
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" }),
    ).rejects.toThrow("This visit was erased.");
    await expect(t.mutation(api.visits.open, { ...keys(), job: "garden" })).rejects.toThrow(
      "This visit was erased.",
    );
  });

  test("erasing never frees a place in the day's number of jobs", async () => {
    vi.stubEnv("HEDRA_MADE_PER_DAY", "1");
    const t = start();
    await asked(t, 1);
    await t.mutation(api.visits.erase, { token: keys(1).token });
    expect(await t.query(api.work.open, {})).toBe(false);
    await expect(
      t.mutation(api.work.start, { token: keys(2).token, words: "fixing a bike" }),
    ).rejects.toThrow("He can't learn a new job today.");
  });

  test("an erase stops what is not sent yet, and nothing of the job is sent after it", async () => {
    const t = start();
    const slug = await asked(t);
    const reserved = (name: string) =>
      t.run((ctx) =>
        ctx.db.insert("hedraJobs", {
          name,
          model: "nano-banana-3",
          input: '{"prompt":"words from the family"}',
          estimate: 0.06,
          idem: name,
          status: "reserved",
        }),
      );
    const waiting = await reserved(`${slug}/0-start`);
    const older = await reserved(`${slug}/0-start-old-1`);
    const sending = await reserved(`${slug}/1-dig-wrong`);
    await t.run((ctx) =>
      ctx.db.patch("hedraJobs", sending, { lease: "L", submittingUntil: Date.now() + 60000 }),
    );
    await t.mutation(api.visits.erase, { token: keys().token });
    // A claimed row may already be on Hedra: it stays held, and a late job id is still polled.
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", sending)).toMatchObject({
        status: "reserved",
        input: "{}",
      });
    });
    await t.mutation(internal.hedra.sent, { id: sending, jobId: "late" });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", sending)).toMatchObject({
        status: "sent",
        jobId: "late",
      });
    });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", waiting)).toMatchObject({
        status: "failed",
        error: "Erased before it was sent.",
        input: "{}",
        estimate: 0.06,
      });
      expect(await ctx.db.get("hedraJobs", older)).toMatchObject({ input: "{}" });
    });
    expect(
      await t.mutation(internal.hedra.claim, { id: waiting, name: `${slug}/0-start` }),
    ).toBeNull();
    const next = { name: `${slug}/1-dig-right`, model: "nano-banana-3", input: "{}" };
    await expect(t.mutation(internal.hedra.reserve, { ...next, estimate: 0.06 })).rejects.toThrow(
      "is not being made",
    );
  });

  test("a stalled job sends nothing more", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", {
        name: `${slug}/0-start`,
        model: "nano-banana-3",
        input: "{}",
        estimate: 0.06,
        idem: "x",
        status: "reserved",
      }),
    );
    vi.setSystemTime(Date.now() + STALL_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await t.mutation(internal.hedra.claim, { id, name: `${slug}/0-start` })).toBeNull();
    const next = { name: `${slug}/1-dig-wrong`, model: "nano-banana-3", input: "{}" };
    await expect(t.mutation(internal.hedra.reserve, { ...next, estimate: 0.06 })).rejects.toThrow(
      "is not being made",
    );
  });

  test("a file that lands after the job was erased is not kept", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", {
        name: `${slug}/0-start`,
        model: "nano-banana-3",
        input: '{"prompt":"words"}',
        estimate: 0.05,
        idem: "x",
        status: "sent",
        jobId: "j",
        sentAt: 1,
      }),
    );
    await t.mutation(api.visits.erase, { token: keys().token });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["late"])));
    await t.mutation(internal.hedra.finish, {
      id,
      priced: true,
      result: { storageId, assetId: "asset-late" },
    });
    await t.run(async (ctx) => {
      expect(await ctx.db.system.query("_storage").collect()).toEqual([]);
      const row = await ctx.db.get("hedraJobs", id);
      expect(row).toMatchObject({ status: "done", input: "{}", assetId: "asset-late" });
      expect(row?.storageId).toBeUndefined();
    });
  });

  test("the nightly sweep erases an old job no visit plays", async () => {
    const t = start();
    const slug = await asked(t);
    vi.setSystemTime(Date.now() + (KEEP_MADE_DAYS + 1) * DAY);
    await t.mutation(internal.work.sweep, {});
    expect(await rowOf(t, slug)).toBeNull();
  });
});

/** A Hedra row for one item of a family's job. */
const item = (name: string, fields: Record<string, unknown> = {}) => ({
  name,
  model: "nano-banana-3",
  input: '{"prompt":"words"}',
  estimate: 0.06,
  idem: name,
  status: "reserved" as const,
  ...fields,
});

describe("the fixes from review", () => {
  test("an item Hedra answered stays held when its job is erased", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { error: "No job id in Hedra's reply." })),
    );
    await t.mutation(api.visits.erase, { token: keys().token });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", id)).toMatchObject({ status: "reserved", input: "{}" });
    });
  });

  test("a failed item ends the job at once, so no other item is sent", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { status: "sent", jobId: "j", sentAt: 1 }),
      ),
    );
    await t.mutation(internal.hedra.finish, { id, priced: true, result: { error: "bad" } });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    const next = { name: `${slug}/1-dig-wrong`, model: "nano-banana-3", input: "{}" };
    await expect(t.mutation(internal.hedra.reserve, { ...next, estimate: 0.06 })).rejects.toThrow(
      "is not being made",
    );
  });

  test("a refused item ends the job at once too", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { lease: "L", submittingUntil: 1 })),
    );
    await t.mutation(internal.hedra.submitError, {
      id,
      error: "Hedra refused the job (HTTP 422).",
      refused: true,
      lease: "L",
    });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a job whose last clip landed is ready, not failed, when its stall timer runs", async () => {
    const t = start();
    const slug = await asked(t);
    const row = await rowOf(t, slug);
    const names = planFor(JSON.parse(row!.spec!) as LookSpec).map(({ name }) => name);
    await t.run(async (ctx) => {
      for (const name of names)
        await ctx.db.insert("hedraJobs", item(name, { status: "done", cost: 0.05 }));
    });
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "ready" });
  });

  test("a busy moment at Hedra is tried again, not left until the stall timer", async () => {
    const t = start();
    const slug = await asked(t);
    fetchMock.mockRejectedValueOnce(new TypeError("network"));
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    const waiting = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const again = waiting.filter(
      (job) => job.name.includes("advance") && job.scheduledTime >= Date.now() + RETRY_MS - 1000,
    );
    expect(again).toHaveLength(1);
  });

  test("no other visit can play a family's job, even with its name", async () => {
    const t = start();
    const slug = await asked(t, 1);
    await madeAll(t, slug);
    await expect(t.mutation(api.visits.open, { ...keys(2), job: slug })).rejects.toThrow(
      "He doesn't know that job.",
    );
    await t.mutation(api.visits.open, { ...keys(1), job: slug });
  });

  test("the sweep pages past old jobs still played and erases the old ones behind them", async () => {
    const t = start();
    const old = Date.now() - (KEEP_MADE_DAYS + 1) * DAY;
    await t.run(async (ctx) => {
      for (let n = 0; n < 51; n++) {
        const slug = `made-inuse${String(n).padStart(12, "0")}`;
        await ctx.db.insert("madeJobs", {
          slug,
          owner: `o${n}`,
          words: "",
          status: "ready",
          at: old,
        });
        await ctx.db.insert("visits", {
          ...keys(100 + n),
          job: slug,
          step: 0,
          phase: "wrong",
          asides: 0,
          touchedAt: Date.now(),
        });
      }
      await ctx.db.insert("madeJobs", {
        slug: "made-zzzzunusedzzzzzz",
        owner: "",
        words: "",
        status: "erased",
        at: old + 1,
      });
    });
    await t.mutation(internal.work.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rowOf(t, "made-zzzzunusedzzzzzz")).toBeNull();
    expect(await rowOf(t, "made-inuse000000000000")).not.toBeNull();
  });

  test("the sweep deletes a stored file no row points at, once it is a day old", async () => {
    const t = start();
    const [lost, kept, fresh] = await t
      .run(async (ctx) => {
        const lost = await ctx.storage.store(new Blob(["lost"]));
        const kept = await ctx.storage.store(new Blob(["kept"]));
        await ctx.db.insert(
          "hedraJobs",
          item("garden/0-start", { status: "done", storageId: kept }),
        );
        return [lost, kept];
      })
      .then(async ([lost, kept]) => {
        vi.setSystemTime(Date.now() + 2 * DAY);
        const fresh = await t.run((ctx) => ctx.storage.store(new Blob(["fresh"])));
        return [lost, kept, fresh];
      });
    await t.mutation(internal.work.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run(async (ctx) => {
      const ids = (await ctx.db.system.query("_storage").collect()).map((file) => file._id);
      expect(ids).not.toContain(lost);
      expect(ids).toContain(kept);
      expect(ids).toContain(fresh);
    });
  });

  test("an erased visit's key cannot ask for another job", async () => {
    const t = start();
    const slug = await asked(t);
    await madeAll(t, slug);
    await t.mutation(api.visits.open, { ...keys(), job: slug });
    await t.mutation(api.visits.erase, { token: keys().token });
    await expect(
      t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" }),
    ).rejects.toThrow("This visit was erased.");
  });

  test("a slow Hedra gets more time while an item is out, up to MAX_MS", async () => {
    const t = start();
    const slug = await asked(t);
    await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { status: "sent", jobId: "j" })),
    );
    vi.setSystemTime(Date.now() + STALL_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    vi.setSystemTime(Date.now() + MAX_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("many busy runs at once leave one retry waiting", async () => {
    const t = start();
    const slug = await asked(t);
    await t.mutation(internal.work.retryLater, { slug });
    await t.mutation(internal.work.retryLater, { slug });
    const waiting = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const again = waiting.filter(
      (job) => job.name.includes("advance") && job.scheduledTime >= Date.now() + RETRY_MS - 1000,
    );
    expect(again).toHaveLength(1);
  });

  test("a row sent again after an unclear answer keeps its full hold for good", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { error: "Hedra returned HTTP 503." })),
    );
    const lease = await t.mutation(internal.hedra.claim, { id, name: `${slug}/0-start` });
    await t.mutation(internal.hedra.submitError, {
      id,
      error: "Hedra refused the job (HTTP 422).",
      refused: true,
      lease: lease!,
    });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", id)).toMatchObject({ status: "failed", unpriced: true });
    });
  });

  test("a reply about hurting someone is refused before anything is drawn", async () => {
    const t = start();
    const bad = JSON.parse(JSON.stringify(EXAMPLE));
    bad.steps[2].wrong = "He stabs the man with a knife until he falls down.";
    const slug = await asked(t, 1, written(bad));
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "not a job" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("erasing a key that asked for nothing writes nothing", async () => {
    const t = start();
    await t.mutation(api.visits.erase, { token: keys(9).token });
    await t.run(async (ctx) => {
      expect(await ctx.db.query("erased").collect()).toHaveLength(0);
    });
    // So that key can still start a visit.
    await t.mutation(api.visits.open, { ...keys(9), job: "garden" });
  });

  test("a job waiting on a retry is not given up at 30 minutes", async () => {
    const t = start();
    const slug = await asked(t);
    vi.setSystemTime(Date.now() + STALL_MS - 60000);
    await t.mutation(internal.work.retryLater, { slug });
    vi.setSystemTime(Date.now() + 60000);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
  });

  test("a family's job starts from words, with no reference picture to go missing", async () => {
    const t = start();
    const slug = await asked(t);
    const row = await rowOf(t, slug);
    const [first, second] = planFor(JSON.parse(row!.spec!) as LookSpec);
    expect(first.name).toBe(`${slug}/0-start`);
    expect(first.input).not.toHaveProperty("images");
    expect(String(first.input.prompt)).not.toContain("reference picture");
    expect(second.input.images).toEqual([{ ref: `${slug}/0-start` }]);
  });

  test("an answer Hedra says is final ends the job, with no retry", async () => {
    const t = start();
    const slug = await asked(t);
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { retryable: false } }, { status: 404 }),
    );
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    const waiting = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const again = waiting.filter(
      (job) => job.name.includes("advance") && job.scheduledTime >= Date.now() + RETRY_MS - 1000,
    );
    expect(again).toHaveLength(0);
  });

  test("a bad key at the send is tried again, so a held send is never stranded", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const t = start();
    const slug = await asked(t);
    fetchMock
      .mockResolvedValueOnce(Response.json({ estimated_cost: 0.06 }))
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 401 }));
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    expect((await rowOf(t, slug))!.retryAt).toBeGreaterThan(0);
    expect(await reports(t)).toEqual([{ step: "hedra send", status: 401 }]);
  });
});

const DSN = "https://key@o1.ingest.sentry.io/1";

/** What the backend asked Sentry to be told, in order. */
async function reports(t: T) {
  const all = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return all.filter((job) => job.name === "report:send").map((job) => job.args[0]);
}

const scheduled = async (t: T, name: string) =>
  (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter(
    (job) => job.name === name && job.state.kind === "pending",
  );

describe("a job whose chain of steps broke", () => {
  test("a poll that stopped answering is started again, and only once", async () => {
    const t = start();
    const slug = await asked(t);
    const sentAt = Date.now();
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { status: "sent", jobId: "j", sentAt })),
    );
    // A live poll answers every five seconds, and a slow download takes under 2.5 minutes.
    vi.setSystemTime(sentAt + 4 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await scheduled(t, "hedra:poll")).toHaveLength(0);
    vi.setSystemTime(sentAt + 6 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    const polls = await scheduled(t, "hedra:poll");
    // It keeps its place in the 25 minutes, so a dead chain never gets a fresh 25.
    expect(polls.map((job) => job.args[0])).toEqual([
      { id, tries: (6 * 60 * 1000) / POLL_MS, chain: 1 },
    ]);
    await t.mutation(internal.work.stall, { slug });
    expect(await scheduled(t, "hedra:poll")).toHaveLength(1);
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
  });

  test("a poll that still answers is left alone", async () => {
    const t = start();
    const slug = await asked(t);
    const sentAt = Date.now();
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { status: "sent", jobId: "j", sentAt })),
    );
    vi.setSystemTime(sentAt + 3 * 60 * 1000);
    fetchMock.mockResolvedValueOnce(Response.json({ status: "RUNNING" }));
    await t.action(internal.hedra.poll, { id, tries: 36 });
    vi.setSystemTime(sentAt + 6 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect((await scheduled(t, "hedra:poll")).map((job) => job.args[0])).toEqual([
      { id, tries: 37 },
    ]);
  });

  test("a step that stopped before sending the next picture is started again", async () => {
    const t = start();
    const slug = await asked(t);
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    const before = (await scheduled(t, "hedra:advance")).length;
    await t.mutation(internal.work.stall, { slug });
    const now = Date.now();
    const kicked = (await scheduled(t, "hedra:advance")).filter((job) => job.scheduledTime >= now);
    expect(kicked).toHaveLength(1);
    const watches = (await scheduled(t, "work:stall")).filter((job) => job.scheduledTime >= now);
    expect(watches.map((job) => job.scheduledTime)).toEqual([now + WATCH_MS]);
    expect((await scheduled(t, "hedra:advance")).length).toBe(before + 1);
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    expect((await scheduled(t, "work:stall")).map((job) => job.scheduledTime)).toContain(
      now + WATCH_MS,
    );
  });

  test("a restart never lands beside a step that may still be asking Hedra for a price", async () => {
    const t = start();
    const slug = await asked(t);
    const kicks = async () => (await scheduled(t, "hedra:advance")).length;
    const before = await kicks();
    // The step the written steps started is only three minutes old.
    vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await kicks()).toBe(before);
    // An item that finished two minutes ago started the next step itself.
    await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { status: "done", doneAt: Date.now() - 2 * 60 * 1000 }),
      ),
    );
    vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await kicks()).toBe(before);
    // Quiet for longer than that: one restart, and the next look leaves it to work.
    vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await kicks()).toBe(before + 1);
    vi.setSystemTime(Date.now() + WATCH_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await kicks()).toBe(before + 1);
  });

  test("a step that died after the half hour is started again while the job still moves", async () => {
    const t = start();
    const slug = await asked(t);
    const at = (await rowOf(t, slug))!.at;
    const kicks = async () => (await scheduled(t, "hedra:advance")).length;
    const before = await kicks();
    // An item finished at 26.5 minutes, and the step it started died before sending anything.
    await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { status: "done", doneAt: at + 26.5 * 60 * 1000 }),
      ),
    );
    vi.setSystemTime(at + 32 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await kicks()).toBe(before + 1);
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    // With nothing finished lately and nothing out, the job ends as before.
    vi.setSystemTime(at + 40 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a step scheduled before a restart was only late: it stops, and never ends the job", async () => {
    const t = start();
    const slug = await asked(t);
    const first = (await scheduled(t, "hedra:advance")).at(-1)!.args[0] as { at: number };
    expect(first.at).toBe((await rowOf(t, slug))!.advancedAt);
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    const restart = (await rowOf(t, slug))!.restartAt!;
    expect(restart).toBeGreaterThan(first.at);
    const next = (await scheduled(t, "hedra:advance")).at(-1)!.args[0] as { at: number };
    expect(next.at).toBe(restart);
    // The late one stops at its next item, and its lasting answer leaves the job to the new one.
    expect(await t.mutation(internal.work.advancing, { slug, at: first.at })).toBe(false);
    expect(
      await t.mutation(internal.hedra.unpriced, { slug, name: `${slug}/0-start`, at: first.at }),
    ).toBe(true);
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    // The new one goes on, and its own lasting answer ends the job.
    expect(await t.mutation(internal.work.advancing, { slug, at: restart })).toBe(true);
    expect(
      await t.mutation(internal.hedra.unpriced, { slug, name: `${slug}/0-start`, at: restart }),
    ).toBe(true);
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("every step that sends the pictures says when it was scheduled", async () => {
    const t = start();
    const slug = await asked(t);
    const lastAt = async () =>
      ((await scheduled(t, "hedra:advance")).at(-1)!.args[0] as { at?: number }).at;
    const id = await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { status: "sent", jobId: "j", sentAt: Date.now() }),
      ),
    );
    vi.setSystemTime(Date.now() + 60000);
    const done = await t.run((ctx) => ctx.storage.store(new Blob(["clip"])));
    await t.mutation(internal.hedra.finish, {
      id,
      priced: true,
      result: { storageId: done, assetId: "a" },
    });
    expect(await lastAt()).toBeGreaterThanOrEqual(Date.now());
    vi.setSystemTime(Date.now() + 60000);
    await t.mutation(internal.work.retryLater, { slug });
    expect(await lastAt()).toBeGreaterThanOrEqual(Date.now());
  });

  test("a step that takes an item is seen working, and stops once the job is no longer making", async () => {
    const t = start();
    const slug = await asked(t);
    vi.setSystemTime(Date.now() + 60000);
    expect(await t.mutation(internal.work.advancing, { slug })).toBe(true);
    expect((await rowOf(t, slug))!.advancedAt).toBeGreaterThanOrEqual(Date.now());
    await t.mutation(internal.work.failed, { slug, reason: "busy" });
    expect(await t.mutation(internal.work.advancing, { slug })).toBe(false);
  });

  test("a write that begins just before the half hour still gets its own time", async () => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" });
    const at = (await rowOf(t, slug))!.at;
    vi.setSystemTime(at + STALL_MS - 30000);
    await t.mutation(internal.work.begin, { slug });
    const began = (await rowOf(t, slug))!.writeAt!;
    vi.setSystemTime(at + STALL_MS + 10000);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "writing" });
    vi.setSystemTime(began + WRITE_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a job waiting on its retry is not started twice", async () => {
    const t = start();
    const slug = await asked(t);
    await t.mutation(internal.work.retryLater, { slug });
    vi.setSystemTime(Date.now() + RETRY_MS - 1000);
    const before = (await scheduled(t, "hedra:advance")).length;
    await t.mutation(internal.work.stall, { slug });
    expect((await scheduled(t, "hedra:advance")).length).toBe(before);
  });

  test("a write that began and never answered ends the job in minutes, not half an hour", async () => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" });
    expect((await scheduled(t, "work:stall")).map((job) => job.scheduledTime)).toEqual([
      Date.now() + WATCH_MS,
    ]);
    // The writer's action began a minute late, and its answer never came.
    vi.setSystemTime(Date.now() + 60000);
    await t.mutation(internal.work.begin, { slug });
    const began = (await rowOf(t, slug))!.writeAt!;
    vi.setSystemTime(began + WRITE_MS - 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "writing" });
    vi.setSystemTime(began + WRITE_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    expect(WRITE_MS).toBeLessThan(STALL_MS);
  });

  test("a write still waiting to begin is not ended before STALL_MS", async () => {
    const t = start();
    const slug = await t.mutation(api.work.start, { token: keys().token, words: "fixing a bike" });
    const at = (await rowOf(t, slug))!.at;
    vi.setSystemTime(at + STALL_MS - 1000);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "writing" });
    vi.setSystemTime(at + STALL_MS);
    await t.mutation(internal.work.stall, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a sender that died after taking its lease does not stop the restart", async () => {
    const t = start();
    const slug = await asked(t);
    const now = Date.now() + 6 * 60 * 1000;
    vi.setSystemTime(now);
    await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { lease: "dead", submittingUntil: now - 1000 }),
      ),
    );
    await t.mutation(internal.work.stall, { slug });
    const kicked = (await scheduled(t, "hedra:advance")).filter((job) => job.scheduledTime >= now);
    expect(kicked).toHaveLength(1);
  });

  test("a sender still holding its lease is left to finish", async () => {
    const t = start();
    const slug = await asked(t);
    const now = Date.now() + 3 * 60 * 1000;
    vi.setSystemTime(now);
    await t.run((ctx) =>
      ctx.db.insert(
        "hedraJobs",
        item(`${slug}/0-start`, { lease: "live", submittingUntil: now + 30000 }),
      ),
    );
    await t.mutation(internal.work.stall, { slug });
    const kicked = (await scheduled(t, "hedra:advance")).filter((job) => job.scheduledTime >= now);
    expect(kicked).toHaveLength(0);
  });

  test("a restart without a send time starts the 25 minutes once, not each time", async () => {
    const t = start();
    const slug = await asked(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("hedraJobs", item(`${slug}/0-start`, { status: "sent", jobId: "j" })),
    );
    const first = Date.now() + 3 * 60 * 1000;
    vi.setSystemTime(first);
    await t.mutation(internal.work.stall, { slug });
    await t.run(async (ctx) => {
      expect(await ctx.db.get("hedraJobs", id)).toMatchObject({ sentAt: first, pollChain: 1 });
    });
    vi.setSystemTime(first + 6 * 60 * 1000);
    await t.mutation(internal.work.stall, { slug });
    const polls = (await scheduled(t, "hedra:poll")).map((job) => job.args[0]);
    expect(polls).toContainEqual({ id, tries: (6 * 60 * 1000) / POLL_MS, chain: 2 });
  });
});

describe("an answer that will be the same next time", () => {
  test.each([
    ["a bad key", Response.json({ error: {} }, { status: 401 }), 401],
    ["no money left", Response.json({ error: {} }, { status: 402 }), 402],
    ["a price it cannot read", Response.json({ credits: 1 }), undefined],
    ["a price of nothing", Response.json({ estimated_cost: 0 }), undefined],
  ])("from the estimate (%s) ends the job at once and tells Sentry", async (_, reply, status) => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const t = start();
    const slug = await asked(t);
    fetchMock.mockResolvedValueOnce(reply);
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    expect(await reports(t)).toEqual([{ step: "hedra estimate", ...(status ? { status } : {}) }]);
    const now = Date.now();
    const again = (await scheduled(t, "hedra:advance")).filter(
      (job) => job.scheduledTime >= now + RETRY_MS - 1000,
    );
    expect(again).toHaveLength(0);
    // Nothing was held, so the cap is as it was.
    await t.run(async (ctx) => {
      expect(await ctx.db.query("hedraJobs").collect()).toHaveLength(0);
    });
  });

  test.each([429, 500, 503])("from a busy estimate (HTTP %i) is tried again", async (status) => {
    const t = start();
    const slug = await asked(t);
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await t.action(internal.hedra.advance, { slug });
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    expect((await rowOf(t, slug))!.retryAt).toBeGreaterThan(0);
  });

  test("a writer reply that fails the checks tells Sentry, and only the step", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const t = start();
    const short = { ...EXAMPLE, steps: EXAMPLE.steps.slice(0, 4) };
    const slug = await asked(t, 1, written(short));
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    expect(await reports(t)).toEqual([{ step: "assemblyai reply" }]);
  });

  test("an empty writer reply tells Sentry too", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const t = start();
    const slug = await asked(t, 1, Response.json({ choices: [] }));
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
    expect(await reports(t)).toEqual([{ step: "assemblyai reply" }]);
  });

  test("a second sender's refused estimate leaves an item the first one reserved alone", async () => {
    const t = start();
    const slug = await asked(t);
    const name = `${slug}/0-start`;
    await t.run((ctx) => ctx.db.insert("hedraJobs", item(name, { status: "sent", jobId: "j" })));
    expect(await t.mutation(internal.hedra.unpriced, { slug, name })).toBe(false);
    expect(await rowOf(t, slug)).toMatchObject({ status: "making" });
    const other = `${slug}/1-dig-wrong`;
    expect(await t.mutation(internal.hedra.unpriced, { slug, name: other })).toBe(true);
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "busy" });
  });

  test("a job that is not a job tells Sentry nothing", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    const t = start();
    const slug = await asked(t, 1, written({ ...EXAMPLE, fits: false }));
    expect(await rowOf(t, slug)).toMatchObject({ status: "failed", reason: "not a job" });
    expect(await reports(t)).toEqual([]);
  });
});
