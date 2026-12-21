import { bread } from "./bread";
import { fence } from "./fence";
import { garden } from "./garden";
import type { Job } from "./types";

/** Every job he can be taught, in the order the first screen shows them. */
export const JOBS: readonly Job[] = [garden, bread, fence];

/** True for a job in the list. */
export const isJob = (slug: string) => JOBS.some((job) => job.slug === slug);

/** The job a visit is doing. Visits from before there was a choice say "garden". */
export const jobFor = (slug: string | undefined): Job =>
  JOBS.find((job) => job.slug === slug) ?? garden;
