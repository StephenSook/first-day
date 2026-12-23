import { ApiError } from "@photon-ai/api";
import { Photon } from "@photon-ai/api/2026-07-01";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import { callerGroup } from "../caller";
import { limiter } from "../limits";
import { reportFailure } from "../report";

/** A phone number in international form. US numbers may be written without +1. */
export function normalizeHandle(raw: string): string | null {
  const s = raw.trim();
  if (s.length > 254) return null;
  const compact = s.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  if (/^[2-9]\d{9}$/.test(compact)) return `+1${compact}`;
  if (/^1[2-9]\d{9}$/.test(compact)) return `+${compact}`;
  return null;
}

/** The same number finds its seats without keeping the number. */
export async function handleKey(handle: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(handle));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function messageTime(createdAt: unknown, timestamp: string | null) {
  const sent = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  if (Number.isFinite(sent)) return sent;
  if (!timestamp || !/^\d+$/.test(timestamp)) return undefined;
  const signed = Number(timestamp) * 1000;
  return Number.isSafeInteger(signed) ? signed : undefined;
}

declare const process: { env: Record<string, string | undefined> };

const SEATS = 20;
const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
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

const PER_NUMBER = 3;
const RETRY = 10 * 60_000;
// Photon sends only while the line is held, so a sent seat keeps it at least this long.
const LINGER = 2 * 60_000;
// Photon's clock and ours can differ by a few seconds.
const SKEW = 5_000;
type Seat = Doc<"photonSeats">;
type Api = NonNullable<ReturnType<typeof photonApi>>;

const seatsFor = (ctx: MutationCtx, key: string) =>
  ctx.db
    .query("photonSeats")
    .withIndex("by_handle", (q) => q.eq("handleKey", key))
    .collect();

const pending = (ctx: MutationCtx, key: string) =>
  ctx.db
    .query("photonReleases")
    .withIndex("by_handle", (q) => q.eq("handleKey", key))
    .unique();

const boundAt = (seat: Seat) => seat.boundAt ?? seat.expiresAt - HALF_HOUR;

/** Draw in the action. The mutation picks a free code when it checks the seat cap. */
function freshCodes() {
  const codes = new Set<string>();
  const draw = new Uint16Array(1);
  // Sent seats keep their codes for a while too, so draw a few spares.
  for (let i = 0; i < 32 && codes.size < 8; i++) {
    crypto.getRandomValues(draw);
    // Six complete sets of 10000 fit in a 16-bit draw.
    if (draw[0] < 60000) codes.add(String(draw[0] % 10000).padStart(4, "0"));
  }
  return [...codes];
}

const claimShape = v.object({
  seatId: v.id("photonSeats"),
  assignmentId: v.string(),
  code: v.string(),
  repeat: v.boolean(),
  // A repeat ask keeps its first code, so this says how long that code has left.
  minutes: v.number(),
});

export const claim = internalMutation({
  args: {
    token: v.string(),
    filmKey: v.string(),
    handleKey: v.string(),
    caller: v.string(),
    codes: v.array(v.string()),
  },
  returns: claimShape,
  handler: async (ctx, { token, filmKey, handleKey, caller, codes }) => {
    const visit = await ctx.db
      .query("visits")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (visit?.filmKey !== filmKey || visit.phase !== "done")
      throw new ConvexError("Finish this visit before asking for the film.");
    if (
      !(await limiter.limit(ctx, "textCaller", { key: caller })).ok ||
      !(await limiter.limit(ctx, "textAll")).ok ||
      (await pending(ctx, handleKey))
    )
      throw new ConvexError(BUSY);

    const now = Date.now();
    const seats = await seatsFor(ctx, handleKey);
    const live = seats.filter((s) => s.expiresAt > now);
    // A seat whose film went out only holds the line now; it is no longer an open ask.
    const open = live.filter((s) => !s.sent);
    // A create is still in progress. Only one action can bind the line.
    if (seats.some((s) => !s.assignmentId)) throw new ConvexError(BUSY);
    // The screen counts down in whole minutes, so a code with under a minute left is not offered
    // again. It is retired below, and the screen shows the new code in its place: two open codes
    // for one film could send it twice, or answer a thank-you after the film went out.
    const same = open.find((s) => s.filmKey === filmKey && s.expiresAt - now >= MINUTE);
    const retiring = same ? [] : open.filter((s) => s.filmKey === filmKey);
    const code = same?.code ?? codes.find((c) => !live.some((s) => s.code === c));
    if (!code) throw new ConvexError(BUSY);
    if (same) {
      if (!same.code) await ctx.db.patch("photonSeats", same._id, { code });
      return {
        seatId: same._id,
        assignmentId: same.assignmentId,
        code,
        repeat: true,
        // Round down: the screen must never promise more time than the code has.
        minutes: Math.floor((same.expiresAt - now) / MINUTE),
      };
    }

    const active = await ctx.db
      .query("photonSeats")
      .withIndex("by_expiry", (q) => q.gt("expiresAt", now))
      .take(SEATS);
    if (open.length - retiring.length >= PER_NUMBER || active.length - retiring.length >= SEATS)
      throw new ConvexError(BUSY);
    const assignmentId = seats[0]?.assignmentId ?? "";
    const seatId = await ctx.db.insert("photonSeats", {
      handleKey,
      filmKey,
      assignmentId,
      code,
      boundAt: live.length ? boundAt(live[0]) : now,
      expiresAt: now + HALF_HOUR,
      // The retired seat already confirmed this line for this handle, so a failed lookup now
      // keeps the new seat (and the line) instead of releasing both.
      ...(retiring.some((s) => s.confirmed) ? { confirmed: true } : {}),
    });
    // Transfer a still-held line before retiring old seats in the same transaction.
    for (const seat of seats)
      if (seat.expiresAt <= now || retiring.includes(seat)) await removeSeat(ctx, seat);
    return { seatId, assignmentId, code, repeat: false, minutes: HALF_HOUR / 60_000 };
  },
});

/** Remove the last reference and reserve the number for release in one transaction. */
export async function removeSeat(ctx: MutationCtx, seat: Seat) {
  await ctx.db.delete("photonSeats", seat._id);
  if ((await seatsFor(ctx, seat.handleKey)).length) return;
  const releaseId = await ctx.db.insert("photonReleases", {
    handleKey: seat.handleKey,
    assignmentId: seat.assignmentId || undefined,
    // If STOP raced create, give it time to return its id before searching by handle.
    nextAttempt: Date.now() + (seat.assignmentId ? 0 : RETRY),
    delay: RETRY,
  });
  if (seat.assignmentId)
    await ctx.scheduler.runAfter(0, internal.texting.photonSeats.release, { releaseId });
}

/** Finish or unwind a create. An erase or STOP may have already queued this release. */
export const settle = internalMutation({
  args: {
    seatId: v.id("photonSeats"),
    handleKey: v.string(),
    assignmentId: v.optional(v.string()),
    // An id Photon returned for this number even when the seat can't use it.
    found: v.optional(v.string()),
    refused: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, { seatId, handleKey, assignmentId, found, refused }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat && refused) {
      await ctx.db.delete("photonSeats", seatId);
      return false;
    }
    if (seat && assignmentId && seat.expiresAt > Date.now()) {
      await ctx.db.patch("photonSeats", seatId, {
        assignmentId,
        boundAt: Date.now(),
        confirmed: true,
      });
      return true;
    }
    if (seat) await removeSeat(ctx, seat);
    const job = await pending(ctx, handleKey);
    const id = assignmentId ?? found;
    // Without an id, keep the wait removeSeat set so a slow create can finish first.
    if (job && id) {
      await ctx.db.patch("photonReleases", job._id, { assignmentId: id, nextAttempt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.texting.photonSeats.release, { releaseId: job._id });
    }
    return false;
  },
});

/** A failed GET must not discard a sibling's assignment or cancel a previous successful ask. */
export const confirm = internalMutation({
  args: {
    seatId: v.id("photonSeats"),
    confirmed: v.boolean(),
    gone: v.boolean(),
    repeat: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, { seatId, confirmed, gone, repeat }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (!seat) return false;
    if (gone) {
      for (const held of await seatsFor(ctx, seat.handleKey)) await removeSeat(ctx, held);
      return false;
    }
    if (seat.expiresAt <= Date.now()) {
      await removeSeat(ctx, seat);
      return false;
    }
    if (confirmed) {
      if (!seat.confirmed) await ctx.db.patch("photonSeats", seatId, { confirmed: true });
      return true;
    }
    // A failed GET drops only a seat that no ask has confirmed yet.
    if (!repeat && !seat.confirmed) await removeSeat(ctx, seat);
    return false;
  },
});

/** Both conflict recovery and cleanup search the full list without sending a handle. */
async function findAssignment(api: Api, key: string) {
  const secret = process.env.FD_PHOTON_HMAC_KEY;
  if (!secret) throw new Error("Missing texting key.");
  let pageToken: string | undefined;
  const seen = new Set<string>();
  do {
    const page = await api.client.projects.platforms.imessage.assignments.list({
      path: { projectId: api.projectId },
      query: { pageSize: 100, pageToken },
    });
    for (const row of page.assignments) {
      const handle = normalizeHandle(row.handle);
      if (!row.releasedAt && handle && (await handleKey(handle, secret)) === key) return row;
    }
    pageToken = page.nextPageToken;
    if (pageToken && seen.has(pageToken)) throw new Error("Repeated page token.");
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
  return undefined;
}

type Claim = {
  seatId: Id<"photonSeats">;
  assignmentId: string;
  code: string;
  repeat: boolean;
  minutes: number;
};
type Reply = { line: string; code: string; minutes: number };

/** Only the create call sends the number to Photon. */
export const optIn = action({
  args: { token: v.string(), filmKey: v.string(), number: v.string() },
  returns: v.object({ line: v.string(), code: v.string(), minutes: v.number() }),
  handler: async (ctx, { token, filmKey, number }): Promise<Reply> => {
    const secret = process.env.FD_PHOTON_HMAC_KEY;
    const api = photonApi();
    if (!textingOn() || !secret || !api) throw new ConvexError("Texting is off just now.");
    const handle = normalizeHandle(number);
    if (!handle) throw new ConvexError("Please enter a phone number.");
    const key = await handleKey(handle, secret);
    const { seatId, assignmentId, code, repeat, minutes }: Claim = await ctx.runMutation(
      internal.texting.photonSeats.claim,
      {
        token,
        filmKey,
        handleKey: key,
        caller: await callerGroup(ctx),
        codes: freshCodes(),
      },
    );
    const assignments = api.client.projects.platforms.imessage.assignments;
    const path = { projectId: api.projectId };
    let row;
    let refused = false;
    let gone = false;
    if (assignmentId) {
      try {
        row = await assignments.get({ path: { ...path, assignmentId } });
        gone = !!row.releasedAt;
      } catch (error) {
        gone = error instanceof ApiError && error.status === 404;
        if (!gone)
          await reportFailure(
            ctx,
            "photon lookup",
            error instanceof ApiError ? error.status : undefined,
          );
      }
    } else {
      try {
        row = await assignments.create({
          path,
          body: { handle },
          headers: { idempotencyKey: seatId },
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          // A failed lookup says nothing about whether create made an assignment.
          row = await findAssignment(api, key).catch(async (lookupError) => {
            const status = lookupError instanceof ApiError ? lookupError.status : undefined;
            await reportFailure(ctx, "photon lookup", status);
            return undefined;
          });
        } else {
          // A timeout or rate limit may come after Photon made the assignment, so only a
          // clear refusal skips the release.
          refused =
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500 &&
            ![408, 409, 425, 429].includes(error.status);
          await reportFailure(
            ctx,
            "photon create",
            error instanceof ApiError ? error.status : undefined,
          );
        }
      }
    }
    const line = row && normalizeHandle(row.assignedPhoneNumber);
    const valid = !!(
      row?.id &&
      !row.releasedAt &&
      line &&
      line !== handle &&
      normalizeHandle(row.handle) === handle &&
      (!assignmentId || row.id === assignmentId)
    );
    const confirmed = assignmentId
      ? await ctx.runMutation(internal.texting.photonSeats.confirm, {
          seatId,
          confirmed: valid,
          gone,
          repeat,
        })
      : await ctx.runMutation(internal.texting.photonSeats.settle, {
          seatId,
          handleKey: key,
          assignmentId: valid ? row?.id : undefined,
          found:
            row && !row.releasedAt && normalizeHandle(row.handle) === handle ? row.id : undefined,
          refused,
        });
    if (confirmed && line) return { line, code, minutes };
    throw new ConvexError(BUSY);
  },
});

/** Reserve a film reply before sending. Only the same Photon message may retry it. */
export const receive = internalMutation({
  args: {
    handleKey: v.string(),
    stop: v.boolean(),
    sentAt: v.optional(v.number()),
    messageId: v.optional(v.string()),
    codes: v.optional(v.array(v.string())),
  },
  returns: v.union(
    v.null(),
    v.literal("hint"),
    v.object({ seatId: v.id("photonSeats"), filmKey: v.string(), fresh: v.boolean() }),
  ),
  handler: async (ctx, { handleKey, stop, sentAt, messageId, codes }) => {
    const seats = await seatsFor(ctx, handleKey);
    if (!seats.length || (sentAt !== undefined && sentAt + SKEW < boundAt(seats[0]))) return null;
    if (stop) {
      for (const seat of seats) await removeSeat(ctx, seat);
      return null;
    }
    if (!textingOn() || sentAt === undefined || !messageId) return null;
    const live = seats.filter((s) => s.assignmentId && s.expiresAt > Date.now());
    // A redelivery of the text that sent a film gets nothing new.
    if (live.some((s) => s.sent && s.replyId === messageId)) return null;
    // A sent seat only holds the line, so its code no longer picks anything.
    const open = live.filter((s) => !s.sent);
    if (!open.length) return null;
    // The first code in the text that names a waiting seat picks the film.
    const seat = codes?.map((c) => open.find((s) => s.code === c)).find(Boolean);
    if (!seat) {
      const hint = await limiter.limit(ctx, "textHint", { key: handleKey });
      return hint.ok ? ("hint" as const) : null;
    }
    if (sentAt + SKEW < seat.expiresAt - HALF_HOUR || (seat.replyId && seat.replyId !== messageId))
      return null;
    // Fresh means no earlier delivery of this message may already have reached Photon.
    const fresh = !seat.replyId;
    if (fresh) await ctx.db.patch("photonSeats", seat._id, { replyId: messageId });
    return { seatId: seat._id, filmKey: seat.filmKey, fresh };
  },
});

/** Keep the seat, and so the line, LINGER after the film, then let the sweep release it. */
export const finish = internalMutation({
  args: { seatId: v.id("photonSeats"), messageId: v.string() },
  returns: v.null(),
  handler: async (ctx, { seatId, messageId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (!seat || seat.sent || seat.replyId !== messageId) return null;
    await ctx.db.patch("photonSeats", seatId, {
      sent: true,
      // Long enough for Photon to send, short enough not to hold one of the SEATS for long.
      expiresAt: Date.now() + LINGER,
    });
    return null;
  },
});

/** Photon refused the film for good, so the next text with the code gets a fresh try. */
export const unsend = internalMutation({
  args: { seatId: v.id("photonSeats"), messageId: v.string() },
  returns: v.null(),
  handler: async (ctx, { seatId, messageId }) => {
    const seat = await ctx.db.get("photonSeats", seatId);
    if (seat?.replyId === messageId)
      await ctx.db.patch("photonSeats", seatId, { replyId: undefined });
    return null;
  },
});

const releaseArgs = { releaseId: v.id("photonReleases") };

/** Set the next retry before I/O so even an interrupted action leaves work for the cron. */
export const beginRelease = internalMutation({
  args: releaseArgs,
  returns: v.union(
    v.null(),
    v.object({ handleKey: v.string(), assignmentId: v.optional(v.string()) }),
  ),
  handler: async (ctx, { releaseId }) => {
    const job = await ctx.db.get("photonReleases", releaseId);
    if (!job || job.nextAttempt > Date.now()) return null;
    await ctx.db.patch("photonReleases", releaseId, {
      nextAttempt: Date.now() + job.delay,
      delay: Math.min(job.delay * 2, 24 * 60 * 60_000),
    });
    return { handleKey: job.handleKey, assignmentId: job.assignmentId };
  },
});

/** Once the lookup succeeds, retries must use that id even if the list changes. */
export const rememberAssignment = internalMutation({
  args: { ...releaseArgs, assignmentId: v.string() },
  returns: v.null(),
  handler: async (ctx, { releaseId, assignmentId }) => {
    await ctx.db.patch("photonReleases", releaseId, { assignmentId });
    return null;
  },
});

export const completeRelease = internalMutation({
  args: releaseArgs,
  returns: v.null(),
  handler: async (ctx, { releaseId }) => {
    const job = await ctx.db.get("photonReleases", releaseId);
    if (!job) return null;
    await ctx.db.delete("photonReleases", releaseId);
    // The reminder limit is the last row keyed by the number's hash.
    if (!(await seatsFor(ctx, job.handleKey)).length)
      await limiter.reset(ctx, "textHint", { key: job.handleKey });
    return null;
  },
});

export const release = internalAction({
  args: releaseArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.runMutation(internal.texting.photonSeats.beginRelease, args);
    const api = photonApi();
    if (!job || !api) return null;
    let assignmentId = job.assignmentId;
    if (!assignmentId) {
      try {
        assignmentId = (await findAssignment(api, job.handleKey))?.id;
        if (assignmentId)
          await ctx.runMutation(internal.texting.photonSeats.rememberAssignment, {
            ...args,
            assignmentId,
          });
      } catch (error) {
        // Even a 404 from list does not confirm the assignment is gone.
        await reportFailure(
          ctx,
          "photon lookup",
          error instanceof ApiError ? error.status : undefined,
        );
        return null;
      }
    }
    // A successful full list without a match also confirms there is nothing to release.
    if (assignmentId) {
      try {
        await api.client.projects.platforms.imessage.assignments.release({
          path: { projectId: api.projectId, assignmentId },
        });
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) {
          await reportFailure(
            ctx,
            "photon release",
            error instanceof ApiError ? error.status : undefined,
          );
          return null;
        }
      }
    }
    await ctx.runMutation(internal.texting.photonSeats.completeRelease, args);
    return null;
  },
});

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const retries = await ctx.db
      .query("photonReleases")
      .withIndex("by_due", (q) => q.lte("nextAttempt", now))
      .take(SEATS);
    for (const job of retries)
      await ctx.scheduler.runAfter(0, internal.texting.photonSeats.release, { releaseId: job._id });
    const due = await ctx.db
      .query("photonSeats")
      .withIndex("by_expiry", (q) => q.lte("expiresAt", now))
      .take(SEATS);
    for (const seat of due) await removeSeat(ctx, seat);
    return null;
  },
});
