import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { isMade } from "../jobs/made";
import type { Job } from "../jobs/types";

/** The lines he says in every job. They live in `public/voice` itself. */
export const SHARED = ["write", "look", "which"] as const;

/** One of his lines, recorded once: a shared one, or a step key and "-doing" or "-learned". */
export type Line = (typeof SHARED)[number] | `${string}-doing` | `${string}-learned`;

/** Keep the catalog unchanged. Only the copy passed to the visit or film holds URLs. */
export function usePlayable(job: Job | null | undefined) {
  const media = useQuery(api.hedra.media, job?.media === "backend" ? { slug: job.slug } : "skip");
  if (job?.media !== "backend") return job;
  return media && { ...job, media };
}

function stored(job: Job, name: string) {
  const url = typeof job.media === "object" && job.media[`${job.slug}/${name}`];
  if (!url) throw new Error(`Missing media for ${job.slug}/${name}`);
  return url;
}

/** A still: "start", or a step key and "-wrong" or "-right". */
export const pictureFile = (job: Job, name: string) =>
  job.media ? stored(job, name === "start" ? "0-start" : name) : `/clips/${job.slug}/${name}.webp`;

/** A clip of him: a step key and "-wrong" or "-right". */
export const clipFile = (job: Job, name: string) =>
  job.media ? stored(job, `clip-${name}`) : `/clips/${job.slug}/${name}.mp4`;

/** A family's job has no recordings of its own, so he says only the lines from every job. */
export const voiceFile = (job: Job, line: Line) =>
  (SHARED as readonly string[]).includes(line)
    ? `/voice/${line}.mp3`
    : isMade(job.slug)
      ? undefined
      : `/voice/${job.slug}/${line}.mp3`;
