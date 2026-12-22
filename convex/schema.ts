import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/** What he is doing right now: getting it wrong, putting it right, or finished for the day. */
export const phase = v.union(v.literal("wrong"), v.literal("right"), v.literal("done"));

/** How the correction arrived. */
export const how = v.union(v.literal("typed"), v.literal("tapped"), v.literal("spoken"));

export default defineSchema({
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
    .index("by_touched", ["touchedAt"]),

  /** A place on the shared line until the person texts or half an hour passes. */
  photonSeats: defineTable({
    handleKey: v.string(),
    assignmentId: v.string(),
    filmKey: v.string(),
    // Seats from before codes were introduced can still expire or receive STOP.
    code: v.optional(v.string()),
    boundAt: v.optional(v.number()),
    replyId: v.optional(v.string()),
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
