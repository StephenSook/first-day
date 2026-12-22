import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { modules } from "./test.setup";

const DSN = "https://publickey@o4511860708474880.ingest.us.sentry.io/4512643684171776";
const ENVELOPE = "https://o4511860708474880.ingest.us.sentry.io/api/4512643684171776/envelope/";
const keys = (i: number) => ({
  token: "t".repeat(31) + i.toString(16),
  filmKey: "f".repeat(31) + i.toString(16),
});

const start = () => {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  return t;
};

type Sent = { url: string; init: RequestInit };
let sent: Sent[];
let assemblyai: () => Promise<Response>;
let sentry: (init: RequestInit) => Promise<Response>;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  assemblyai = async () => new Response("key test-key is bad", { status: 401 });
  sentry = async () => new Response("{}");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
  vi.stubEnv("SENTRY_DSN", DSN);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return url.includes("sentry.io") ? sentry(init) : assemblyai();
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const reports = () => sent.filter((s) => s.url.includes("sentry.io"));
type T = ReturnType<typeof start>;
// The report is scheduled, so it goes once the scheduled functions run.
const refuse = async (t: T, i = 0) => {
  await expect(t.action(api.speech.token, keys(i))).rejects.toThrow("Typing works");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
};
const parse = (s: Sent) => (s.init.body as string).split("\n").map((l) => JSON.parse(l));

test("a refused token sends Sentry the step and status, and nothing a visit holds", async () => {
  await refuse(start());
  expect(reports()).toHaveLength(1);
  const [report] = reports();
  expect(report.url).toBe(ENVELOPE);
  expect(report.init.method).toBe("POST");
  expect(report.init.headers).toEqual({ "Content-Type": "application/x-sentry-envelope" });
  const [header, item, event] = parse(report);
  expect(header).toEqual({ event_id: event.event_id, dsn: DSN, sent_at: expect.any(String) });
  expect(item).toEqual({ type: "event" });
  expect(event).toEqual({
    event_id: expect.stringMatching(/^[0-9a-f]{32}$/),
    timestamp: expect.any(Number),
    platform: "javascript",
    level: "error",
    environment: "production",
    tags: { runtime: "convex", step: "assemblyai token", status: "401" },
    fingerprint: ["assemblyai token", "401"],
    exception: {
      values: [{ type: "PartnerCallFailed", value: "assemblyai token failed with HTTP 401" }],
    },
  });
  for (const secret of ["test-key", "key test-key is bad", keys(0).token, keys(0).filmKey])
    expect(report.init.body).not.toContain(secret);
});

test("a token request that never reaches AssemblyAI is reported without a status", async () => {
  assemblyai = async () => {
    throw new TypeError("fetch failed");
  };
  await refuse(start());
  const [, , event] = parse(reports()[0]);
  expect(event.tags).toEqual({ runtime: "convex", step: "assemblyai token", status: "none" });
  expect(event.exception.values[0].value).toBe("assemblyai token failed");
});

test("nothing goes to Sentry without SENTRY_DSN, or with one that is not a Sentry DSN", async () => {
  for (const dsn of [
    undefined,
    "",
    "not a url",
    "http://k@o1.ingest.sentry.io/1",
    "https://o1.ingest.sentry.io/1",
  ]) {
    vi.stubEnv("SENTRY_DSN", dsn);
    await refuse(start());
  }
  expect(reports()).toEqual([]);
});

test("a Sentry outage changes nothing for the visit", async () => {
  sentry = async () => {
    throw new TypeError("fetch failed");
  };
  const t = start();
  await expect(t.action(api.speech.token, keys(0))).rejects.toThrow(
    "He can't hear just now. Typing works.",
  );
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(reports()).toHaveLength(1);
});

test("a slow Sentry never holds up the answer, and the report gives up after 3 seconds", async () => {
  let aborted = false;
  sentry = (init) =>
    new Promise((_, reject) =>
      init.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new Error("aborted"));
      }),
    );
  const t = start();
  await expect(t.action(api.speech.token, keys(0))).rejects.toThrow("Typing works");
  expect(reports()).toEqual([]);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(reports()).toHaveLength(1);
  expect(aborted).toBe(true);
});

test("an outage can't flood Sentry: ten reports at once, then about one every three minutes", async () => {
  const t = start();
  for (let i = 0; i < 12; i++) await refuse(t, i);
  expect(reports()).toHaveLength(10);
  vi.advanceTimersByTime(3 * 60_000 + 1000);
  await refuse(t, 12);
  expect(reports()).toHaveLength(11);
});

test("a token that works sends nothing to Sentry", async () => {
  assemblyai = async () => Response.json({ token: "one-use" });
  const t = start();
  expect(await t.action(api.speech.token, keys(0))).toBe("one-use");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(reports()).toEqual([]);
});
