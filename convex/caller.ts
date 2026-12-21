import type { MutationCtx } from "./_generated/server";

/** Callers share this many groups, so a limit can tell most of them apart without knowing who. */
const GROUPS = 4096;

/** A group number for whoever is calling. The address it comes from is never stored. */
export async function callerGroup(ctx: MutationCtx): Promise<string> {
  const { ip } = await ctx.meta.getRequestMetadata();
  if (!ip) return "unknown";
  // One home usually holds a whole block of long addresses, so only the first half counts.
  const home = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  let sum = 2166136261;
  for (const letter of home) sum = Math.imul(sum ^ letter.charCodeAt(0), 16777619) >>> 0;
  return String(sum % GROUPS);
}
