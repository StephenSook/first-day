import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/** What he is doing right now: getting it wrong, putting it right, or finished for the day. */
export const phase = v.union(v.literal("wrong"), v.literal("right"), v.literal("done"));

/** How the correction arrived. */
export const how = v.union(v.literal("typed"), v.literal("tapped"), v.literal("spoken"));

export default defineSchema({
  /** A reservation keeps counting against the cap even if we lose the reply or the job fails. */
  hedraJobs: defineTable({
    name: v.string(),
    model: v.string(),
    input: v.string(),
    estimate: v.number(),
    cost: v.optional(v.number()),
    idem: v.string(),
    status: v.union(
      v.literal("reserved"),
      v.literal("sent"),
      v.literal("done"),
      v.literal("failed"),
    ),
    jobId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    error: v.optional(v.string()),
    submittingUntil: v.optional(v.number()),
    lease: v.optional(v.string()),
    unpriced: v.optional(v.boolean()),
    sentAt: v.optional(v.number()),
    /** When a poll of a sent job last noted it was alive, so a chain that died can be restarted. */
    polledAt: v.optional(v.number()),
    /** Which chain of polls owns the job. A restart starts the next, and the old one stops. */
    pollChain: v.optional(v.number()),
    doneAt: v.optional(v.number()),
  }).index("by_name", ["name"]),

  /** One sitting with him. Every screen that holds the token shows the same moment. */
  visits: defineTable({
    /** Secret. Whoever holds it can talk to him. */
    token: v.string(),
    /** Read-only. Opens the finished film and card, and nothing else. */
    filmKey: v.string(),
    job: v.string(),
    step: v.number(),
    phase,
    /** Sentences on this step that did not point at the mistake. */
    asides: v.number(),
    /** Name for the card, if they want one on it. */
    teacher: v.optional(v.string()),
    touchedAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_film", ["filmKey"])
    .index("by_touched", ["touchedAt"])
    .index("by_job", ["job"]),

  // A later visit of the family that asked for a job, which may play it too. Start again
  // begins a visit with new keys, so the job goes along. Only a hash of the new key is kept,
  // and erasing the job deletes these rows.
  madeKeys: defineTable({ slug: v.string(), owner: v.string() })
    .index("by_owner", ["owner"])
    .index("by_slug", ["slug"]),

  // A job a family asked for. owner is a hash of the visit key that asked, so erasing the visit
  // erases the job. words is blanked once the steps are written.
  madeJobs: defineTable({
    slug: v.string(),
    owner: v.string(),
    words: v.string(),
    status: v.union(
      v.literal("writing"),
      v.literal("making"),
      v.literal("ready"),
      v.literal("failed"),
      v.literal("erased"),
    ),
    job: v.optional(v.string()),
    spec: v.optional(v.string()),
    reason: v.optional(v.string()),
    /** When the one pending retry of a busy moment at Hedra runs. */
    retryAt: v.optional(v.number()),
    /** When the writer's action began, so one that died is told from one still queued. */
    writeAt: v.optional(v.number()),
    /** When a step that sends the pictures was last started or last took an item, so work.stall
     * starts one again only after a quiet spell, never on top of one that is still working. */
    advancedAt: v.optional(v.number()),
    /** When work.stall last started a new sending step. A step scheduled before then was only
     * late, so it stops at its next item and leaves the job to the newer one. */
    restartAt: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_owner", ["owner"])
    .index("by_at", ["at"])
    .index("by_status", ["status"]),

  /** A place on the shared line until the person texts or half an hour passes. */
  photonSeats: defineTable({
    handleKey: v.string(),
    assignmentId: v.string(),
    filmKey: v.string(),
    // Seats from before codes were introduced can still expire or receive STOP.
    code: v.optional(v.string()),
    boundAt: v.optional(v.number()),
    replyId: v.optional(v.string()),
    // The film went out; the seat now only holds the line until it expires.
    sent: v.optional(v.boolean()),
    // An ask's GET or create proved the line, so a failed GET elsewhere must not drop it.
    confirmed: v.optional(v.boolean()),
    expiresAt: v.number(),
  })
    .index("by_handle", ["handleKey"])
    .index("by_film", ["filmKey"])
    .index("by_expiry", ["expiresAt"]),

  /** Keep the number reserved until Photon confirms the last seat's release. */
  photonReleases: defineTable({
    handleKey: v.string(),
    assignmentId: v.optional(v.string()),
    nextAttempt: v.number(),
    delay: v.number(),
  })
    .index("by_handle", ["handleKey"])
    .index("by_due", ["nextAttempt"]),

  /**
   * What is left of an erased visit: a one-way hash of each of its two keys, and when. No words,
   * no key. While a hash is kept (REFUSE_DAYS), its key can't open a visit, so a film link sent
   * earlier can't show a newer one.
   */
  erased: defineTable({ key: v.string(), at: v.number() })
    .index("by_key", ["key"])
    .index("by_at", ["at"]),

  /** His notebook: the person's own words, one row for each thing they told him. */
  notes: defineTable({
    visitId: v.id("visits"),
    step: v.number(),
    words: v.string(),
    how,
    /** True when this is the sentence he acted on. */
    acted: v.boolean(),
  }).index("by_visit", ["visitId"]),
});
