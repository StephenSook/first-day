import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { garden } from "../jobs/garden";
import { callerGroup } from "./caller";
import { limiter } from "./limits";
import { forgetOwnedBy, sweepMade } from "./work";
import { canPlay, jobOf } from "./workStore";
import { landsOn, tidy } from "./listen";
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

async function wasErased(ctx: QueryCtx, key: string) {
  const hash = await hashOf(key);
  const found = await ctx.db
    .query("erased")
    .withIndex("by_key", (q) => q.eq("key", hash))
    .first();
  return found !== null;
}
/** Visits nobody has opened for this long are erased. */
export const KEEP_DAYS = 30;
/** He asks "which bit do I change?" once. After that he works it out from whatever he is told. */
const ASIDES_BEFORE_HE_WORKS_IT_OUT = 1;
/** He writes at most two notes a step, so this is never reached. It keeps the read bounded. */
const MAX_NOTES = 40;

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

/**
 * The browser makes both keys, so the first correction needs no round trip before it. Whichever
 * screen starts the visit picks the job. Calls without one are from before there was a choice.
 */
export async function openVisit(
  ctx: MutationCtx,
  keys: { token: string; filmKey: string },
  job = garden.slug,
) {
  if (!(await canPlay(ctx, job))) throw new ConvexError("He doesn't know that job.");
  const found = await findVisit(ctx, keys.token);
  if (found) return found;
  if (!KEY.test(keys.token) || !KEY.test(keys.filmKey) || keys.token === keys.filmKey) {
    throw new ConvexError("This visit link is not complete.");
  }
  if ((await wasErased(ctx, keys.token)) || (await wasErased(ctx, keys.filmKey))) {
    throw new ConvexError(ERASED);
  }
  const taken = await ctx.db
    .query("visits")
    .withIndex("by_film", (q) => q.eq("filmKey", keys.filmKey))
    .first();
  if (taken) throw new ConvexError("This visit link is not complete.");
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

/** Somebody tells him what he is doing wrong. He writes it down either way. */
export const tell = mutation({
  args: {
    token: v.string(),
    filmKey: v.string(),
    step: v.number(),
    /** How many asides the screen had shown. It says which question the sentence answers. */
    asides: v.number(),
    words: v.string(),
    how,
    job: jobArg,
  },
  returns: v.null(),
  handler: async (ctx, { token, filmKey, step, asides, words, how, job }) => {
    if (job !== undefined && !(await canPlay(ctx, job)))
      throw new ConvexError("He doesn't know that job.");
    const said = tidy(words);
    if (!said) return null;
    const visit = await openVisit(ctx, { token, filmKey }, job);
    // Two screens can answer at once. The first one counts and the second changes nothing.
    if (visit.phase !== "wrong" || visit.step !== step || visit.asides !== asides) return null;
    await limiter.limit(ctx, "tellHim", { key: visit._id, throws: true });
    const steps = (await jobOf(ctx, visit.job)).steps;
    const acted = visit.asides >= ASIDES_BEFORE_HE_WORKS_IT_OUT || landsOn(steps[step], said);
    await ctx.db.insert("notes", { visitId: visit._id, step, words: said, how, acted });
    await ctx.db.patch("visits", visit._id, {
      ...(acted ? { phase: "right" as const, asides: 0 } : { asides: visit.asides + 1 }),
      touchedAt: Date.now(),
    });
    return null;
  },
});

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
    const notes = (await notesOf(ctx, visit)).map(noteView);
    return { job: (await jobOf(ctx, visit.job)).slug, teacher: visit.teacher, notes };
  },
});

async function eraseVisit(ctx: MutationCtx, visit: Doc<"visits">) {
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
  // A job they asked him to learn goes with the visit that asked for it.
  await forgetOwnedBy(ctx, visit.token);
}

/** Erases the visit, the notebook, the film and the card straight away. */
export const erase = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const visit = await findVisit(ctx, token);
    if (visit) await eraseVisit(ctx, visit);
    // A job can be asked for before the visit starts.
    else if (KEY.test(token)) await forgetOwnedBy(ctx, token);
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
    for (const visit of old) await eraseVisit(ctx, visit);
    const stale = await ctx.db
      .query("erased")
      .withIndex("by_at", (q) => q.lt("at", Date.now() - REFUSE_DAYS * DAY))
      .take(50);
    for (const row of stale) await ctx.db.delete("erased", row._id);
    const moreMade = await sweepMade(ctx, KEEP_DAYS);
    if (old.length === 50 || stale.length === 50 || moreMade)
      await ctx.scheduler.runAfter(0, internal.visits.sweep, {});
    return old.length;
  },
});
