export type Step = {
  /** Names the two clips and two pictures: `/clips/<slug>/<key>-wrong.mp4` and so on. */
  key: string;
  /** What he says while he gets it wrong. */
  doing: string;
  /** The wrong clip in words, for anyone who cannot see it. */
  seen: string;
  /** The right clip in words. */
  fixed: string;
  /** What he says once he has it right. */
  learned: string;
  /** Corrections to tap instead of typing or talking. */
  taps: string[];
  /** Things in the picture, and words that point at this mistake. */
  about: string[];
};

export type Job = {
  /** Names the job's folders in `public/clips` and `public/voice`, and goes in `?job=`. */
  slug: string;
  /** Omit for static files. The browser replaces "backend" with the completed plan's URLs. */
  media?: "backend" | Record<string, string>;
  title: string;
  /** Ends the sentence that tells the listener what is going on: "...while he plants a flower." */
  task: string;
  steps: Step[];
};
