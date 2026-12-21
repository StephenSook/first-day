import type { Job } from "../jobs/types";

/** The lines he says in every job. They live in `public/voice` itself. */
export const SHARED = ["write", "look", "which"] as const;

/** One of his lines, recorded once: a shared one, or a step key and "-doing" or "-learned". */
export type Line = (typeof SHARED)[number] | `${string}-doing` | `${string}-learned`;

// Every other file lives in a folder named after its job. These are the only places that know it.

/** A still: "start", or a step key and "-wrong" or "-right". */
export const pictureFile = (job: Job, name: string) => `/clips/${job.slug}/${name}.webp`;

/** A clip of him: a step key and "-wrong" or "-right". */
export const clipFile = (job: Job, name: string) => `/clips/${job.slug}/${name}.mp4`;

export const voiceFile = (job: Job, line: Line) =>
  (SHARED as readonly string[]).includes(line)
    ? `/voice/${line}.mp3`
    : `/voice/${job.slug}/${line}.mp3`;
