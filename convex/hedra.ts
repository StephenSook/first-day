import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type QueryCtx,
} from "./_generated/server";
import type { LookSpec } from "./hedraSpecs";
import { reportFailure } from "./report";
import { isMade } from "./workSpec";
import { erasedMade, failMade, madeRow, replaced, specOf, stillMaking } from "./workStore";

declare const process: { env: Record<string, string | undefined> };

const API = "https://api.hedra.com/v3";
export const POLL_MS = 5000;
/** How soon a family's job tries again after a busy moment at Hedra. */
export const RETRY_MS = 30000;
/** How long a sent job is polled before it counts as timed out. */
const LIMIT_MS = 25 * 60 * 1000;
export const MAX_TRIES = LIMIT_MS / POLL_MS;
/** How a lasting answer to an estimate starts, so advance can end a family's job on it. */
export const UNPRICED = "Hedra will not price this item:";
const TIMED_OUT = "Hedra job timed out after 25 minutes.";

const LOOK =
  "Hand-drawn 2D animated film still for adults, clean ink lines, flat warm colours, plain background. ";
const MAN =
  "One adult man about 30 with short brown hair, a green apron, a white shirt and brown boots, whole body in view. ";
const RULES = "No text, no letters, no logos, no other people. ";
const MOVE =
  "Fixed camera. Hand-drawn 2D animation. Slow, clear, large movements. Nobody speaks. No text. ";
const SAME =
  "The same man, in the same clothes and the same drawing style as the reference picture, now in a new place. ";

const asset = (asset_id: string) => ({ source: "asset", asset_id });
type Item = { name: string; model: string; input: Record<string, unknown> };

/** The pictures in order, then the two sets of clips from scripts/make_clips.py. */
export function planFor(spec: LookSpec): Item[] {
  const { slug, scene, keep, start, man, steps } = spec;
  // A family's job starts from words alone. Hedra keeps finished files only a short while (the
  // garden's first picture was gone a day later), so an old reference picture may not be there.
  // The job's other pictures follow its own first one.
  const fromWords = isMade(slug);
  if (!fromWords && !man.trim())
    throw new ConvexError("The garden picture needs a Hedra asset id.");
  const first = { ref: `${slug}/0-start` };
  const picture = (prompt: string, images: (typeof first | ReturnType<typeof asset>)[]) => ({
    prompt: LOOK + MAN + scene.trimEnd() + " " + RULES + prompt,
    aspect_ratio: "16:9",
    resolution: "1K",
    // Hedra refuses an empty list, so a picture from words has no images at all.
    ...(images.length ? { images } : {}),
  });
  const pictures: Item[] = [
    {
      name: first.ref,
      model: "nano-banana-3",
      input: fromWords ? picture(start, []) : picture(SAME + start, [asset(man)]),
    },
  ];
  const clips: Record<"wrong" | "right", Item[]> = { wrong: [], right: [] };
  let previous = first;
  for (const step of steps) {
    for (const kind of ["wrong", "right"] as const) {
      const key = `${step.key}-${kind}`;
      const next = { ref: `${slug}/${key}` };
      pictures.push({
        name: next.ref,
        model: "nano-banana-3",
        input: picture(
          keep.trimEnd() + " " + step[kind],
          previous === first ? [first] : [first, previous],
        ),
      });
      clips[kind].push({
        name: `${slug}/clip-${key}`,
        model: "minimax-h3-max-turbo",
        input: {
          prompt: MOVE + step[`${kind}Move`],
          resolution: "768p",
          duration_ms: 5000,
          start_image: previous,
          end_image: next,
        },
      });
      previous = next;
    }
  }
  return [...pictures, ...clips.wrong, ...clips.right];
}

/** The plan for a built-in job, or for a family's job while it exists. */
async function planOf(ctx: QueryCtx, slug: string) {
  const spec = await specOf(ctx, slug);
  return spec ? planFor(spec) : null;
}

function dollars(value: unknown) {
  if (typeof value === "string" && /^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
    return Number(value);
  return typeof value === "number" ? value : NaN;
}

/** A different currency or an unfamiliar price must stop a submission. */
export function money(reply: unknown): number {
  if (reply && typeof reply === "object" && !Array.isArray(reply)) {
    const fields = reply as Record<string, unknown>;
    if (
      "currency" in fields &&
      (typeof fields.currency !== "string" || fields.currency.toUpperCase() !== "USD")
    )
      throw new ConvexError("Price is not in dollars.");
    for (const key of ["estimated_cost", "cost", "amount", "price", "total"]) {
      const value = fields[key];
      if (value == null) continue;
      if (typeof value === "object") return money(value);
      const amount = dollars(value);
      if (Number.isFinite(amount) && amount >= 0) return amount;
      break;
    }
  }
  throw new ConvexError("Cannot read a Hedra price.");
}

function capUsd() {
  const cap = dollars(process.env.HEDRA_CAP_USD);
  if (!Number.isFinite(cap) || cap <= 0)
    throw new ConvexError("Set HEDRA_CAP_USD to a positive dollar amount.");
  return cap;
}

const byName = (ctx: QueryCtx, name: string) =>
  ctx.db
    .query("hedraJobs")
    .withIndex("by_name", (q) => q.eq("name", name))
    .unique();

/** Whether this many more dollars fit under the cap now. Without a cap, nothing fits. */
export async function capRoom(ctx: QueryCtx, extra: number) {
  const cap = dollars(process.env.HEDRA_CAP_USD);
  if (!Number.isFinite(cap) || cap <= 0) return false;
  const rows = await ctx.db.query("hedraJobs").collect();
  return !overCap(cap, [...rows.map(held), extra]);
}

// Add the decimal amounts exactly. Binary addition can reject a $0.10 + $0.20 reservation
// at a $0.30 cap, and rounding to cents would lose Hedra's fractions of a cent.
type Amount = number | { pending: number; cost?: number };

function exact(value: number, quarters: bigint) {
  const [mantissa, exponent] = value.toExponential().split("e");
  const digits = mantissa.replace(".", "");
  return { quarters: BigInt(digits) * quarters, places: digits.length - 1 - Number(exponent) };
}

function overCap(cap: number, amounts: Amount[]) {
  // Count in quarters so the 25% margin is exact too. A job still in flight counts at the larger
  // of 125% of its estimate and what Hedra has charged so far.
  const groups = [cap, ...amounts].map((amount) =>
    typeof amount === "number"
      ? [exact(amount, 4n)]
      : [exact(amount.pending, 5n), ...(amount.cost === undefined ? [] : [exact(amount.cost, 4n)])],
  );
  const precision = Math.max(...groups.flat().map(({ places }) => places));
  const [limit, ...units] = groups.map((group) =>
    group
      .map(({ quarters, places }) => quarters * 10n ** BigInt(precision - places))
      .reduce((a, b) => (a > b ? a : b)),
  );
  return units.reduce((sum, amount) => sum + amount, 0n) > limit;
}

export const named = internalQuery({
  args: { name: v.string() },
  handler: (ctx, { name }) => byName(ctx, name),
});

export const get = internalQuery({
  args: { id: v.id("hedraJobs") },
  handler: (ctx, { id }) => ctx.db.get("hedraJobs", id),
});

/**
 * What each row holds against the cap. A job is held at 125% of its estimate, or its charge if
 * that is larger, until its price is known: while it is reserved or sent, and for good once it
 * ends (done, failed or timed out) without a readable final price from Hedra. 65 of 65 earlier
 * Hedra charges were at or under their estimate. The cap limits what is held, not Hedra's bill:
 * Hedra could still charge more than 125%, and the prepaid Hedra wallet is the hard stop.
 */
const held = (row: Doc<"hedraJobs">): Amount =>
  row.status === "reserved" || row.status === "sent" || row.unpriced
    ? { pending: row.estimate, cost: row.cost }
    : Math.max(row.estimate, row.cost ?? 0);

export const reserve = internalMutation({
  args: { name: v.string(), model: v.string(), input: v.string(), estimate: v.number() },
  handler: async (ctx, args) => {
    const existing = await byName(ctx, args.name);
    if (existing) return existing;
    // A family's job that was erased or failed while this run waited is not paid for.
    const slug = args.name.split("/")[0];
    if (isMade(slug) && !(await stillMaking(ctx, slug)))
      throw new ConvexError(`${slug} is not being made.`);
    const cap = capUsd();
    // No paid job is free, so a zero estimate would hold nothing for a real charge.
    if (!Number.isFinite(args.estimate) || args.estimate <= 0)
      throw new ConvexError("Invalid Hedra estimate.");
    // Convex retries this whole mutation if another reservation or charge changes the total.
    const rows = await ctx.db.query("hedraJobs").collect();
    if (overCap(cap, [...rows.map(held), { pending: args.estimate }]))
      throw new ConvexError("over the Hedra cap");
    const id = await ctx.db.insert("hedraJobs", {
      ...args,
      status: "reserved",
      idem: `first-day-${args.name.replaceAll("/", "-")}-${Date.now()}`,
    });
    return (await ctx.db.get("hedraJobs", id))!;
  },
});

function apiKey() {
  const key = process.env.HEDRA_API_KEY?.trim();
  if (!key) throw new ConvexError("HEDRA_API_KEY is not set.");
  return key;
}

class HedraHttpError extends ConvexError<string> {
  constructor(readonly status: number) {
    super(`Hedra returned HTTP ${status}.`);
  }
}

async function request(key: string, path: string, body?: object) {
  const response = await fetch(API + path, {
    signal: AbortSignal.timeout(30000),
    method: body ? "POST" : "GET",
    headers: { Authorization: "Key " + key, "Content-Type": "application/json" },
    redirect: "error",
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new HedraHttpError(response.status);
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

// sentAt and the first poll are written together. An active job needs no second poll.
const needsPoll = (row: Doc<"hedraJobs">) =>
  row.status === "reserved" || (row.status === "sent" && row.sentAt === undefined);

/**
 * Takes the 60-second lease to send one reserved job, and returns its owner token, or null if
 * the row is not the one the sender read (redo renamed it), is already sent, or is leased. The
 * cap is checked again here: a retry can come after other jobs were charged more.
 */
export const claim = internalMutation({
  args: { id: v.id("hedraJobs"), name: v.string() },
  handler: async (ctx, { id, name }) => {
    const row = await ctx.db.get("hedraJobs", id);
    const now = Date.now();
    if (row?.name !== name || row.status !== "reserved" || row.jobId) return null;
    if ((row.submittingUntil ?? 0) > now) return null;
    const slug = name.split("/")[0];
    if (isMade(slug) && !(await stillMaking(ctx, slug))) return null;
    const rows = await ctx.db.query("hedraJobs").collect();
    if (overCap(capUsd(), rows.map(held))) throw new ConvexError("over the Hedra cap");
    const lease = crypto.randomUUID();
    // A row sent before without a clear answer may already be a job at Hedra. It keeps the
    // 125% hold for good unless Hedra later says what it cost.
    const again = row.lease !== undefined || row.error !== undefined;
    await ctx.db.patch("hedraJobs", id, {
      submittingUntil: now + 60000,
      lease,
      ...(again ? { unpriced: true } : {}),
    });
    return lease;
  },
});

export const submitError = internalMutation({
  args: { id: v.id("hedraJobs"), error: v.string(), refused: v.boolean(), lease: v.string() },
  handler: async (ctx, { id, error, refused, lease }) => {
    const row = await ctx.db.get("hedraJobs", id);
    // A late answer to an old lease never touches a newer sender's.
    if (row?.status !== "reserved" || row.jobId || row.lease !== lease) return;
    await ctx.db.patch(
      "hedraJobs",
      id,
      refused
        ? {
            error,
            status: "failed",
            doneAt: Date.now(),
            submittingUntil: undefined,
            lease: undefined,
          }
        : // Hedra answered, so a retry with the same key may go at once.
          { error, submittingUntil: undefined, lease: undefined },
    );
    // A family's job with a refused item can never finish, so nothing more of it is sent.
    const slug = row.name.split("/")[0];
    if (refused && isMade(slug)) await failMade(ctx, slug);
  },
});

export const sent = internalMutation({
  args: { id: v.id("hedraJobs"), jobId: v.string() },
  handler: async (ctx, { id, jobId }) => {
    const row = await ctx.db.get("hedraJobs", id);
    if (!row || !needsPoll(row)) return;
    await ctx.db.patch("hedraJobs", id, {
      jobId,
      sentAt: Date.now(),
      status: "sent",
      submittingUntil: undefined,
      lease: undefined,
      error: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.hedra.poll, { id, tries: 0 });
  },
});

export const make = internalAction({
  args: {
    name: v.string(),
    model: v.string(),
    input: v.union(v.string(), v.record(v.string(), v.any())),
  },
  handler: async (ctx, { name, model, input }): Promise<void> => {
    let row: Doc<"hedraJobs"> | null = await ctx.runQuery(internal.hedra.named, { name });
    // A failed item stops the run, so nothing after it is made as if it were fine.
    if (row?.status === "failed")
      throw new ConvexError(`${name} failed (${row.error ?? "no reason given"}). Redo it first.`);
    if (row && !needsPoll(row)) return;
    capUsd();
    if (!row) {
      const data = typeof input === "string" ? JSON.parse(input) : input;
      const key = apiKey();
      let estimate: number;
      try {
        estimate = money(
          await request(key, `/models/${encodeURIComponent(model)}/estimate`, { input: data }),
        );
        // No paid job is free, so a zero estimate would hold nothing for a real charge.
        if (!(estimate > 0)) throw new ConvexError("Invalid Hedra estimate.");
      } catch (cause) {
        const status = cause instanceof HedraHttpError ? cause.status : undefined;
        await reportFailure(ctx, "hedra estimate", status);
        // An answer about the request itself is the same next time: a bad key, no money left, a
        // refused input, a price we cannot read. Nothing is held for this item yet. A busy or
        // slow Hedra (a timeout, 408, 425, 429, 5xx) is tried again.
        const lasting =
          status === undefined
            ? cause instanceof ConvexError
            : status < 500 && ![408, 425, 429].includes(status);
        if (lasting)
          throw new ConvexError(`${UNPRICED} ${String((cause as ConvexError<string>).data)}`);
        throw cause;
      }
      row = await ctx.runMutation(internal.hedra.reserve, {
        name,
        model,
        input: JSON.stringify(data),
        estimate,
      });
      // Another run can make and fail the same item while this one waits for its estimate.
      if (row.status === "failed")
        throw new ConvexError(`${name} failed (${row.error ?? "no reason given"}). Redo it first.`);
    }
    if (!needsPoll(row)) return;
    // A lost reply leaves the original model, input and key together for the next run.
    let jobId = row.jobId;
    if (!jobId) {
      const id = row._id;
      const key = apiKey();
      // Another run is sending it now. Stop here, so advance never goes past an unsent job.
      const lease = await ctx.runMutation(internal.hedra.claim, { id, name });
      if (!lease) throw new ConvexError(`${name} is being sent. Try again in a minute.`);
      try {
        const reply = await request(key, `/models/${encodeURIComponent(row.model)}`, {
          input: JSON.parse(row.input),
          idempotency_key: row.idem,
        });
        jobId = reply?.job_id;
      } catch (cause) {
        await reportFailure(
          ctx,
          "hedra send",
          cause instanceof HedraHttpError ? cause.status : undefined,
        );
        // No reply (a timeout, a lost connection): the job may exist, so the lease stays and a
        // later run resends with the same key.
        if (!(cause instanceof HedraHttpError)) throw cause;
        // A bad request is final. A bad key, a busy server or a limit is fixed and sent again.
        const refused = [400, 404, 422].includes(cause.status);
        const error = refused
          ? `Hedra refused the job (HTTP ${cause.status}).`
          : `Hedra returned HTTP ${cause.status}.`;
        await ctx.runMutation(internal.hedra.submitError, { id, error, refused, lease });
        throw new ConvexError(error);
      }
      if (typeof jobId !== "string" || !jobId.trim()) {
        await reportFailure(ctx, "hedra send");
        const error = "No job id in Hedra's reply.";
        await ctx.runMutation(internal.hedra.submitError, { id, error, refused: false, lease });
        throw new ConvexError(error);
      }
    }
    await ctx.runMutation(internal.hedra.sent, { id: row._id, jobId });
  },
});

/** A charge counts even if we cannot get the file yet. */
export const charge = internalMutation({
  args: { id: v.id("hedraJobs"), cost: v.number() },
  handler: async (ctx, { id, cost }) => {
    const row = await ctx.db.get("hedraJobs", id);
    if (row?.status === "sent" && Number.isFinite(cost) && cost >= 0 && cost > (row.cost ?? -1))
      await ctx.db.patch("hedraJobs", id, { cost });
  },
});

export const finish = internalMutation({
  args: {
    id: v.id("hedraJobs"),
    // Whether the reply that ended the job carried a readable price.
    priced: v.boolean(),
    result: v.union(
      v.object({ error: v.string() }),
      v.object({ storageId: v.id("_storage"), assetId: v.string() }),
    ),
  },
  handler: async (ctx, { id, priced, result }) => {
    const row = await ctx.db.get("hedraJobs", id);
    if (row?.status !== "sent") {
      if ("storageId" in result && result.storageId !== row?.storageId)
        await ctx.storage.delete(result.storageId);
      return;
    }
    const failed = "error" in result;
    const slug = row.name.split("/")[0];
    // A family's job erased while this was in flight keeps the charge, never the file.
    const gone = isMade(slug) && (await erasedMade(ctx, slug));
    if (gone && "storageId" in result) await ctx.storage.delete(result.storageId);
    await ctx.db.patch("hedraJobs", id, {
      ...(gone && "storageId" in result ? { assetId: result.assetId } : result),
      ...(gone ? { input: "{}" } : {}),
      unpriced: priced ? undefined : true,
      submittingUntil: undefined,
      lease: undefined,
      doneAt: Date.now(),
      status: failed ? "failed" : "done",
    });
    if (gone) return;
    // A family's job with a failed item ends here, before another run can send more of it.
    if (failed && isMade(slug)) await failMade(ctx, slug);
    if (!failed) await ctx.scheduler.runAfter(0, internal.hedra.advance, { slug, at: Date.now() });
    if (!failed && isMade(slug)) await ctx.scheduler.runAfter(0, internal.work.settle, { slug });
  },
});

const failedStatuses = new Set(["FAILED", "CANCELLED", "CANCELED", "EXPIRED", "ERROR"]);

/**
 * Schedules the next poll. It notes that the chain is alive at most every 30 seconds, so a poll
 * does not re-run every open page's queries on each try. work.stall restarts a sent job whose
 * note is old: its chain of polls died.
 */
export const repoll = internalMutation({
  args: {
    id: v.id("hedraJobs"),
    tries: v.number(),
    status: v.optional(v.number()),
    chain: v.optional(v.number()),
  },
  handler: async (ctx, { id, tries, status, chain }) => {
    const row = await ctx.db.get("hedraJobs", id);
    // A chain that a restart replaced stops here.
    if (row?.status !== "sent" || row.pollChain !== chain) return;
    const now = Date.now();
    if (now - (row.polledAt ?? 0) >= 30000) await ctx.db.patch("hedraJobs", id, { polledAt: now });
    await ctx.scheduler.runAfter(POLL_MS, internal.hedra.poll, {
      id,
      tries,
      ...(status === undefined ? {} : { status }),
      ...(chain === undefined ? {} : { chain }),
    });
  },
});

/**
 * Checks a sent job once, every POLL_MS, for 25 minutes from when it was sent (or 300 tries,
 * for a row with no sentAt). `status` is the last HTTP error status Hedra answered with, so a
 * job that ends at 25 minutes says why. `chain` is the chain of polls this one belongs to. A
 * scheduled action runs at most once and is never retried, so every failure here schedules the
 * next try.
 */
export const poll = internalAction({
  args: {
    id: v.id("hedraJobs"),
    tries: v.number(),
    status: v.optional(v.number()),
    chain: v.optional(v.number()),
  },
  handler: async (ctx, { id, tries, status, chain }): Promise<void> => {
    let last = status;
    let again: boolean;
    const seen: { sentAt?: number } = {};
    try {
      again = await checkOnce(ctx, id, chain, seen);
    } catch (cause) {
      if (cause instanceof HedraHttpError) last = cause.status;
      again = true;
    }
    if (!again) return;
    const late = seen.sentAt !== undefined && Date.now() - seen.sentAt >= LIMIT_MS;
    if (tries >= MAX_TRIES || late) {
      await reportFailure(ctx, "hedra job", last);
      await ctx.runMutation(internal.hedra.finish, {
        id,
        priced: false,
        result: { error: TIMED_OUT },
      });
      throw new ConvexError(TIMED_OUT);
    }
    await ctx.runMutation(internal.hedra.repoll, {
      id,
      tries: tries + 1,
      ...(last === undefined ? {} : { status: last }),
      ...(chain === undefined ? {} : { chain }),
    });
  },
});

/** One look at a sent job. True when it should be looked at again. */
async function checkOnce(
  ctx: ActionCtx,
  id: Id<"hedraJobs">,
  chain: number | undefined,
  seen: { sentAt?: number },
): Promise<boolean> {
  const row = await ctx.runQuery(internal.hedra.get, { id });
  if (row?.status !== "sent" || !row.jobId || row.pollChain !== chain) return false;
  seen.sentAt = row.sentAt;
  const reply = await request(apiKey(), `/jobs/${encodeURIComponent(row.jobId)}`);
  const output = reply.outputs?.[0];
  // No cost yet (missing or null) is no charge yet. Like scripts/make_clips.py, a reply
  // without a currency is in dollars. A price we cannot read is skipped, never a reason to
  // lose the file: a job that ends without one stays held at 125%.
  let cost: number | undefined;
  if (reply.cost != null) {
    try {
      cost = money({ cost: reply.cost, currency: reply.currency ?? "USD" });
    } catch {
      cost = undefined;
    }
    if (cost !== undefined && cost !== row.cost)
      await ctx.runMutation(internal.hedra.charge, { id, cost });
  }
  if (failedStatuses.has(reply.status) || failedStatuses.has(output?.status)) {
    await reportFailure(ctx, "hedra job");
    const error = String(reply.error || output?.error || "Hedra job failed.");
    const priced = cost !== undefined;
    await ctx.runMutation(internal.hedra.finish, { id, priced, result: { error } });
    return false;
  }
  if (reply.status !== "COMPLETED" || output?.status !== "COMPLETED") return true;
  const assetId = output.asset_id;
  if (
    typeof assetId !== "string" ||
    !assetId ||
    typeof output.url !== "string" ||
    !URL.canParse(output.url) ||
    new URL(output.url).protocol !== "https:"
  )
    return true;
  // The download host only gets its own URL. Never use request() here.
  const file = await fetch(output.url, { signal: AbortSignal.timeout(120000) });
  // A storage link may redirect, but only to another https address.
  if (!file.ok || (file.url && new URL(file.url).protocol !== "https:")) return true;
  const blob = await file.blob();
  // A host can answer 200 with an error page, or a file cut short. Only a whole picture for a
  // picture, and a whole clip for a clip, is kept.
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (blob.size < MIN_MEDIA_BYTES || !isMediaFile(head, row.name.includes("/clip-"))) return true;
  const storageId = await ctx.storage.store(blob);
  try {
    const priced = cost !== undefined;
    await ctx.runMutation(internal.hedra.finish, { id, priced, result: { storageId, assetId } });
  } catch (error) {
    // A lost reply can hide a committed finish. Keep the file if the row owns it.
    const latest = await ctx.runQuery(internal.hedra.get, { id });
    if (latest?.storageId !== storageId) await ctx.storage.delete(storageId);
    throw error;
  }
  return false;
}

/**
 * The fewest bytes a download may have. The smallest picture Hedra made for this app is about
 * 40 KB and the smallest clip about 370 KB (public/clips), so this only turns away a file cut short.
 */
export const MIN_MEDIA_BYTES = 4096;

/** Whether a download starts like a picture (PNG, JPEG, WebP) or, for a clip, a video (MP4, WebM). */
export function isMediaFile(head: Uint8Array, clip: boolean) {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, j) => head[i + j] === b);
  const says = (i: number, text: string) => at(i, ...Array.from(text, (c) => c.charCodeAt(0)));
  if (clip) return says(4, "ftyp") || at(0, 0x1a, 0x45, 0xdf, 0xa3);
  return (
    at(0, 0x89, 0x50, 0x4e, 0x47) || at(0, 0xff, 0xd8, 0xff) || (says(0, "RIFF") && says(8, "WEBP"))
  );
}

export const ready = internalQuery({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const items = await planOf(ctx, slug);
    if (!items) throw new ConvexError("Unknown Hedra plan.");
    const rows = await Promise.all(items.map(({ name }) => byName(ctx, name)));
    const assets = new Map<string, string>();
    for (const row of rows) {
      if (row?.status === "done" && row.assetId) assets.set(row.name, row.assetId);
    }
    return items.flatMap(({ name, model, input }, i) => {
      if (rows[i]?.status === "done") return [];
      let waiting = false;
      const json = JSON.stringify(input, (_, value) => {
        if (!value?.ref) return value;
        const id = assets.get(value.ref);
        if (id) return asset(id);
        waiting = true;
      });
      return waiting ? [] : [{ name, model, input: json }];
    });
  },
});

export const advance = internalAction({
  args: { slug: v.string(), at: v.optional(v.number()) },
  handler: async (ctx, { slug, at }): Promise<void> => {
    const made = isMade(slug);
    if (made && (await ctx.runQuery(internal.work.row, { slug }))?.status !== "making") return;
    const items = await ctx.runQuery(internal.hedra.ready, { slug });
    // A run sends the items that are ready one call after another, never all in one burst. Each
    // make only estimates and submits; the waiting happens in scheduled polls.
    let retry = false;
    for (const item of items) {
      if (!made) {
        await ctx.runAction(internal.hedra.make, item);
        continue;
      }
      // Nobody watches a family's job by hand. The cap or a refused item ends it, so the waiting
      // screen can say so. Anything else (a busy Hedra, another run sending the same item) is
      // tried again shortly, until the job is made or its stall timer ends it.
      if (!(await ctx.runMutation(internal.work.advancing, { slug, at }))) return;
      try {
        await ctx.runAction(internal.hedra.make, item);
      } catch (error) {
        const text = error instanceof ConvexError ? String(error.data) : String(error);
        // Over the cap, an estimate Hedra will not give (a bad key, no money left, a refused
        // input, a price we cannot read) or a key or cap taken away: the same input gets the same
        // answer, so the job ends and the screen says so. A refused send already ended it in
        // submitError. A bad key at the send is retried: the send keeps its hold until the key
        // is fixed, so ending the job here would strand that hold.
        if (text.startsWith(UNPRICED)) {
          // A second sender that work.stall started may have reserved this item meanwhile. It
          // owns the item now, and its own answer decides.
          if (await ctx.runMutation(internal.hedra.unpriced, { slug, name: item.name, at })) return;
          continue;
        }
        if (
          text.includes("over the Hedra cap") ||
          text.includes("HEDRA_API_KEY is not set") ||
          text.includes("HEDRA_CAP_USD")
        ) {
          await ctx.runMutation(internal.work.failed, { slug, reason: "busy" });
          return;
        }
        retry = true;
      }
    }
    if (retry) await ctx.runMutation(internal.work.retryLater, { slug });
  },
});

/**
 * Ends a family's job on an estimate Hedra will not give, and says whether this step should stop.
 * It leaves the job alone when another run reserved the same item meanwhile, or when work.stall
 * started a newer step after this one was scheduled: that step's own answer decides.
 */
export const unpriced = internalMutation({
  args: { slug: v.string(), name: v.string(), at: v.optional(v.number()) },
  handler: async (ctx, { slug, name, at }) => {
    if (await byName(ctx, name)) return false;
    const row = await madeRow(ctx, slug);
    if (row && replaced(row, at)) return true;
    await failMade(ctx, slug);
    return true;
  },
});

/**
 * Keeps a failed or unwanted result as "<name>-old-N", so the next advance makes it again. Its
 * reservation and charge still count against the cap. Run by hand, as the script's redo was.
 * Force a reserved row only after checking on Hedra's dashboard that the job was never created.
 * Later pictures and clips may already depend on a done row.
 */
export const redo = internalMutation({
  args: { name: v.string(), force: v.optional(v.boolean()) },
  handler: async (ctx, { name, force }) => {
    const row = await byName(ctx, name);
    if (!row) throw new ConvexError(`${name} is not in the ledger.`);
    const sending = (row.submittingUntil ?? 0) > Date.now();
    if (row.status === "sent" || (row.status === "reserved" && (!force || row.jobId || sending)))
      throw new ConvexError(`${name} is still running.`);
    if (row.status === "done" && !force)
      throw new ConvexError(`${name} is done. Later pictures and clips may depend on it.`);
    let n = 1;
    while (await byName(ctx, `${name}-old-${n}`)) n++;
    await ctx.db.patch("hedraJobs", row._id, { name: `${name}-old-${n}` });
    return `${name}-old-${n}`;
  },
});

/** A family can play the whole job or none of it. No ledger fields leave the backend. */
export const media = query({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.record(v.string(), v.string())),
  handler: async (ctx, { slug }) => {
    const items = await planOf(ctx, slug);
    if (!items) return null;
    const urls: Record<string, string> = {};
    for (const { name } of items) {
      const row = await byName(ctx, name);
      if (row?.status !== "done" || !row.storageId) return null;
      const url = await ctx.storage.getUrl(row.storageId);
      if (!url) return null;
      urls[name] = url;
    }
    return urls;
  },
});
