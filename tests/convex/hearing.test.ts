import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { callerGroup } from "../../convex/caller";
import { HEARING_MODEL, hearingRequest, landsOn } from "../../convex/listen";
import { limiter } from "../../convex/limits";
import schema from "../../convex/schema";
import { ERASED } from "../../convex/text";
import { garden } from "../../jobs/garden";
import { jobFor } from "../../jobs";
import type { Job } from "../../jobs/types";
import faucetRaw from "./faucet.fixture.json?raw";
import hearingRaw from "./hearing.fixture.json?raw";
import heldoutBread from "./heldout-bread.fixture.tsv?raw";
import heldoutFaucet from "./heldout-faucet.fixture.tsv?raw";
import heldoutFence from "./heldout-fence.fixture.tsv?raw";
import heldoutGarden from "./heldout-garden.fixture.tsv?raw";
import { modules } from "./test.setup";

const GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";
const DSN = "https://publickey@o4511860708474880.ingest.us.sentry.io/4512643684171776";
const dig = garden.steps[0];
/** A correction and two lines of chat the word lists miss, and chat they catch by mistake. */
const MISSED = "A bit lower, love.";
const CHAT = "Lovely day for it";
const MORE_CHAT = "Is that a new shed?";
const CAUGHT_CHAT = "Is it supposed to be raining out today, or did the forecast change?";

type Sent = { url: string; init: RequestInit };
let sent: Sent[];
let gateway: () => Promise<Response>;
const says = (word: string) => async () =>
  Response.json({ choices: [{ message: { content: word } }] });

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  gateway = says("yes");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "gateway-test-key");
  vi.stubEnv("SENTRY_DSN", DSN);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return url.includes("sentry.io") ? new Response("{}") : gateway();
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const asked = () => sent.filter((s) => s.url === GATEWAY);
const reports = () => sent.filter((s) => s.url.includes("sentry.io"));

const keys = (n = 1) => ({
  token: `token-${n}`.padEnd(32, "x"),
  filmKey: `film-${n}`.padEnd(32, "x"),
});

type Options = { step?: number; asides?: number; overheard?: boolean; n?: number; ip?: string };

function start() {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  const visit = keys();
  return {
    t,
    visit,
    hear: (words: string, { step = 0, asides = 0, overheard, n, ip }: Options = {}) =>
      (ip ? t.withRequestMetadata({ ip }) : t).action(api.visits.hear, {
        ...(n === undefined ? visit : keys(n)),
        job: garden.slug,
        step,
        asides,
        words,
        how: overheard ? "spoken" : "typed",
        overheard,
      }),
    get: () => t.query(api.visits.get, { token: visit.token }),
  };
}

test("the sentences these tests use are the ones the word lists get wrong", () => {
  expect([MISSED, CHAT, MORE_CHAT].map((words) => landsOn(dig, words))).toEqual([
    false,
    false,
    false,
  ]);
  expect(landsOn(dig, CAUGHT_CHAT)).toBe(true);
  expect(landsOn(dig, dig.taps[0])).toBe(true);
});

describe("a sentence somebody sends that his word lists miss", () => {
  test("he asks the gateway, and fixes the step when it says the sentence corrects him", async () => {
    const { hear, get } = start();
    expect(await hear(MISSED)).toBe("acted");
    expect(asked()).toHaveLength(1);
    const [{ init }] = asked();
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: "gateway-test-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual(hearingRequest(garden.task, dig, MISSED));
    expect(await get()).toMatchObject({
      phase: "right",
      notes: [{ step: 0, words: MISSED, how: "typed", acted: true }],
    });
  });

  test("he writes it down and asks which bit when the gateway says it doesn't", async () => {
    gateway = says("no");
    const { hear, get } = start();
    expect(await hear(CHAT)).toBe("asked");
    expect(await get()).toMatchObject({
      phase: "wrong",
      asides: 1,
      notes: [{ words: CHAT, acted: false }],
    });
  });

  test("he asks about nothing his lists catch, nor once he has asked which bit", async () => {
    gateway = says("no");
    const { hear } = start();
    expect(await hear(dig.taps[0])).toBe("acted");
    expect(asked()).toHaveLength(0);
    expect(await hear(CHAT, { n: 2 })).toBe("asked");
    expect(await hear(MORE_CHAT, { n: 2, asides: 1 })).toBe("acted");
    expect(asked()).toHaveLength(1);
  });

  test.each([
    ["refuses", () => Promise.resolve(new Response("busy", { status: 503 })), "assemblyai gateway"],
    ["can't be reached", () => Promise.reject(new TypeError("network")), "assemblyai gateway"],
    ["answers with neither word", says("maybe"), "assemblyai reply"],
    ["answers with no words", async () => Response.json({ choices: [] }), "assemblyai reply"],
    ["says a word that only starts like yes", says("Yesterday"), "assemblyai reply"],
    ["says it isn't sure", says("Not sure"), "assemblyai reply"],
  ])(
    "when the gateway %s he goes by his word lists, and Sentry hears only the step",
    async (_, reply, step) => {
      gateway = reply;
      const { t, hear } = start();
      expect(await hear(MISSED)).toBe("asked");
      expect(await hear(dig.taps[0], { n: 2 })).toBe("acted");
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(reports()).toHaveLength(1);
      const body = reports()[0].init.body as string;
      expect(body).toContain(`"step":"${step}"`);
      expect(body).not.toMatch(/lower|love|shovel/i);
    },
  );

  test("when the gateway doesn't answer in 2.5 seconds he goes by his word lists", async () => {
    vi.useRealTimers();
    // A gateway that never replies: the request ends only when the backend gives up on it.
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      sent.push({ url, init });
      if (url.includes("sentry.io")) return Promise.resolve(new Response("{}"));
      return new Promise<Response>((_, fail) =>
        init.signal?.addEventListener("abort", () => fail(init.signal?.reason)),
      );
    });
    const { hear } = start();
    const began = performance.now();
    expect(await hear(MISSED)).toBe("asked");
    const waited = performance.now() - began;
    expect(asked()).toHaveLength(1);
    expect(waited).toBeGreaterThan(2400);
    expect(waited).toBeLessThan(5000);
  }, 10_000);

  test("a yes or a no with a full stop still counts", async () => {
    gateway = says("Yes.");
    const { hear } = start();
    expect(await hear(MISSED)).toBe("acted");
    gateway = says("no.");
    expect(await hear(MISSED, { n: 2 })).toBe("asked");
  });

  test("a screen that starts another job meanwhile doesn't get this job's verdict", async () => {
    const { t, visit, hear, get } = start();
    // The other screen opens bread under the same keys while the gateway thinks about the garden.
    gateway = async () => {
      await t.mutation(api.visits.open, { ...visit, job: "bread" });
      return says("yes")();
    };
    // The garden sentence is about a job no screen shows any more, so it is not written at all.
    expect(await hear(MISSED)).toBeNull();
    expect(await get()).toMatchObject({
      job: "bread",
      phase: "wrong",
      step: 0,
      asides: 0,
      notes: [],
    });
  });

  test("letting him try from a screen still on the garden doesn't move another job on", async () => {
    const { t, visit, get } = start();
    await t.mutation(api.visits.open, { ...visit, job: "bread" });
    await t.mutation(api.visits.letHim, { ...visit, job: "garden", step: 0 });
    expect(await get()).toMatchObject({ job: "bread", phase: "wrong", step: 0, notes: [] });
  });

  test("a tell from a screen still on the garden doesn't land in another job's notebook", async () => {
    const { t, visit, get } = start();
    await t.mutation(api.visits.open, { ...visit, job: "bread" });
    await t.mutation(api.visits.tell, {
      ...visit,
      job: "garden",
      step: 0,
      asides: 0,
      words: dig.taps[0],
      how: "tapped",
    });
    expect(await get()).toMatchObject({
      job: "bread",
      phase: "wrong",
      step: 0,
      asides: 0,
      notes: [],
    });
  });

  test("with no key he asks nobody and goes by his word lists", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    const { hear } = start();
    expect(await hear(MISSED)).toBe("asked");
    expect(await hear(dig.taps[0], { n: 2 })).toBe("acted");
    expect(asked()).toHaveLength(0);
  });

  test("a sentence about a step he has moved on from is neither asked about nor written", async () => {
    const { hear, get } = start();
    expect(await hear(dig.taps[0])).toBe("acted");
    expect(await hear(MISSED)).toBeNull();
    expect(await hear(MISSED, { step: 3 })).toBeNull();
    expect(asked()).toHaveLength(0);
    expect((await get())?.notes).toHaveLength(1);
  });

  test("an erased visit's keys are refused without asking", async () => {
    const { t, visit, hear } = start();
    await t.mutation(api.visits.open, { ...visit, job: garden.slug });
    await t.mutation(api.visits.erase, { token: visit.token });
    await expect(hear(MISSED)).rejects.toThrow(ERASED);
    expect(asked()).toHaveLength(0);
  });

  test.each([
    ["a film key another visit has", keys(1).filmKey],
    ["the same key twice", keys(2).token],
    ["a film key too short to be one", "short"],
  ])("a new visit's keys are checked before he asks: %s", async (_, filmKey) => {
    const { t, visit, hear } = start();
    await t.mutation(api.visits.open, { ...visit, job: garden.slug });
    expect(await hear(dig.taps[0])).toBe("acted");
    await expect(
      t.action(api.visits.hear, {
        token: keys(2).token,
        filmKey,
        job: garden.slug,
        step: 0,
        asides: 0,
        words: MISSED,
        how: "typed",
      }),
    ).rejects.toThrow("This visit link is not complete.");
    expect(asked()).toHaveLength(0);
  });

  test("an empty sentence does nothing", async () => {
    const { hear, get } = start();
    expect(await hear("   ")).toBeNull();
    expect(asked()).toHaveLength(0);
    expect(await get()).toBeNull();
  });
});

describe("a sentence the microphone heard", () => {
  test("goes in the notebook only when the gateway says it corrects him", async () => {
    const { hear, get } = start();
    expect(await hear(MISSED, { overheard: true })).toBe("acted");
    expect(await get()).toMatchObject({
      phase: "right",
      notes: [{ words: MISSED, how: "spoken", acted: true }],
    });
  });

  test("a reply that is neither yes nor no leaves talk his lists miss in the box", async () => {
    gateway = says("Yesterday");
    const { hear, get } = start();
    expect(await hear(CHAT, { overheard: true })).toBe("waits");
    expect(await get()).toBeNull();
  });

  test("talk about other things stays out of the notebook, even talk his lists would catch", async () => {
    gateway = says("no");
    const { hear, get } = start();
    expect(await hear(CHAT, { overheard: true })).toBe("waits");
    expect(await hear(CAUGHT_CHAT, { overheard: true })).toBe("waits");
    expect(asked()).toHaveLength(2);
    // Nothing was written, so the visit was never even opened.
    expect(await get()).toBeNull();
  });

  test("after he asks which bit, talk about other things still waits", async () => {
    gateway = says("no");
    const { hear, get } = start();
    expect(await hear(CHAT)).toBe("asked");
    expect(await hear(MORE_CHAT, { asides: 1, overheard: true })).toBe("waits");
    expect((await get())?.notes).toHaveLength(1);
  });

  test("with no gateway, his word lists decide as they always did", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    const { hear } = start();
    expect(await hear(MISSED, { overheard: true })).toBe("waits");
    expect(await hear(dig.taps[0], { overheard: true })).toBe("acted");
    expect(asked()).toHaveLength(0);
  });
});

describe("limits", () => {
  test("past one home's limit he goes by his word lists, and other homes are still asked", async () => {
    gateway = says("no");
    const { hear } = start();
    for (let n = 0; n < 20; n++) await hear(CHAT, { n, ip: "203.0.113.7" });
    expect(asked()).toHaveLength(20);
    expect(await hear(MISSED, { n: 20, ip: "203.0.113.7" })).toBe("asked");
    expect(asked()).toHaveLength(20);
    expect(await hear(CHAT, { n: 21, ip: "198.51.100.9" })).toBe("asked");
    expect(asked()).toHaveLength(21);
  });

  test("past one home's daily limit he goes by his word lists, and other homes are still asked", async () => {
    const { t, hear } = start();
    const home = { meta: { getRequestMetadata: async () => ({ ip: "203.0.113.7" }) } };
    const group = await callerGroup(home as Parameters<typeof callerGroup>[0]);
    await t.run((ctx) => limiter.limit(ctx, "hearingCaller", { key: group, count: 300 }));
    expect(await hear(MISSED, { ip: "203.0.113.7" })).toBe("asked");
    expect(asked()).toHaveLength(0);
    expect(await hear(MISSED, { n: 2, ip: "198.51.100.9" })).toBe("acted");
    expect(asked()).toHaveLength(1);
  });

  test("past everybody's daily limit he asks nobody", async () => {
    const { t, hear } = start();
    await t.run((ctx) => limiter.limit(ctx, "hearingAll", { count: 3000 }));
    expect(await hear(MISSED)).toBe("asked");
    expect(asked()).toHaveLength(0);
  });
});

// Each held-out sentence was asked once, on 2026-12-23. The sentences were written by AI models
// (Gemini for the three jobs, Codex for the faucet), not by families. The faucet is a job the writer
// made from "fixing a leaky kitchen faucet", the way a family's typed job is made.
describe("measured on the held-out sentences", () => {
  type Verdict = { job: string; key: string; words: string; yes: boolean };
  const asked = JSON.parse(hearingRaw) as {
    model: string;
    questions_sha256: string;
    verdicts: Verdict[];
  };
  const faucet = JSON.parse(faucetRaw) as Job;
  const tables = { garden: heldoutGarden, bread: heldoutBread, fence: heldoutFence };
  const rows = Object.entries({ ...tables, faucet: heldoutFaucet }).flatMap(([slug, table]) => {
    const job = slug === "faucet" ? faucet : jobFor(slug);
    return table
      .trim()
      .split("\n")
      .slice(1)
      .map((line) => {
        const [key, words, expected] = line.split("\t");
        const step = job.steps.find((s) => s.key === key)!;
        return { slug, job, step, key, words, fix: expected === "match" };
      });
  });
  const id = (job: string, key: string, words: string) => JSON.stringify([job, key, words]);
  const yes = new Map(asked.verdicts.map((v) => [id(v.job, v.key, v.words), v.yes]));

  /** SHA-256 of the pieces, each led by its length, so no two lists of pieces hash alike. */
  async function sha256(parts: string[]) {
    const chunks = parts.flatMap((part) => {
      const bytes = new TextEncoder().encode(part);
      const size = new Uint8Array(8);
      new DataView(size.buffer).setBigUint64(0, BigInt(bytes.length));
      return [size, bytes];
    });
    const all = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
    chunks.reduce((at, chunk) => (all.set(chunk, at), at + chunk.length), 0);
    const sum = await crypto.subtle.digest("SHA-256", all);
    return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  test("every sentence has one verdict, and each was asked with the question he asks now", async () => {
    expect(rows).toHaveLength(750);
    expect(yes.size).toBe(750);
    expect(new Set(rows.map((r) => id(r.slug, r.key, r.words)))).toEqual(new Set(yes.keys()));
    expect(asked.model).toBe(HEARING_MODEL);
    const byId = new Map(rows.map((r) => [id(r.slug, r.key, r.words), r]));
    const questions = asked.verdicts.flatMap((v) => {
      const r = byId.get(id(v.job, v.key, v.words))!;
      const { model, messages } = hearingRequest(r.job.task, r.step, r.words);
      return [model, ...messages.map((m) => m.content)];
    });
    expect(await sha256(questions)).toBe(asked.questions_sha256);
  });

  const score = (acts: (r: (typeof rows)[number]) => boolean, slug?: string) => {
    const of = rows.filter((r) => !slug || r.slug === slug);
    const fixes = of.filter((r) => r.fix);
    const chat = of.filter((r) => !r.fix);
    return [fixes.filter(acts).length, fixes.length, chat.filter(acts).length, chat.length];
  };
  const lists = (r: (typeof rows)[number]) => landsOn(r.step, r.words);
  const gateway = (r: (typeof rows)[number]) => yes.get(id(r.slug, r.key, r.words))!;

  test("his word lists alone act on 342 of 420 corrections, and on 24 of 330 lines of chat", () => {
    expect(score(lists)).toEqual([342, 420, 24, 330]);
  });

  test("sent to him, the lists or the gateway act on 418 of 420 corrections", () => {
    expect(score((r) => lists(r) || gateway(r))).toEqual([418, 420, 24, 330]);
  });

  test("heard by the microphone, the gateway writes down 414 of 420 and none of the chat", () => {
    expect(score(gateway)).toEqual([414, 420, 0, 330]);
  });

  test("on the typed job, the lists act on 37 of 60 corrections and the gateway on 59", () => {
    expect(score(lists, "faucet")).toEqual([37, 60, 1, 150]);
    expect(score(gateway, "faucet")).toEqual([59, 60, 0, 150]);
  });
});
