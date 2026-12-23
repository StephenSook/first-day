import { isJob, jobFor } from "../jobs";
import type { Job } from "../jobs/types";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { specs, type LookSpec } from "./hedraSpecs";
import { isMade } from "./workSpec";

/** A hash of a visit key. Only the hash of the key that asked for a job is kept with it. */
export async function hashOf(key: string) {
  const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(sum), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const madeRow = (ctx: QueryCtx | MutationCtx, slug: string) =>
  ctx.db
    .query("madeJobs")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();

/** The job the visit with this key asked for, or was handed by Start again, if any. */
export async function ownedBy(ctx: QueryCtx | MutationCtx, token: string) {
  const owner = await hashOf(token);
  const own = await ctx.db
    .query("madeJobs")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .first();
  if (own) return own;
  const handed = await ctx.db
    .query("madeKeys")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .first();
  return handed ? madeRow(ctx, handed.slug) : null;
}

/** Whether a family's job is still being made, so its pictures and clips may be sent. */
export async function stillMaking(ctx: QueryCtx | MutationCtx, slug: string) {
  return (await madeRow(ctx, slug))?.status === "making";
}

/** Whether a family's job is gone: erased, or never there. */
export async function erasedMade(ctx: QueryCtx | MutationCtx, slug: string) {
  return ((await madeRow(ctx, slug))?.status ?? "erased") === "erased";
}

/** The job and its picture plan, while a made job has them and has not failed. */
export async function madeOf(ctx: QueryCtx | MutationCtx, slug: string) {
  if (!isMade(slug)) return null;
  const row = await madeRow(ctx, slug);
  if (!row?.job || !row.spec || row.status === "failed") return null;
  return { row, job: JSON.parse(row.job) as Job, spec: JSON.parse(row.spec) as LookSpec };
}

/**
 * Whether the visit with this key may start on this job: one of his own, or the family's job this
 * same visit asked for, once it is all made. Nobody else's visit can play it.
 */
export async function canPlay(ctx: QueryCtx | MutationCtx, slug: string, token: string) {
  if (isJob(slug)) return true;
  const row = await ownedBy(ctx, token);
  return row?.slug === slug && row.status === "ready";
}

/** Whether a visit key was erased. An erased key never starts anything again. */
export async function wasErased(ctx: QueryCtx | MutationCtx, key: string) {
  const hash = await hashOf(key);
  const found = await ctx.db
    .query("erased")
    .withIndex("by_key", (q) => q.eq("key", hash))
    .first();
  return found !== null;
}

/** Ends a family's job that can no longer finish, in the caller's own transaction. */
export async function failMade(ctx: MutationCtx, slug: string) {
  const row = await madeRow(ctx, slug);
  if (row?.status === "writing" || row?.status === "making")
    await ctx.db.patch("madeJobs", row._id, { status: "failed", reason: "busy", words: "" });
}

/** A sending step scheduled at `at`, before work.stall started a newer one, was only late. */
export const replaced = (row: Doc<"madeJobs">, at: number | undefined) =>
  at !== undefined && at < (row.restartAt ?? 0);

/** The job a visit plays. A family's job that is gone falls back like an unknown one. */
export async function jobOf(ctx: QueryCtx | MutationCtx, slug: string): Promise<Job> {
  return (await madeOf(ctx, slug))?.job ?? jobFor(slug);
}

/** The pictures' plan for a built-in job or a family's. */
export async function specOf(ctx: QueryCtx | MutationCtx, slug: string): Promise<LookSpec | null> {
  if (isMade(slug)) return (await madeOf(ctx, slug))?.spec ?? null;
  return Object.hasOwn(specs, slug) ? specs[slug] : null;
}
