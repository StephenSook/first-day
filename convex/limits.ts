import { DAY, HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

/** Caps on everything a stranger could flood. */
export const limiter = new RateLimiter(components.rateLimiter, {
  // Somebody talking fast, on one visit.
  tellHim: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 15 },
  // New visits across the whole site.
  newVisit: { kind: "token bucket", rate: 600, period: HOUR, capacity: 120 },
  // Opening the microphone, on one visit.
  listen: { kind: "token bucket", rate: 6, period: MINUTE, capacity: 4 },
  // Every microphone on the site together. Each one can cost up to ten minutes of speech.
  listenToday: { kind: "fixed window", rate: 200, period: DAY },
});
