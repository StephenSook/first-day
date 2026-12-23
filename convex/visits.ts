import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { garden } from "../jobs/garden";
import type { Step } from "../jobs/types";
import { callerGroup } from "./caller";
import { limiter } from "./limits";
import { reportFailure } from "./report";
import { forgetOwnedBy, releaseOwnedBy } from "./work";
import { canPlay, jobOf, wasErased } from "./workStore";
import { hearingRequest, landsOn, tidy, verdictOf } from "./listen";
import { ERASED } from "./text";
import { removeSeat } from "./texting/photonSeats";
import { how, phase } from "./schema";

const KEY = /^[A-Za-z0-9_-]{22,64}$/;
const DAY = 24 * 60 * 60 * 1000;
/** How long the keys of an erased visit stay refused. A tab can sit open far longer than a visit. */
export const REFUSE_DAYS = 400;

/** A one-way SHA-256 of a key, in hex. What is kept of an erased visit's keys. */
async function hashOf(key: string) {
  const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(sum), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Visits nobody has opened for this long are erased. */
export const KEEP_DAYS = 30;
/** He asks "which bit do I change?" once. After that he works it out from whatever he is told. */
const ASIDES_BEFORE_HE_WORKS_IT_OUT = 1;
/** He writes at most two notes a step, so this is never reached. It keeps the read bounded. */
const MAX_NOTES = 40;

// The browser's type check reads this file through the generated API and has no Node types.
declare const process: { env: Record<string, string | undefined> };
const GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";
/** How long he waits for the gateway before he goes by his word lists. */
const HEARING_MS = 2500;

const findVisit = (ctx: QueryCtx, token: string) =>
  ctx.db
    .query("visits")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();

const notesOf = (ctx: QueryCtx, visit: Doc<"visits">) =>
  ctx.db
    .query("notes")
    .withIndex("by_visit", (q) => q.eq("visitId", visit._id))
    .take(MAX_NOTES);

/** The job to start, for the call that starts the visit. A visit keeps its job to the end. */
export const jobArg = v.optional(v.string());

/** Why a new visit can't start under these keys, or null if it can. It writes nothing. */
async function refusedKeys(ctx: QueryCtx, keys: { token: string; filmKey: string }) {
  if (!KEY.test(keys.token) || !KEY.test(keys.filmKey) || keys.token === keys.filmKey) {
    return "This visit link is not complete.";
  }
  if ((await wasErased(ctx, keys.token)) || (await wasErased(ctx, keys.filmKey))) return ERASED;
  const taken = await ctx.db
    .query("visits")
    .withIndex("by_film", (q) => q.eq("filmKey", keys.filmKey))
    .first();
  return taken ? "This visit link is not complete." : null;
}

/**
 * The browser makes both keys, so the first correction needs no round trip before it. Whichever
 * screen starts the visit picks the job. Calls without one are from before there was a choice.
 */
export async function openVisit(
  ctx: MutationCtx,
  keys: { token: string; filmKey: string },
  job = garden.slug,
) {
  if (!(await canPlay(ctx, job, keys.token))) throw new ConvexError("He doesn't know that job.");
  const found = await findVisit(ctx, keys.token);
  if (found) return found;
  const refused = await refusedKeys(ctx, keys);
  if (refused) throw new ConvexError(refused);
  await limiter.limit(ctx, "newVisit", { key: await callerGroup(ctx), throws: true });
  await limiter.limit(ctx, "newVisitAll", { throws: true });
  const id = await ctx.db.insert("visits", {
    ...keys,
    job,
    step: 0,
    phase: "wrong",
    asides: 0,
    touchedAt: Date.now(),
  });
  return (await ctx.db.get("visits", id))!;
}

const noteShape = v.object({ step: v.number(), words: v.string(), how, acted: v.boolean() });
const noteView = ({ step, words, how, acted }: Doc<"notes">) => ({ step, words, how, acted });

/** The live moment, for every screen in the room. Null until somebody first speaks to him. */
export const get = query({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      job: v.string(),
      step: v.number(),
      phase,
      asides: v.number(),
      teacher: v.optional(v.string()),
      notes: v.array(noteShape),
    }),
  ),
  handler: async (ctx, { token }) => {
    const visit = await findVisit(ctx, token);
    if (!visit) return null;
    const { step, phase, asides, teacher } = visit;
    const notes = (await notesOf(ctx, visit)).map(noteView);
    return { job: (await jobOf(ctx, visit.job)).slug, step, phase, asides, teacher, notes };
  },
});

/** Whether a visit held by these keys was erased, so a screen holding them starts over. */
export const erased = query({
  args: { token: v.string(), filmKey: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { token, filmKey }) => {
    // The same keys `openVisit` refuses: either one of an erased visit.
    for (const key of [token, filmKey])
      if (key !== undefined && KEY.test(key) && (await wasErased(ctx, key))) return true;
    return false;
  },
});

/** Opens the visit without saying anything, so a second screen has something to join. */
export const open = mutation({
  args: { token: v.string(), filmKey: v.string(), job: jobArg },
  returns: v.null(),
  handler: async (ctx, { job, ...keys }) => {
    await openVisit(ctx, keys, job);
    return null;
  },
});

const sentence = {
  token: v.string(),
  filmKey: v.string(),
  step: v.number(),
  /** How many asides the screen had shown. It says which question the sentence answers. */
  asides: v.number(),
  words: v.string(),
  how,
  job: jobArg,
};
type Sentence = Infer<ReturnType<typeof v.object<typeof sentence>>>;
type Where = { token: string; filmKey: string; job?: string; step: number; asides: number };

/**
 * Writes the sentence in his notebook. He fixes the step if `acts` says it corrects him, and asks
 * which bit to change if not. Null when there was nothing to write or the visit had moved on.
 */
async function write(
  ctx: MutationCtx,
  { token, filmKey, step, asides, words, how, job }: Sentence,
  acts: (step: Step, said: string) => boolean,
) {
  if (job !== undefined && !(await canPlay(ctx, job, token)))
    throw new ConvexError("He doesn't know that job.");
  const said = tidy(words);
  if (!said) return null;
  const visit = await openVisit(ctx, { token, filmKey }, job);
  // Two screens can answer at once. The first one counts and the second changes nothing. A
  // screen still on another job is answering a question this visit no longer asks.
  if (job !== undefined && visit.job !== job) return null;
  if (visit.phase !== "wrong" || visit.step !== step || visit.asides !== asides) return null;
  await limiter.limit(ctx, "tellHim", { key: visit._id, throws: true });
  const steps = (await jobOf(ctx, visit.job)).steps;
  const acted = visit.asides >= ASIDES_BEFORE_HE_WORKS_IT_OUT || acts(steps[step], said);
  await ctx.db.insert("notes", { visitId: visit._id, step, words: said, how, acted });
  await ctx.db.patch("visits", visit._id, {
    ...(acted ? { phase: "right" as const, asides: 0 } : { asides: visit.asides + 1 }),
    touchedAt: Date.now(),
  });
  return acted ? ("acted" as const) : ("asked" as const);
}

/** Somebody tells him what he is doing wrong. He writes it down either way. */
export const tell = mutation({
  args: sentence,
  returns: v.null(),
  handler: async (ctx, said) => {
    await write(ctx, said, landsOn);
    return null;
  },
});

/** The step a sentence is about and the job it belongs to, or null once the visit has moved on. */
async function stepNow(ctx: QueryCtx, { token, filmKey, job, step, asides }: Where) {
  const visit = await findVisit(ctx, token);
  // `write` refuses keys a new visit can't start under, so there is nothing to ask about.
  if (!visit && (await refusedKeys(ctx, { token, filmKey }))) return null;
  const now = visit ?? { job: job ?? garden.slug, phase: "wrong", step: 0, asides: 0 };
  if (now.phase !== "wrong" || now.step !== step || now.asides !== asides) return null;
  if (job !== undefined && !(await canPlay(ctx, job, token))) return null;
  const { task, steps } = await jobOf(ctx, now.job);
  return steps[step] ? { job: now.job, task, step: steps[step], asides } : null;
}

/** What became of a sentence `hear` was given. "waits" means it stays in the box, unwritten. */
const outcome = v.union(v.null(), v.literal("acted"), v.literal("asked"), v.literal("waits"));

/**
 * Like `tell`, for a sentence his word lists may have wrong. He asks AssemblyAI's LLM Gateway
 * whether it corrects him before he writes it down, and goes by his word lists if it can't say in
 * time. With `overheard`, nobody pressed anything: the microphone heard it, and he writes it down
 * only if it corrects him, so talk about other things stays out of his notebook.
 */
export const hear = action({
  args: { ...sentence, overheard: v.optional(v.boolean()) },
  returns: outcome,
  handler: async (ctx, { overheard = false, ...said }): Promise<Infer<typeof outcome>> => {
    const words = tidy(said.words);
    const group = await callerGroup(ctx);
    const now = words
      ? await ctx.runMutation(internal.visits.askable, { ...said, overheard, group })
      : null;
    const verdict = now?.ask ? await askGateway(ctx, now.task, now.step, words) : undefined;
    return await ctx.runMutation(internal.visits.heard, {
      ...said,
      overheard,
      verdict,
      askedJob: now?.job,
    });
  },
});

/**
 * For `hear`: the step a sentence is about, and whether to ask the gateway about it. Each question
 * is paid for, so it counts against the hearing limits here, before it goes out. Past any of them
 * he goes by his word lists.
 */
export const askable = internalMutation({
  args: { ...sentence, overheard: v.boolean(), group: v.string() },
  handler: async (ctx, { overheard, group, ...said }) => {
    const now = await stepNow(ctx, said);
    if (!now) return null;
    // Once he has asked which bit, anything written moves him on, so there is nothing to ask.
    const wanted =
      overheard ||
      (now.asides < ASIDES_BEFORE_HE_WORKS_IT_OUT && !landsOn(now.step, tidy(said.words)));
    const ask =
      wanted &&
      !!process.env.ASSEMBLYAI_API_KEY?.trim() &&
      (await limiter.limit(ctx, "hearing", { key: group })).ok &&
      (await limiter.limit(ctx, "hearingCaller", { key: group })).ok &&
      (await limiter.limit(ctx, "hearingAll")).ok;
    return { job: now.job, task: now.task, step: now.step, ask };
  },
});

/** For `hear`: writes the sentence, with the gateway's verdict if it gave one. */
export const heard = internalMutation({
  args: {
    ...sentence,
    overheard: v.boolean(),
    verdict: v.optional(v.boolean()),
    askedJob: v.optional(v.string()),
  },
  returns: outcome,
  handler: async (ctx, { overheard, verdict, askedJob, ...said }) => {
    const now = await stepNow(ctx, said);
    // A screen can start another job while the gateway thinks. Its verdict was about this one.
    const sure = now?.job === askedJob ? verdict : undefined;
    if (overheard && now && !(sure ?? landsOn(now.step, tidy(said.words)))) return "waits";
    return await write(ctx, said, (step, words) => sure === true || landsOn(step, words));
  },
});

/** Asks AssemblyAI's LLM Gateway whether the sentence corrects him: undefined if it can't say. */
async function askGateway(ctx: ActionCtx, task: string, step: Step, words: string) {
  const key = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (!key) return undefined;
  try {
    const answer = await fetch(GATEWAY, {
      method: "POST",
      signal: AbortSignal.timeout(HEARING_MS),
      headers: { Authorization: key, "Content-Type": "application/json" },
      redirect: "error",
      body: JSON.stringify(hearingRequest(task, step, words)),
    });
    if (!answer.ok) {
      await reportFailure(ctx, "assemblyai gateway", answer.status);
      return undefined;
    }
    const verdict = verdictOf(await answer.json());
    if (verdict === undefined) await reportFailure(ctx, "assemblyai reply");
    return verdict;
  } catch {
    await reportFailure(ctx, "assemblyai gateway");
    return undefined;
  }
}

/** Moves on without a correction. Nobody has to know the answer. */
export const letHim = mutation({
  args: { token: v.string(), filmKey: v.string(), step: v.number(), job: jobArg },
  returns: v.null(),
  handler: async (ctx, { token, filmKey, step, job }) => {
    const visit = await openVisit(ctx, { token, filmKey }, job);
    if (visit.phase !== "wrong" || visit.step !== step) return null;
    await ctx.db.patch("visits", visit._id, { phase: "right", asides: 0, touchedAt: Date.now() });
    return null;
  },
});

/** The clip of him getting it right has finished. Safe to call from every screen. */
export const next = mutation({
  args: { token: v.string(), step: v.number() },
  returns: v.null(),
  handler: async (ctx, { token, step }) => {
    const visit = await findVisit(ctx, token);
    if (!visit || visit.phase !== "right" || visit.step !== step) return null;
    const last = step + 1 >= (await jobOf(ctx, visit.job)).steps.length;
    await ctx.db.patch("visits", visit._id, {
      ...(last ? { phase: "done" as const } : { phase: "wrong" as const, step: step + 1 }),
      touchedAt: Date.now(),
    });
    return null;
  },
});

/** Puts a name on the card. */
export const sign = mutation({
  args: { token: v.string(), teacher: v.string() },
  returns: v.null(),
  handler: async (ctx, { token, teacher }) => {
    const visit = await findVisit(ctx, token);
    if (!visit) return null;
    const name = tidy(teacher).slice(0, 40).trim();
    await ctx.db.patch("visits", visit._id, {
      teacher: name || undefined,
      touchedAt: Date.now(),
    });
    return null;
  },
});

/** The finished film and card, for anyone they send the link to. */
export const film = query({
  args: { filmKey: v.string() },
  returns: v.union(
    v.null(),
    v.object({ job: v.string(), teacher: v.optional(v.string()), notes: v.array(noteShape) }),
  ),
  handler: async (ctx, { filmKey }) => {
    const visit = await ctx.db
      .query("visits")
      .withIndex("by_film", (q) => q.eq("filmKey", filmKey))
      .unique();
    if (visit?.phase !== "done") return null;
    // The film and card show one line a step: the one that put him right, or else the last one
    // said. The link carries only those, never the room's other sentences.
    const all = (await notesOf(ctx, visit)).map(noteView);
    const steps = [...new Set(all.map((note) => note.step))];
    const notes = steps.map(
      (step) =>
        all.find((note) => note.step === step && note.acted) ??
        all.findLast((note) => note.step === step)!,
    );
    return { job: (await jobOf(ctx, visit.job)).slug, teacher: visit.teacher, notes };
  },
});

/** Erases a visit. `ranOut` says nobody asked: it was only quiet for KEEP_DAYS. */
async function eraseVisit(ctx: MutationCtx, visit: Doc<"visits">, ranOut = false) {
  const seats = await ctx.db
    .query("photonSeats")
    .withIndex("by_film", (q) => q.eq("filmKey", visit.filmKey))
    .collect();
  for (const seat of seats) await removeSeat(ctx, seat);
  const notes = await ctx.db
    .query("notes")
    .withIndex("by_visit", (q) => q.eq("visitId", visit._id))
    .collect();
  for (const note of notes) await ctx.db.delete("notes", note._id);
  await ctx.db.delete("visits", visit._id);
  // Its per-visit counters go too, so nothing keyed by it is left.
  await limiter.reset(ctx, "tellHim", { key: visit._id });
  await limiter.reset(ctx, "listen", { key: visit._id });
  const at = Date.now();
  for (const key of [visit.token, visit.filmKey])
    await ctx.db.insert("erased", { key: await hashOf(key), at });
  // A job they asked him to learn goes with the visit that asked for it. A visit that only ran
  // out of time leaves it to another visit still playing it, and the last one takes it along.
  if (ranOut) await releaseOwnedBy(ctx, visit.token);
  else await forgetOwnedBy(ctx, visit.token);
}

/** Erases the visit, the notebook, the film and the card straight away. */
export const erase = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const visit = await findVisit(ctx, token);
    if (visit) await eraseVisit(ctx, visit);
    // A job can be asked for before the visit starts. Its key is done with too. A key that
    // asked for nothing writes nothing, so made-up keys cannot fill the table.
    else if (KEY.test(token) && (await forgetOwnedBy(ctx, token))) {
      if (!(await wasErased(ctx, token)))
        await ctx.db.insert("erased", { key: await hashOf(token), at: Date.now() });
    }
    return null;
  },
});

/**
 * Runs every night. Erases visits nobody has touched for KEEP_DAYS, and lets go of erased keys
 * after REFUSE_DAYS, 50 of each at a time. Returns how many visits it erased.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("visits")
      .withIndex("by_touched", (q) => q.lt("touchedAt", Date.now() - KEEP_DAYS * DAY))
      .take(50);
    for (const visit of old) await eraseVisit(ctx, visit, true);
    const stale = await ctx.db
      .query("erased")
      .withIndex("by_at", (q) => q.lt("at", Date.now() - REFUSE_DAYS * DAY))
      .take(50);
    for (const row of stale) await ctx.db.delete("erased", row._id);
    if (old.length === 50 || stale.length === 50)
      await ctx.scheduler.runAfter(0, internal.visits.sweep, {});
    return old.length;
  },
});
