import { DAY, HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

/** Nobody signs in, so these limits stop a script from filling the notebook or the bill. */
export const limiter = new RateLimiter(components.rateLimiter, {
  // Sentences said to him, on one visit.
  tellHim: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 20 },
  // New visits from one group of callers. A care home may share one address.
  newVisit: { kind: "token bucket", rate: 60, period: HOUR, capacity: 40 },
  // New visits from everybody together. It only bounds storage.
  newVisitAll: { kind: "token bucket", rate: 3000, period: HOUR, capacity: 600, shards: 4 },
  // Opening the microphone: on one visit, from one group of callers, and everybody together.
  // Each opening gets a token that lasts 15 seconds. AssemblyAI lets a token open more than one
  // session in that time, and each session can last up to ten minutes.
  listen: { kind: "token bucket", rate: 6, period: MINUTE, capacity: 4 },
  listenCaller: { kind: "fixed window", rate: 24, period: DAY },
  listenAll: { kind: "fixed window", rate: 100, period: DAY },
  // Asking for the number to text, including repeat asks.
  textCaller: { kind: "token bucket", rate: 5, period: HOUR, capacity: 5 },
  textAll: { kind: "token bucket", rate: 60, period: HOUR, capacity: 60 },
  // A reminder belongs to the number, even across changes of film or assignment.
  textHint: { kind: "token bucket", rate: 1, period: HOUR, capacity: 1 },
  // Jobs a family asks him to learn, from one group of callers. Each one is paid for on Hedra. One
  // a day, so no one home can use up the day's number of jobs (HEDRA_MADE_PER_DAY) for everybody.
  madeJob: { kind: "fixed window", rate: 1, period: DAY },
  // Failure reports to Sentry from the backend, so an outage can't flood it.
  report: { kind: "token bucket", rate: 20, period: HOUR, capacity: 10 },
  // Sentences he asks AssemblyAI's LLM Gateway about, from one group of callers each minute and each
  // day, and from everybody together. Each one is paid for. Past any limit he goes by his word lists.
  hearing: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 20 },
  hearingCaller: { kind: "fixed window", rate: 300, period: DAY },
  hearingAll: { kind: "fixed window", rate: 3000, period: DAY },
});
