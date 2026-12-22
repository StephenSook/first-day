import type { MutationCtx } from "./_generated/server";

/** Callers share this many groups, so a limit can tell most of them apart without knowing who. */
const GROUPS = 4096;

/** The part of an address that one home keeps: all of an IPv4 address, the first half of IPv6. */
export function homeOf(ip: string): string {
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1);
  const [front, back] = ip.toLowerCase().split("::");
  const parts = front ? front.split(":") : [];
  if (back !== undefined) {
    const end = back ? back.split(":") : [];
    while (parts.length + end.length < 8) parts.push("0");
    parts.push(...end);
  }
  return parts
    .slice(0, 4)
    .map((part) => parseInt(part, 16).toString(16))
    .join(":");
}

/** A group number for whoever is calling. The address it comes from is never stored. */
export async function callerGroup(ctx: {
  meta: Pick<MutationCtx["meta"], "getRequestMetadata">;
}): Promise<string> {
  const { ip } = await ctx.meta.getRequestMetadata();
  if (!ip) return "unknown";
  let sum = 2166136261;
  for (const letter of homeOf(ip)) sum = Math.imul(sum ^ letter.charCodeAt(0), 16777619) >>> 0;
  return String(sum % GROUPS);
}
