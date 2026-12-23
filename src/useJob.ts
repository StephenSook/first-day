import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { jobFor } from "../jobs";
import { isMade } from "../jobs/made";
import type { Job } from "../jobs/types";

/** Jobs families asked for that this screen has loaded. */
const loaded = new Map<string, Job>();

/** Lets go of every family job this screen loaded, once its visit is erased. */
export const forgetJobs = () => loaded.clear();

/** A job by name: one of his own, or a family's job this screen has already loaded. */
export const jobNamed = (slug: string) => loaded.get(slug) ?? jobFor(slug);

/**
 * The job for a name. A family's job is undefined while it loads and null if it is not there
 * (not made yet, or erased). Undefined and null pass through, like the visit they come from.
 */
export function useJob(slug: string | null | undefined): Job | null | undefined {
  const asked = typeof slug === "string" && isMade(slug);
  const made = useQuery(api.work.job, asked ? { slug } : "skip") as Job | null | undefined;
  if (typeof slug !== "string") return slug;
  if (!asked) return jobFor(slug);
  if (made) loaded.set(slug, made);
  // Not there any more (erased): this screen lets go of it too.
  if (made === null) loaded.delete(slug);
  return made;
}
