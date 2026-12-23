import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { planFor } from "../../convex/hedra";
import type { LookSpec } from "../../convex/hedraSpecs";
import { STALL_MS } from "../../convex/work";
import { EXAMPLE } from "../../convex/workSpec";
import schema from "../../convex/schema";
import { KEEP_DAYS } from "../../convex/visits";
import { modules } from "./test.setup";

const DAY = 24 * 60 * 60 * 1000;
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

/** Asks for a job and lets the stubbed writer answer with the garden example. */
async function asked(t: T, n = 1, reply: Response = written(EXAMPLE)) {
  const slug = await t.mutation(api.work.start, {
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
    await t.mutation(api.work.start, { token: keys(1).token, words: "fixing a bike" });
    await t.mutation(api.work.start, { token: keys(2).token, words: "baking bread" });
    expect(await t.query(api.work.open, {})).toBe(false);
    vi.stubEnv("HEDRA_MADE_PER_DAY", "9");
    vi.stubEnv("HEDRA_CAP_USD", "10");
    // Two jobs held at $3.50 each, plus the next one, is over $10.
    expect(await t.query(api.work.open, {})).toBe(false);
    vi.stubEnv("HEDRA_CAP_USD", "10.5");
    expect(await t.query(api.work.open, {})).toBe(true);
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
    await t.mutation(api.work.start, { token: keys(3).token, words: "laying bricks" });
    await expect(
      t.mutation(api.work.start, { token: keys(4).token, words: "mending socks" }),
    ).rejects.toThrow();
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
    vi.setSystemTime(Date.now() + (KEEP_DAYS + 1) * DAY);
    await t.mutation(internal.visits.sweep, {});
    expect(await rowOf(t, slug)).toBeNull();
  });
});
