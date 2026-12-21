import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const start = () => {
  const t = convexTest({ schema, modules });
  rateLimiterTest.register(t);
  return t;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the microphone token", () => {
  test("asks AssemblyAI for a short one-use token and returns only that", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    const fetch = vi.fn(async () => Response.json({ token: "one-use" }));
    vi.stubGlobal("fetch", fetch);
    expect(await start().action(api.speech.token, { visit: "a" })).toBe("one-use");
    const [url, options] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("max_session_duration_seconds=600");
    expect(options.headers).toEqual({ Authorization: "test-key" });
  });

  test("says typing works when there is no key", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "");
    await expect(start().action(api.speech.token, { visit: "a" })).rejects.toThrow("Typing works");
  });

  test("does not pass on what AssemblyAI said when it refuses", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => new Response("key test-key is bad", { status: 401 }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = start().action(api.speech.token, { visit: "a" });
    await expect(refused).rejects.toThrow("Typing works");
    await expect(refused).rejects.not.toThrow("test-key");
  });

  test("stops one visit from opening the microphone over and over", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => Response.json({ token: "one-use" }));
    const t = start();
    const open = () => t.action(api.speech.token, { visit: "a" });
    for (let i = 0; i < 4; i++) await open();
    await expect(open()).rejects.toThrow(/RateLimited/);
  });
});
