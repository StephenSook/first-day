import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation } from "./_generated/server";
import { callerGroup } from "./caller";
import { limiter } from "./limits";
import { openVisit } from "./visits";

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };

const TOKEN_URL = "https://streaming.assemblyai.com/v3/token";
/** The browser has this long to connect. */
const TOKEN_SECONDS = 60;
/** AssemblyAI ends the session after this, whatever the browser does. */
const SESSION_SECONDS = 600;

/** Only a visit that is still going can open the microphone, and only so often. */
export const allow = internalMutation({
  args: { token: v.string(), filmKey: v.string() },
  returns: v.null(),
  handler: async (ctx, keys) => {
    const visit = await openVisit(ctx, keys);
    if (visit.phase === "done") throw new ConvexError("He has finished for the day.");
    await limiter.limit(ctx, "listen", { key: visit._id, throws: true });
    await limiter.limit(ctx, "listenCaller", { key: await callerGroup(ctx), throws: true });
    await limiter.limit(ctx, "listenAll", { throws: true });
    return null;
  },
});

/**
 * A one-use AssemblyAI token, so the browser can send speech without ever holding our key.
 * The audio goes from the browser straight to AssemblyAI. It never reaches Convex.
 */
export const token = action({
  args: { token: v.string(), filmKey: v.string() },
  returns: v.string(),
  handler: async (ctx, keys): Promise<string> => {
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) throw new ConvexError("Talking is switched off here. Typing works.");
    await ctx.runMutation(internal.speech.allow, keys);
    const url = `${TOKEN_URL}?expires_in_seconds=${TOKEN_SECONDS}&max_session_duration_seconds=${SESSION_SECONDS}`;
    const answer = await fetch(url, { headers: { Authorization: key } });
    if (!answer.ok) {
      console.error("AssemblyAI token request failed", answer.status);
      throw new ConvexError("He can't hear just now. Typing works.");
    }
    return ((await answer.json()) as { token: string }).token;
  },
});
