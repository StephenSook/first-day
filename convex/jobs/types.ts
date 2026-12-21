export type Step = {
  /** Names the two clips and two pictures: `/clips/<key>-wrong.mp4` and so on. */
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

export type Job = { slug: string; title: string; steps: Step[] };
