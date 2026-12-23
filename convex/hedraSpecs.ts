export type LookSpec = {
  slug: string;
  /** Hedra asset id of the garden's first picture. */
  man: string;
  /** The setting between the man's description and the rules for every picture. */
  scene: string;
  keep: string;
  start: string;
  steps: {
    key: string;
    wrong: string;
    wrongMove: string;
    right: string;
    rightMove: string;
  }[];
};

// Plans for jobs drawn by hand on the backend, by slug. It is empty: scripts/make_clips.py drew
// the three built-in jobs ahead of time, and a job a family types keeps its plan on its own row
// (specOf in convex/workStore.ts). The tests put a plan here to drive hedra.advance.
export const specs: Record<string, LookSpec> = {};
