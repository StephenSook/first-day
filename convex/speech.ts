import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { limiter } from "./limits";

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };

const TOKEN_URL = "https://streaming.assemblyai.com/v3/token";
/** The browser has this long to connect. */
const TOKEN_SECONDS = 60;
/** AssemblyAI ends the session after this, whatever the browser does. */
const SESSION_SECONDS = 600;

/**
 * A one-use AssemblyAI token, so the browser can send speech without ever holding our key.
 * The audio goes from the browser straight to AssemblyAI. It never reaches Convex.
 */
export const token = action({
  args: { visit: v.string() },
  returns: v.string(),
  handler: async (ctx, { visit }) => {
    const key = process.env.ASSEMBLYAI_API_KEY;
    if (!key) throw new ConvexError("Talking is switched off here. Typing works.");
    await limiter.limit(ctx, "listen", { key: visit.slice(0, 64), throws: true });
    await limiter.limit(ctx, "listenToday", { throws: true });
    const url = `${TOKEN_URL}?expires_in_seconds=${TOKEN_SECONDS}&max_session_duration_seconds=${SESSION_SECONDS}`;
    const answer = await fetch(url, { headers: { Authorization: key } });
    if (!answer.ok) {
      console.error("AssemblyAI token request failed", answer.status);
      throw new ConvexError("He can't hear just now. Typing works.");
    }
    return ((await answer.json()) as { token: string }).token;
  },
});
