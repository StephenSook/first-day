import { ApiError } from "@photon-ai/api";
import { Photon } from "@photon-ai/api/2026-07-01";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
} from "./_generated/server";
import { callerGroup } from "./caller";
import { limiter } from "./limits";
import { handleKey, normalizeHandle } from "./photonText";

declare const process: { env: Record<string, string | undefined> };

const SEATS = 20;
const HALF_HOUR = 30 * 60_000;
const BUSY = "Texting is busy. Please try again later.";

export function photonApi() {
  const apiKey = process.env.PHOTON_API_KEY;
  const projectId = process.env.PHOTON_PROJECT_ID;
  if (!apiKey || !projectId) return null;
  const client = new Photon({ headers: { Authorization: `Bearer ${apiKey}` }, telemetry: false });
  return { client, projectId };
}

export function textingOn() {
  const env = process.env;
  return (
    env.FD_TEXTING === "1" &&
    !!env.PHOTON_API_KEY &&
    !!env.PHOTON_PROJECT_ID &&
    !!env.PHOTON_WEBHOOK_SECRET &&
    !!env.FD_PHOTON_HMAC_KEY
  );
}

export const status = query({
  args: {},
  returns: v.object({ on: v.boolean() }),
  handler: () => ({ on: textingOn() }),
});

const seatFor = (ctx: MutationCtx, key: string) =>
  ctx.db
    .query("photonSeats")
    .withIndex("by_handle", (q) => q.eq("handleKey", key))
    .unique();

/** Reserve before calling Photon so simultaneous asks count toward the same cap. */
export const claim = internalMutation({
  args: { token: v.string(), filmKey: v.string(), handleKey: v.string() },
  returns: v.object({ seatId: v.id("photonSeats"), assignmentId: v.string() }),
  handler: async (ctx, { token, filmKey, handleKey }) => {
    const visit = await ctx.db
      .query("visits")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (visit?.filmKey !== filmKey || visit.phase !== "done")
      throw new ConvexError("Finish this visit before asking for the film.");
    const caller = await limiter.limit(ctx, "textCaller", { key: await callerGroup(ctx) });
    if (!caller.ok || !(await limiter.limit(ctx, "textAll")).ok) throw new ConvexError(BUSY);

    // At capacity, give the same refusal even if this number already has a seat.
    const now = Date.now();
    const active = await ctx.db
      .query("photonSeats")
      .withIndex("by_expiry", (q) => q.gt("expiresAt", now))
      .take(SEATS);
    if (active.length >= SEATS) throw new ConvexError(BUSY);
    // Anyone can type a number. A repeat ask cannot change a live film or extend its life, and
    // another visit gets the same refusal as a full line: otherwise someone could type a
    // stranger's number first and have the stranger's text bring back their film.
    const seat = await seatFor(ctx, handleKey);
    if (seat && seat.expiresAt > now) {
      if (seat.filmKey !== filmKey) throw new ConvexError(BUSY);
      return { seatId: seat._id, assignmentId: seat.assignmentId };
    }
    // The old film has expired. Transfer its assignment without queuing a release.
    if (seat) {
      await ctx.db.delete("photonSeats", seat._id);
      await limiter.reset(ctx, "textReply", { key: seat._id });
    }
    const assignmentId = seat?.assignmentId ?? "";
    const seatId = await ctx.db.insert("photonSeats", {
      handleKey,
      filmKey,
      assignmentId,
      expiresAt: now + HALF_HOUR,
    });
    return { seatId, assignmentId };
  },
});

/** An erase or STOP can arrive while Photon is answering. Release a late answer too. */
export const settle = internalMutation({
  args: { seatId: v.id("photonSeats"), assignmentId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { seatId, assignmentId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (!seat || seat.expiresAt <= Date.now()) {
      if (assignmentId)
        await ctx.scheduler.runAfter(0, internal.photonSeats.release, { assignmentId });
      return false;
    }
    if (seat.assignmentId) return seat.assignmentId === assignmentId;
    await ctx.db.patch("photonSeats", seatId, { assignmentId });
    return true;
  },
});

/** Drop a refused claim or a seat Photon already released, unless another ask settled it. */
export const drop = internalMutation({
  args: { seatId: v.id("photonSeats"), assignmentId: v.string() },
  returns: v.null(),
  handler: async (ctx, { seatId, assignmentId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat?.assignmentId === assignmentId) {
      await ctx.db.delete("photonSeats", seatId);
      await limiter.reset(ctx, "textReply", { key: seatId });
    }
    return null;
  },
});

type Claim = { seatId: Id<"photonSeats">; assignmentId: string };
type Api = NonNullable<ReturnType<typeof photonApi>>;

async function assignment(api: Api, claim: Claim, handle: string) {
  const assignments = api.client.projects.platforms.imessage.assignments;
  const path = { projectId: api.projectId };
  if (claim.assignmentId)
    return assignments.get({ path: { ...path, assignmentId: claim.assignmentId } });
  try {
    return await assignments.create({
      path,
      body: { handle },
      headers: { idempotencyKey: claim.seatId },
    });
  } catch (error) {
    // A lost answer can leave an assignment at Photon. Only reuse an exact match.
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const page = await assignments.list({ path, query: { pageSize: 100 } });
    const found = page.assignments.find(
      (a) => !a.releasedAt && normalizeHandle(a.handle) === handle,
    );
    if (!found) throw error;
    return found;
  }
}

/** Only the create call sends the number to Photon. The browser gets the shared line. */
export const optIn = action({
  args: { token: v.string(), filmKey: v.string(), number: v.string() },
  returns: v.string(),
  handler: async (ctx, { token, filmKey, number }): Promise<string> => {
    const secret = process.env.FD_PHOTON_HMAC_KEY;
    const api = photonApi();
    if (!textingOn() || !secret || !api) throw new ConvexError("Texting is off just now.");
    const handle = normalizeHandle(number);
    if (!handle) throw new ConvexError("Please enter a phone number.");
    const claim: Claim = await ctx.runMutation(internal.photonSeats.claim, {
      token,
      filmKey,
      handleKey: await handleKey(handle, secret),
    });
    const seatId = claim.seatId;
    try {
      const seat = await assignment(api, claim, handle);
      if (seat.releasedAt) {
        await ctx.runMutation(internal.photonSeats.drop, claim);
        throw new ConvexError(BUSY);
      }
      const line = normalizeHandle(seat.assignedPhoneNumber);
      if (!seat.id || !line || line === handle || normalizeHandle(seat.handle) !== handle)
        throw new ConvexError(BUSY);
      if (await ctx.runMutation(internal.photonSeats.settle, { seatId, assignmentId: seat.id }))
        return line;
    } catch (error) {
      // A refusal made no assignment. Keep an uncertain claim for an idempotent retry.
      if (
        error instanceof ApiError &&
        (claim.assignmentId ? error.status === 404 : error.status >= 400 && error.status < 500)
      )
        await ctx.runMutation(internal.photonSeats.drop, claim);
    }
    throw new ConvexError(BUSY);
  },
});

export async function removeSeat(ctx: MutationCtx, seat: Doc<"photonSeats">) {
  await ctx.db.delete("photonSeats", seat._id);
  await limiter.reset(ctx, "textReply", { key: seat._id });
  await ctx.scheduler.runAfter(
    0,
    internal.photonSeats.release,
    seat.assignmentId ? { assignmentId: seat.assignmentId } : { handleKey: seat.handleKey },
  );
}

/** Reserve one reply for the seat. STOP also works while texting is off. */
export const receive = internalMutation({
  args: { handleKey: v.string(), stop: v.boolean(), sentAt: v.optional(v.number()) },
  returns: v.union(v.null(), v.object({ seatId: v.id("photonSeats"), filmKey: v.string() })),
  handler: async (ctx, { handleKey, stop, sentAt }) => {
    const seat = await seatFor(ctx, handleKey);
    if (!seat) return null;
    if (stop) {
      await removeSeat(ctx, seat);
      return null;
    }
    if (!textingOn() || !seat.assignmentId || seat.expiresAt <= Date.now()) return null;
    // A delayed delivery from an earlier visit cannot collect a new film.
    if (sentAt !== undefined && sentAt < seat.expiresAt - HALF_HOUR) return null;
    if (!(await limiter.limit(ctx, "textReply", { key: seat._id })).ok) return null;
    return { seatId: seat._id, filmKey: seat.filmKey };
  },
});

export const finish = internalMutation({
  args: { seatId: v.id("photonSeats"), sent: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { seatId, sent }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat && sent) await removeSeat(ctx, seat);
    else if (seat) await limiter.reset(ctx, "textReply", { key: seatId });
    return null;
  },
});

/** A queued release may run after a new visit has claimed the same assignment. */
export const inUse = internalQuery({
  args: { assignmentId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { assignmentId }) => {
    const seat = await ctx.db
      .query("photonSeats")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", assignmentId))
      .first();
    return seat !== null;
  },
});

/** If the create answer was lost, find its id without passing the phone number to a job. */
async function findAssignment(api: Api, key: string) {
  const secret = process.env.FD_PHOTON_HMAC_KEY;
  if (!secret) throw new Error("Missing texting key.");
  const page = await api.client.projects.platforms.imessage.assignments.list({
    path: { projectId: api.projectId },
    query: { pageSize: 100 },
  });
  for (const seat of page.assignments) {
    const handle = normalizeHandle(seat.handle);
    if (!seat.releasedAt && handle && (await handleKey(handle, secret)) === key) return seat.id;
  }
}

export const release = internalAction({
  args: {
    assignmentId: v.optional(v.string()),
    handleKey: v.optional(v.string()),
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const attempt = args.attempt ?? 0;
    const api = photonApi();
    if (api) {
      try {
        const assignmentId = args.assignmentId ?? (await findAssignment(api, args.handleKey!));
        if (!assignmentId || (await ctx.runQuery(internal.photonSeats.inUse, { assignmentId })))
          return null;
        await api.client.projects.platforms.imessage.assignments.release({
          path: { projectId: api.projectId, assignmentId },
        });
        return null;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
      }
    }
    if (attempt < 3)
      await ctx.scheduler.runAfter(10 * 60_000, internal.photonSeats.release, {
        ...args,
        attempt: attempt + 1,
      });
    return null;
  },
});

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const due = await ctx.db
      .query("photonSeats")
      .withIndex("by_expiry", (q) => q.lte("expiresAt", Date.now()))
      .take(SEATS);
    for (const seat of due) await removeSeat(ctx, seat);
    return null;
  },
});
