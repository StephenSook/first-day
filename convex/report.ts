import type { ActionCtx } from "./_generated/server";
import { limiter } from "./limits";

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };

/**
 * The partner call that failed. Only these fixed names reach Sentry, so nothing a person typed,
 * said or texted, and no phone number, can go with them.
 */
export type Step =
  "assemblyai token" | "photon create" | "photon lookup" | "photon send" | "photon release";

/** A report never holds up the answer for longer than this. */
const WAIT_MS = 3000;

/**
 * Tells Sentry that a call to a partner failed: which step, and the HTTP status if there was one.
 * Nothing else goes. It sends only where SENTRY_DSN is set, at most a few times an hour, and it
 * never throws, so a Sentry outage can't break a visit.
 */
export async function reportFailure(ctx: ActionCtx, step: Step, status?: number): Promise<void> {
  const raw = process.env.SENTRY_DSN;
  if (!raw) return;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const dsn = new URL(raw);
    const project = dsn.pathname.replace(/\//g, "");
    if (dsn.protocol !== "https:" || !dsn.username || !/^\d+$/.test(project)) return;
    if (!(await limiter.limit(ctx, "report")).ok) return;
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
    await fetch(`https://${dsn.host}/api/${project}/envelope/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body,
      signal: stop.signal,
    });
  } catch {
    // Reporting is best effort.
  } finally {
    clearTimeout(timer);
  }
}
