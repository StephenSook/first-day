import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation } from "./_generated/server";
import { callerGroup } from "./caller";
import { limiter } from "./limits";
import { reportFailure } from "./report";
import { jobArg, openVisit } from "./visits";

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };

const TOKEN_URL = "https://token.assemblyai.com/v1/token";
const TOKEN_TIMEOUT_MS = 8000;
/**
 * The browser asks for the token after the microphone is already on, so it connects within a
 * second or two. AssemblyAI lets one token open more than one session until this runs out.
 */
const TOKEN_SECONDS = 15;
/** AssemblyAI ends the session after this, whatever the browser does. */
const SESSION_SECONDS = 600;
/** The token opens live transcription and none of AssemblyAI's other products. */
const STREAMING_ONLY = {
  tts: { enabled: false },
  speech_to_speech: { enabled: false },
  llm_gateway: { enabled: false },
  sync: { enabled: false },
  dictation: { enabled: false },
};

/** Only a visit that is still going can open the microphone, and only so often. */
export const allow = internalMutation({
  args: { token: v.string(), filmKey: v.string(), job: jobArg },
  returns: v.null(),
  handler: async (ctx, { job, ...keys }) => {
    // Talking can be the first thing anybody does, so this can start the visit and pick its job.
    const visit = await openVisit(ctx, keys, job);
    if (visit.phase === "done") throw new ConvexError("He has finished for the day.");
    await limiter.limit(ctx, "listen", { key: visit._id, throws: true });
    await limiter.limit(ctx, "listenCaller", { key: await callerGroup(ctx), throws: true });
    await limiter.limit(ctx, "listenAll", { throws: true });
    return null;
  },
});

/**
 * A short-lived AssemblyAI token, so the browser can send speech without ever holding our key.
 * It can only open live transcription. The audio goes from the browser straight to AssemblyAI.
 * It never reaches Convex.
 */
export const token = action({
  args: { token: v.string(), filmKey: v.string(), job: jobArg },
  returns: v.string(),
  handler: async (ctx, visit): Promise<string> => {
    // The visit is checked first, so a screen holding an erased visit hears that even where
    // talking is switched off, and starts over.
    await ctx.runMutation(internal.speech.allow, visit);
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) throw new ConvexError("Talking is switched off here. Typing works.");
    const fail = async (status?: number) => {
      console.error("AssemblyAI token request failed", status);
      await reportFailure(ctx, "assemblyai token", status);
      return new ConvexError("He can't hear just now. Typing works.");
    };
    let answer: Response;
    try {
      answer = await fetch(TOKEN_URL, {
        method: "POST",
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
        headers: { Authorization: key, "Content-Type": "application/json" },
        body: JSON.stringify({
          product: "streaming",
          expires_in_seconds: TOKEN_SECONDS,
          max_session_duration_seconds: SESSION_SECONDS,
          access: STREAMING_ONLY,
        }),
      });
    } catch {
      throw await fail();
    }
    if (!answer.ok) throw await fail(answer.status);
    const body: { token?: unknown } | null = await answer.json().catch(() => null);
    if (typeof body?.token !== "string" || !body.token.trim()) throw await fail(answer.status);
    return body.token;
  },
});
