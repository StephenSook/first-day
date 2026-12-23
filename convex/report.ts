import { v } from "convex/values";
import { internal } from "./_generated/api";
import { type ActionCtx, internalAction } from "./_generated/server";
import { limiter } from "./limits";

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };

/**
 * The partner call that failed. Only these fixed names reach Sentry, so nothing a person typed,
 * said or texted, and no phone number, can go with them.
 */
const STEPS = [
  "assemblyai token",
  "assemblyai gateway",
  "assemblyai reply",
  "hedra estimate",
  "hedra send",
  "hedra job",
  "photon create",
  "photon lookup",
  "photon send",
  "photon release",
] as const;
export type Step = (typeof STEPS)[number];

/** A report gives up after this, so a slow Sentry never keeps the report running long. */
const WAIT_MS = 3000;

/**
 * Tells Sentry that a call to a partner failed: which step, and the HTTP status if there was one.
 * The report runs on its own afterwards, so it never delays or changes the caller's answer.
 */
export async function reportFailure(ctx: ActionCtx, step: Step, status?: number): Promise<void> {
  try {
    if (!process.env.SENTRY_DSN) return;
    await ctx.scheduler.runAfter(0, internal.report.send, { step, status });
  } catch {
    // Reporting is best effort.
  }
}

/**
 * Sends one event: the step and the status, nothing else. It sends only where SENTRY_DSN is an
 * https Sentry DSN, at most ten at once and then about one every three minutes, and never throws.
 */
export const send = internalAction({
  args: {
    step: v.union(...STEPS.map((s) => v.literal(s))),
    status: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { step, status }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const dsn = new URL(process.env.SENTRY_DSN ?? "");
      const project = dsn.pathname.replace(/\//g, "");
      if (dsn.protocol !== "https:" || !dsn.username || !/^\d+$/.test(project)) return null;
      if (!(await limiter.limit(ctx, "report")).ok) return null;
      const code = status === undefined ? "none" : String(status);
      const id = [...crypto.getRandomValues(new Uint8Array(16))]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const event = {
        event_id: id,
        timestamp: Date.now() / 1000,
        platform: "javascript",
        level: "error",
        environment: "production",
        tags: { runtime: "convex", step, status: code },
        fingerprint: [step, code],
        exception: {
          values: [
            {
              type: "PartnerCallFailed",
              value: status === undefined ? `${step} failed` : `${step} failed with HTTP ${status}`,
            },
          ],
        },
      };
      // Sentry's envelope format: a header that names the DSN, an item header, then the event.
      const body = [
        JSON.stringify({ event_id: id, dsn: dsn.href, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: "event" }),
        JSON.stringify(event),
      ].join("\n");
      const stop = new AbortController();
      timer = setTimeout(() => stop.abort(), WAIT_MS);
      await fetch(`https://${dsn.host}/api/${project}/envelope/`, {
        method: "POST",
        headers: { "Content-Type": "application/x-sentry-envelope" },
        body,
        signal: stop.signal,
      });
    } catch {
      // Reporting is best effort.
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    return null;
  },
});
