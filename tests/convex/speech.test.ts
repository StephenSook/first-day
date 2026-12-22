import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { ERASED } from "../../convex/messages";
import * as report from "../../convex/report";
import schema from "../../convex/schema";
import { modules } from "./test.setup";

const KEYS = { token: "t".repeat(32), filmKey: "f".repeat(32) };

const start = () => {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  return t;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the microphone token", () => {
  test("asks AssemblyAI for a 15-second token that opens live transcription only", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    const fetch = vi.fn(async () => Response.json({ token: "one-use" }));
    vi.stubGlobal("fetch", fetch);
    expect(await start().action(api.speech.token, KEYS)).toBe("one-use");
    const [url, options] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://token.assemblyai.com/v1/token");
    expect(options.method).toBe("POST");
    expect(options.headers).toEqual({
      Authorization: "test-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(options.body as string)).toEqual({
      product: "streaming",
      expires_in_seconds: 15,
      max_session_duration_seconds: 600,
      access: {
        tts: { enabled: false },
        speech_to_speech: { enabled: false },
        llm_gateway: { enabled: false },
        sync: { enabled: false },
        dictation: { enabled: false },
      },
    });
  });

  test("talking first starts the visit with the job that was picked", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    const fetch = vi.fn(async () => Response.json({ token: "one-use" }));
    vi.stubGlobal("fetch", fetch);
    const t = start();
    await expect(t.action(api.speech.token, { ...KEYS, job: "pottery" })).rejects.toThrow(
      "that job",
    );
    expect(fetch).not.toHaveBeenCalled();
    await t.action(api.speech.token, { ...KEYS, job: "bread" });
    expect(await t.query(api.visits.get, { token: KEYS.token })).toMatchObject({ job: "bread" });
  });

  test("an erased visit hears that it was erased, even where talking is switched off", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    const t = start();
    await expect(t.action(api.speech.token, { ...KEYS, job: "garden" })).rejects.toThrow(
      "Typing works",
    );
    await t.mutation(api.visits.erase, { token: KEYS.token });
    await expect(t.action(api.speech.token, KEYS)).rejects.toThrow(ERASED);
  });

  test("says typing works when there is no key", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    await expect(start().action(api.speech.token, KEYS)).rejects.toThrow("Typing works");
  });

  test("does not pass on what AssemblyAI said when it refuses", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => new Response("key test-key is bad", { status: 401 }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = start().action(api.speech.token, KEYS);
    await expect(refused).rejects.toThrow("Typing works");
    await expect(refused).rejects.not.toThrow("test-key");
  });

  test("reports a token request that times out after eight seconds", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = vi.spyOn(report, "reportFailure").mockResolvedValue(undefined);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
      if (options.signal?.aborted) throw options.signal.reason;
      return Response.json({ token: "too-late" });
    });
    await expect(start().action(api.speech.token, KEYS)).rejects.toThrow("Typing works");
    expect(timeout).toHaveBeenCalledWith(8000);
    expect(failure).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "assemblyai token",
      undefined,
    );
  });

  test.each([
    ["invalid JSON", "not JSON"],
    ["no token", "{}"],
    ["a number", '{"token":42}'],
    ["an empty token", '{"token":" "}'],
  ])("reports a 200 reply with %s", async (_problem, body) => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => new Response(body));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = vi.spyOn(report, "reportFailure").mockResolvedValue(undefined);
    await expect(start().action(api.speech.token, KEYS)).rejects.toThrow("Typing works");
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.anything(), "assemblyai token", 200);
  });

  test("stops one visit from opening the microphone over and over", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => Response.json({ token: "one-use" }));
    const t = start();
    const open = () => t.action(api.speech.token, KEYS);
    for (let i = 0; i < 4; i++) await open();
    await expect(open()).rejects.toThrow(/RateLimited/);
  });

  test("asks nobody for a token when the visit is made up, finished or one of too many", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    const fetch = vi.fn(async () => Response.json({ token: "one-use" }));
    vi.stubGlobal("fetch", fetch);
    const t = start();
    const madeUp = { token: "short", filmKey: "short too" };
    await expect(t.action(api.speech.token, madeUp)).rejects.toThrow("not complete");

    await t.mutation(api.visits.open, KEYS);
    await t.run(async (ctx) => {
      const visit = await ctx.db.query("visits").first();
      await ctx.db.patch("visits", visit!._id, { phase: "done" });
    });
    await expect(t.action(api.speech.token, KEYS)).rejects.toThrow("finished for the day");
    expect(fetch).not.toHaveBeenCalled();

    // New visits do not buy one caller more microphones, and other callers keep theirs.
    const from = (ip: string) => t.withRequestMetadata({ ip });
    const visit = (n: number) => ({
      token: `t${n}`.padEnd(32, "x"),
      filmKey: `f${n}`.padEnd(32, "x"),
    });
    for (let n = 0; n < 24; n++) await from("203.0.113.7").action(api.speech.token, visit(n));
    await expect(from("203.0.113.7").action(api.speech.token, visit(24))).rejects.toThrow(
      /RateLimited/,
    );
    expect(await from("198.51.100.9").action(api.speech.token, visit(25))).toBe("one-use");
  });
});
