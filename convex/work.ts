import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Job } from "../jobs/types";
import { callerGroup } from "./caller";
import { capRoom, MAX_TRIES, planFor, POLL_MS, RETRY_MS } from "./hedra";
import type { LookSpec } from "./hedraSpecs";
import { limiter } from "./limits";
import { askFrom, checkMade, MADE_ITEMS, Refused, writerRequest } from "./workSpec";
import { failMade, hashOf, madeOf, madeRow, ownedBy, replaced, wasErased } from "./workStore";
import { ERASED } from "./text";
import { reportFailure } from "./report";

declare const process: { env: Record<string, string | undefined> };

const KEY = /^[A-Za-z0-9_-]{22,64}$/;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";

/**
 * What one made job is held at against the Hedra cap until its own rows are reserved:
 * 11 pictures and 10 clips came to about $2.64 a job (ESTIMATE from the 65 charges in
 * scripts/out/ledger.json), plus the cap's own 25% margin and some room.
 */
export const JOB_HOLD_USD = 3.5;

/** A job still making after this has stalled. It fails, so the family is not left waiting. */
export const STALL_MS = 30 * 60 * 1000;
/** However slowly it moves, a family's job is given up this long after it started. */
export const MAX_MS = 90 * 60 * 1000;
/** How often a family's job is looked at while it is written and drawn (stall). */
export const WATCH_MS = 2 * 60 * 1000;
/** The writer answers within 90 seconds of starting, so a job still writing this long after its
 * write began ends. One whose write never began is given until STALL_MS. */
export const WRITE_MS = 5 * 60 * 1000;
/** A poll notes it is alive every 30 seconds, and a download takes under 2.5 minutes. */
const QUIET_MS = 5 * 60 * 1000;

/**
 * How many made jobs a day. Unset or 0 keeps the door shut, as does a missing key.
 * HEDRA_MADE_PER_DAY_MORE, such as "4 2026-12-28T05:00:00Z 2026-12-30T05:00:00Z", gives another
 * number from the first time until the second, for days when more people try it. One it cannot
 * read changes nothing, and it never opens a door the usual number keeps shut.
 */
function perDay(now: number) {
  const n = usual();
  const more = moreDays();
  return n && more && more.from <= now && now < more.until ? more.n : n;
}

/** The usual number a day (HEDRA_MADE_PER_DAY), or 0 when it is unset or a key is missing. */
function usual() {
  const raw = process.env.HEDRA_MADE_PER_DAY?.trim() ?? "";
  const n = /^\d+$/.test(raw) ? Number(raw) : 0;
  return n && process.env.HEDRA_API_KEY?.trim() && process.env.ASSEMBLYAI_API_KEY?.trim() ? n : 0;
}

/** The days set aside for more (HEDRA_MADE_PER_DAY_MORE), or null when it cannot be read. */
function moreDays() {
  const more = /^(\d{1,2}) (\S+) (\S+)$/.exec(process.env.HEDRA_MADE_PER_DAY_MORE?.trim() ?? "");
  if (!more) return null;
  const [from, until] = [utc(more[2]), utc(more[3])];
  return from < until ? { n: Number(more[1]), from, until } : null;
}

/** A time written in full in UTC, such as 2026-12-28T05:00:00Z, or NaN for anything else.
 * Date.parse alone would move February 30 to March 2 and read "0" as the year 2000. */
function utc(text: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(text)) return NaN;
  const ms = Date.parse(text);
  return Number.isFinite(ms) && new Date(ms).toISOString() === text.replace("Z", ".000Z")
    ? ms
    : NaN;
}

type Door = { open: boolean; again: number | null; next: number | null };
const SHUT: Door = { open: false, again: null, next: null };

/**
 * Whether a new made job fits the number a day and the cap at `now`, holding every one not yet
 * made. When the number a day is all that keeps it out, `again` is the first whole minute at which
 * one fits (an old job leaves the day, or the days set aside for more begin or end). The cap and
 * missing keys give no time: nothing on a clock reopens those. `next` is the next time the answer
 * can change with no new data: `again` when shut, the next edge of the days set aside for more
 * when open (a place freeing up never shuts an open door), or null.
 */
async function door(ctx: QueryCtx, now: number): Promise<Door> {
  const usualN = usual();
  if (!usualN) return SHUT;
  let held = 1;
  for (const status of ["writing", "making"] as const) {
    const rows = await ctx.db
      .query("madeJobs")
      .withIndex("by_status", (q) => q.eq("status", status))
      .take(50);
    held += rows.length;
  }
  if (!(await capRoom(ctx, held * JOB_HOLD_USD))) return SHUT;
  const more = moreDays();
  // The newest jobs of the day, as many as the largest number a day: when there are more, that
  // many are still in the day at every later time, so the count is exact wherever it matters.
  const day = await ctx.db
    .query("madeJobs")
    .withIndex("by_at", (q) => q.gt("at", now - DAY))
    .order("desc")
    .take(Math.max(usualN, more?.n ?? 0));
  const fits = (t: number) => day.filter(({ at }) => at > t - DAY).length < perDay(t);
  // The page asks in whole minutes, so every time handed back is rounded up to one: an edge at
  // 18:30:30 asked about at 18:30 would still look ahead, and the page would never ask again.
  const up = (t: number) => Math.ceil(t / MINUTE) * MINUTE;
  const edges = more ? [more.from, more.until].map(up).filter((t) => t > now) : [];
  if (fits(now)) return { open: true, again: null, next: edges.length ? Math.min(...edges) : null };
  // The answer changes only at these times, so the first whole minute that fits is one of them,
  // rounded up; each is checked after rounding, since the days set aside for more can end first.
  const minutes = [...day.map(({ at }) => up(at + DAY)), ...edges]
    .filter((t) => t > now)
    .sort((a, b) => a - b);
  const again = minutes.find(fits) ?? null;
  return { open: false, again, next: again };
}

/**
 * Whether the first screen offers a job of their own, and when it will again. The page sends its
 * own clock and asks again at `next`: a query that read the clock itself would not run again as
 * time passed, so a door the day had reopened would stay shut on screen. Starting a job checks
 * again with the server's own time, so a wrong clock on the page changes only what it shows.
 */
export const doorAt = query({
  args: { now: v.number() },
  returns: v.object({
    open: v.boolean(),
    again: v.union(v.number(), v.null()),
    next: v.union(v.number(), v.null()),
  }),
  handler: (ctx, { now }) => (Number.isFinite(now) ? door(ctx, now) : SHUT),
});

/** Whether the first screen offers a job of their own, for pages loaded before doorAt. */
export const open = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => (await door(ctx, Date.now())).open,
});

/** How many jobs a visit may name in all, when the writer turns the earlier ones down. */
export const ASKS_MAX = 3;

/**
 * Whether a visit may name a new job in place of this one: the writer turned it down, so nothing
 * of it reached Hedra (only work.written sets spec and advancedAt, and it starts the pictures),
 * and the visit has asks left. Checking both fields keeps a row from before advancedAt existed,
 * which may have reached Hedra, from being named over.
 */
export function nameAgain(row: Doc<"madeJobs"> | null) {
  return (
    row?.status === "failed" &&
    row.spec === undefined &&
    row.advancedAt === undefined &&
    (row.asks ?? 1) < ASKS_MAX
  );
}

/**
 * Starts a job of their own. The visit's key owns it, so the visit's "Erase all of it" also
 * erases the job, its steps and its pictures. Only a hash of the key is kept with it.
 *
 * A job the writer turned down (or could not write) never reached Hedra, so "Try another job"
 * names a new one in its place, on the same keys. Within a day of the old one it takes the old
 * one's place in the day and is not a second job of the day for the group of callers; later, it
 * is a new job of the day like any other. A job that reached Hedra stays, and so does the last
 * one a visit may name.
 */
export const start = mutation({
  args: { token: v.string(), words: v.string() },
  returns: v.string(),
  handler: async (ctx, { token, words }) => {
    if (!KEY.test(token)) throw new ConvexError("This visit link is not complete.");
    // An erased visit's key starts nothing, so erasing is the end of what it asked for.
    if (await wasErased(ctx, token)) throw new ConvexError(ERASED);
    const mine = await ownedBy(ctx, token);
    if (mine && !nameAgain(mine)) {
      // A second tab pressing Teach him at the same time gets the job the first one started.
      if (mine.status !== "failed") return mine.slug;
      throw new ConvexError("He can't learn a new job today.");
    }
    const ask = askFrom(words);
    if (!ask) throw new ConvexError("Name the job in a few words, like fixing a bike.");
    const asks = (mine?.asks ?? 1) + (mine ? 1 : 0);
    const now = Date.now();
    // Nothing of a turned-down job is on Hedra or in storage, and its words are already gone. If
    // the door is shut, the mutation fails and the old row stays as it was.
    if (mine) await ctx.db.delete("madeJobs", mine._id);
    if (!(await door(ctx, now)).open) throw new ConvexError("He can't learn a new job today.");
    // A job named within a day of the charge for the first one it replaces takes that one's place
    // in the day. Past that, a visit kept from an earlier day, or a chain of jobs named over, is
    // no way around one job a day for each home: the charge time carries down the chain.
    const charged = mine ? (mine.chargedAt ?? mine.at) : undefined;
    const free = charged !== undefined && charged > now - DAY;
    if (!free) await limiter.limit(ctx, "madeJob", { key: await callerGroup(ctx), throws: true });
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const random = Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => letters[b % 64]);
    const slug = `made-${random.join("")}`;
    await ctx.db.insert("madeJobs", {
      slug,
      owner: await hashOf(token),
      words: ask,
      status: "writing",
      at: now,
      ...(mine ? { asks, chargedAt: free ? charged : now } : {}),
    });
    await ctx.scheduler.runAfter(0, internal.work.write, { slug });
    await ctx.scheduler.runAfter(WATCH_MS, internal.work.stall, { slug });
    return slug;
  },
});

const statusShape = v.union(
  v.literal("writing"),
  v.literal("making"),
  v.literal("ready"),
  v.literal("failed"),
);

/** How their job is coming along, for the screens of the visit that asked. */
export const status = query({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      slug: v.string(),
      status: statusShape,
      title: v.optional(v.string()),
      done: v.number(),
      total: v.number(),
      reason: v.optional(v.string()),
      /** Whether the visit can name another job in this one's place. */
      retry: v.boolean(),
    }),
  ),
  handler: async (ctx, { token }) => {
    if (!KEY.test(token)) return null;
    const row = await ownedBy(ctx, token);
    if (!row || row.status === "erased") return null;
    const title = row.job ? (JSON.parse(row.job) as Job).title : undefined;
    const names = row.spec ? planFor(JSON.parse(row.spec) as LookSpec).map(({ name }) => name) : [];
    let done = 0;
    for (const name of names) {
      const job = await ctx.db
        .query("hedraJobs")
        .withIndex("by_name", (q) => q.eq("name", name))
        .unique();
      if (job?.status === "done") done++;
    }
    const { slug, status, reason } = row;
    return { slug, status, title, done, total: names.length, reason, retry: nameAgain(row) };
  },
});

/** A made job, for any screen of a visit that plays it. The random slug is its only key. */
export const job = query({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.any()),
  handler: async (ctx, { slug }) => {
    const made = await madeOf(ctx, slug);
    return made?.row.status === "ready" ? made.job : null;
  },
});

export const row = internalQuery({
  args: { slug: v.string() },
  handler: (ctx, { slug }) => madeRow(ctx, slug),
});

/** The steps are written. The family's words are no longer needed, so they go. */
export const written = internalMutation({
  args: { slug: v.string(), job: v.string(), spec: v.string() },
  handler: async (ctx, { slug, job, spec }) => {
    const row = await madeRow(ctx, slug);
    if (row?.status !== "writing") return;
    const now = Date.now();
    await ctx.db.patch("madeJobs", row._id, {
      status: "making",
      job,
      spec,
      words: "",
      advancedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.hedra.advance, { slug, at: now });
  },
});

/**
 * The step that sends the pictures takes its next item: still making, and seen working now. A
 * step scheduled (at) before work.stall started a newer one was only late: it stops here.
 */
export const advancing = internalMutation({
  args: { slug: v.string(), at: v.optional(v.number()) },
  handler: async (ctx, { slug, at }) => {
    const row = await madeRow(ctx, slug);
    if (row?.status !== "making" || replaced(row, at)) return false;
    await ctx.db.patch("madeJobs", row._id, { advancedAt: Date.now() });
    return true;
  },
});

export const failed = internalMutation({
  args: { slug: v.string(), reason: v.string() },
  handler: async (ctx, { slug, reason }) => {
    const row = await madeRow(ctx, slug);
    if (!row || row.status === "ready" || row.status === "failed" || row.status === "erased")
      return;
    await ctx.db.patch("madeJobs", row._id, { status: "failed", reason, words: "" });
  },
});

/**
 * Looks at a family's job every WATCH_MS until it is ready or has failed. A job whose last clip
 * just landed is settled first, so it is ready. Scheduled actions run at most once and are never
 * retried, so a poll or a step that died is started again here: the job never waits on
 * something that is not running. A job that has not finished by STALL_MS is not going to, unless
 * Hedra is still busy with it, and none is kept past MAX_MS.
 */
export const stall = internalMutation({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    await settleJob(ctx, slug);
    const row = await madeRow(ctx, slug);
    const now = Date.now();
    const watch = () => ctx.scheduler.runAfter(WATCH_MS, internal.work.stall, { slug });
    // A write that began has WRITE_MS from then, wherever that falls. One still waiting to begin
    // has until STALL_MS.
    if (row?.status === "writing") {
      const until = row.writeAt === undefined ? row.at + STALL_MS : row.writeAt + WRITE_MS;
      if (now < until) return void (await watch());
    }
    if (row?.status !== "making") return void (await failMade(ctx, slug));
    if (now >= row.at + MAX_MS) return void (await failMade(ctx, slug));
    const items = await ctx.db
      .query("hedraJobs")
      .withIndex("by_name", (q) => q.gte("name", `${slug}/`).lt("name", `${slug}0`))
      .collect();
    let out = false;
    for (const job of items) {
      // A sender holds its lease for 60 seconds. One that died lets the next run take over.
      if (job.status === "reserved" && (job.submittingUntil ?? 0) > now) out = true;
      if (job.status !== "sent") continue;
      out = true;
      // Its chain of polls died. The new chain keeps its place in the 25 minutes, and the old one
      // stops at its next step if it was only late.
      if (job.jobId && now - (job.polledAt ?? job.sentAt ?? 0) > QUIET_MS) {
        const sentAt = job.sentAt ?? now;
        const chain = (job.pollChain ?? 0) + 1;
        await ctx.db.patch("hedraJobs", job._id, { polledAt: now, sentAt, pollChain: chain });
        const tries = Math.min(MAX_TRIES, Math.floor((now - sentAt) / POLL_MS));
        await ctx.scheduler.runAfter(0, internal.hedra.poll, { id: job._id, tries, chain });
      }
    }
    // Nothing is out, and for QUIET_MS no step has taken an item, no item has finished (which
    // starts the next step) and no retry has run: the step that sends the next item died. A
    // quiet spell, never a moment, so a restart never lands beside a step still asking Hedra for
    // a price, which could fail the job on an answer the other step was about to beat.
    // A slow Hedra is not a stuck one: while an item is out, one finished lately or a retry
    // waits, it is given more time, and a step that died meanwhile is started again too.
    const lately = now - STALL_MS / 3;
    const recent = items.some((job) => (job.doneAt ?? 0) > lately);
    const alive = now < row.at + STALL_MS || recent || (row.retryAt ?? 0) > lately;
    const last = Math.max(
      row.advancedAt ?? 0,
      row.retryAt ?? 0,
      ...items.map((job) => job.doneAt ?? 0),
    );
    if (!out && alive && last < now - QUIET_MS) {
      await ctx.db.patch("madeJobs", row._id, { advancedAt: now, restartAt: now });
      await ctx.scheduler.runAfter(0, internal.hedra.advance, { slug, at: now });
      return void (await watch());
    }
    if (out || alive) return void (await watch());
    await failMade(ctx, slug);
  },
});

/** One retry at a time for a family's job, however many runs hit a busy Hedra at once. */
export const retryLater = internalMutation({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const row = await madeRow(ctx, slug);
    if (row?.status !== "making" || (row.retryAt ?? 0) > Date.now()) return;
    const now = Date.now();
    await ctx.db.patch("madeJobs", row._id, { retryAt: now + RETRY_MS });
    await ctx.scheduler.runAfter(RETRY_MS, internal.hedra.advance, { slug, at: now });
  },
});

/** The writer's action has begun: its 90 seconds start now (stall). */
export const begin = internalMutation({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const row = await madeRow(ctx, slug);
    if (row?.status !== "writing") return null;
    if (row.writeAt === undefined) await ctx.db.patch("madeJobs", row._id, { writeAt: Date.now() });
    return row;
  },
});

/** Asks AssemblyAI's LLM Gateway for the five steps, then starts the pictures. */
export const write = internalAction({
  args: { slug: v.string() },
  handler: async (ctx, { slug }): Promise<void> => {
    const row = await ctx.runMutation(internal.work.begin, { slug });
    if (row?.status !== "writing") return;
    const fail = (reason: string) => ctx.runMutation(internal.work.failed, { slug, reason });
    const key = process.env.ASSEMBLYAI_API_KEY?.trim();
    if (!key) return void (await fail("busy"));
    let reply: unknown;
    try {
      const answer = await fetch(GATEWAY, {
        method: "POST",
        signal: AbortSignal.timeout(90000),
        headers: { Authorization: key, "Content-Type": "application/json" },
        redirect: "error",
        body: JSON.stringify(writerRequest(row.words)),
      });
      if (!answer.ok) {
        await reportFailure(ctx, "assemblyai gateway", answer.status);
        return void (await fail("busy"));
      }
      const body = await answer.json();
      reply = JSON.parse(body?.choices?.[0]?.message?.content ?? "null");
    } catch {
      await reportFailure(ctx, "assemblyai gateway");
      return void (await fail("busy"));
    }
    let made: ReturnType<typeof checkMade>;
    try {
      made = checkMade(slug, reply);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const notAJob =
        error.data === "unsafe" || (reply as { fits?: unknown } | null)?.fits === false;
      // A reply that fails the checks is the writer drifting, so Sentry hears of it (the step
      // only: the reason can hold words the writer chose).
      if (!notAJob) await reportFailure(ctx, "assemblyai reply");
      return void (await fail(notAJob ? "not a job" : "busy"));
    }
    await ctx.runMutation(internal.work.written, {
      slug,
      job: JSON.stringify(made.job),
      spec: JSON.stringify(made.spec),
    });
  },
});

/** After each picture or clip ends: the job is ready once all are done, failed if one failed. */
export const settle = internalMutation({
  args: { slug: v.string() },
  handler: (ctx, { slug }) => settleJob(ctx, slug),
});

async function settleJob(ctx: MutationCtx, slug: string) {
  const made = await madeOf(ctx, slug);
  if (made?.row.status !== "making") return;
  let all = true;
  for (const { name } of planFor(made.spec)) {
    const job = await ctx.db
      .query("hedraJobs")
      .withIndex("by_name", (q) => q.eq("name", name))
      .unique();
    if (job?.status === "failed") {
      await ctx.db.patch("madeJobs", made.row._id, { status: "failed", reason: "busy" });
      return;
    }
    if (job?.status !== "done") all = false;
  }
  if (all) await ctx.db.patch("madeJobs", made.row._id, { status: "ready" });
}

/**
 * Erases a made job: its steps, its pictures and clips, and the prompts that carried its words to
 * Hedra, on every Hedra row under its name. A row never claimed is never sent. Each row keeps its
 * name, model and price, so the cap still counts what was held or charged. The job's own row
 * stays as an empty tombstone until the nightly sweep, so erasing never frees a place in the
 * day's number of jobs.
 */
async function forget(ctx: MutationCtx, row: Doc<"madeJobs">) {
  const rows = await ctx.db
    .query("hedraJobs")
    .withIndex("by_name", (q) => q.gte("name", `${row.slug}/`).lt("name", `${row.slug}0`))
    .collect();
  for (const job of rows) {
    if (job.storageId) await ctx.storage.delete(job.storageId);
    // Only a row no sender ever claimed is surely not on Hedra. A claimed one stays reserved, so
    // a late reply is still polled and charged at its full hold; finish then drops the file.
    // A row Hedra answered (its error is kept) may exist on Hedra too, so it stays held as well.
    const unsent =
      job.status === "reserved" &&
      !job.jobId &&
      !job.lease &&
      job.submittingUntil === undefined &&
      !job.error;
    await ctx.db.patch("hedraJobs", job._id, {
      input: "{}",
      storageId: undefined,
      ...(unsent
        ? {
            status: "failed" as const,
            error: "Erased before it was sent.",
            doneAt: Date.now(),
            submittingUntil: undefined,
            lease: undefined,
          }
        : {}),
    });
  }
  await ctx.db.patch("madeJobs", row._id, {
    status: "erased",
    owner: "",
    words: "",
    job: undefined,
    spec: undefined,
    reason: undefined,
  });
}

/** Erases the job a visit key asked for, with everything made for it. */
/** Erases the job this key asked for, if any. Returns whether there was one. */
export async function forgetOwnedBy(ctx: MutationCtx, token: string) {
  const row = await ownedBy(ctx, token);
  if (row) await forget(ctx, row);
  return row !== null;
}

/** A family's job and its files are kept this long, like a visit (KEEP_DAYS in visits.ts). */
export const KEEP_MADE_DAYS = 30;

/**
 * Runs every night, a page of 50 at a time: erases family jobs older than KEEP_MADE_DAYS that no
 * visit plays, and drops their tombstones. After the last page, sweepFiles deletes stored files
 * more than a day old that no Hedra row points at, such as one stored just before its action
 * was stopped.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Every page reads the same range, so a cursor always matches its query.
    const before = args.before ?? Date.now() - KEEP_MADE_DAYS * DAY;
    const page = await ctx.db
      .query("madeJobs")
      .withIndex("by_at", (q) => q.lt("at", before))
      .paginate({ numItems: 50, cursor: args.cursor ?? null });
    for (const row of page.page) {
      const used = await ctx.db
        .query("visits")
        .withIndex("by_job", (q) => q.eq("job", row.slug))
        .first();
      if (used) continue;
      if (row.status !== "erased") await forget(ctx, row);
      await ctx.db.delete("madeJobs", row._id);
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.work.sweep, {
        cursor: page.continueCursor,
        before,
      });
    else await ctx.scheduler.runAfter(0, internal.work.sweepFiles, { before: Date.now() - DAY });
  },
});

/** The file half of the sweep, 500 stored files a page, oldest first. */
export const sweepFiles = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.number() },
  handler: async (ctx, { cursor, before }) => {
    const kept = new Set<string>();
    for (const job of await ctx.db.query("hedraJobs").collect())
      if (job.storageId) kept.add(job.storageId);
    const page = await ctx.db.system
      .query("_storage")
      .paginate({ numItems: 500, cursor: cursor ?? null });
    for (const file of page.page)
      if (file._creationTime < before && !kept.has(file._id)) await ctx.storage.delete(file._id);
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.work.sweepFiles, {
        cursor: page.continueCursor,
        before,
      });
  },
});

/** Made jobs and what Hedra charged for them, for /made. No words, titles or links. */
export const tally = query({
  args: {},
  returns: v.object({ jobs: v.number(), made: v.number(), dollars: v.number() }),
  handler: async (ctx) => {
    // Erased jobs count: they were asked for and paid for. The dollar cap keeps these far under
    // the limits: the first typed job cost $2.77 and left 21 Hedra rows (docs/first-typed-job.json).
    const rows = await ctx.db.query("madeJobs").take(500);
    const charged = await ctx.db
      .query("hedraJobs")
      .withIndex("by_name", (q) => q.gte("name", "made-").lt("name", "made."))
      .take(5000);
    const dollars = charged.reduce((sum, job) => sum + (job.cost ?? 0), 0);
    // Erasing keeps each Hedra row's name and status, and nothing deletes a Hedra row, so a job
    // whose every picture and clip came back still counts as made after the family erased it and
    // after the nightly sweep took its own row. Only the plan's own items count: a redone item's
    // first try is kept as "<name>-old-N", and every plan name has a slash. A visit that named a
    // new job in place of one the writer turned down asked for each of them. A turned-down job
    // never reached Hedra, so it leaves the count with its row.
    const asked = new Set(rows.map((row) => row.slug));
    const namedOver = rows.reduce((sum, row) => sum + (row.asks ?? 1) - 1, 0);
    const back = new Map<string, number>();
    for (const { name, status } of charged) {
      const cut = name.indexOf("/");
      if (cut < 0 || /-old-\d+$/.test(name)) continue;
      const slug = name.slice(0, cut);
      asked.add(slug);
      if (status === "done") back.set(slug, (back.get(slug) ?? 0) + 1);
    }
    const ready = new Set(rows.filter((row) => row.status === "ready").map((row) => row.slug));
    const made = [...asked].filter(
      (slug) => ready.has(slug) || (back.get(slug) ?? 0) >= MADE_ITEMS,
    ).length;
    return { jobs: asked.size + namedOver, made, dollars: Math.round(dollars * 100) / 100 };
  },
});
