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

// Add a family's own job here, then make it with
// npx convex run --prod hedra:advance '{"slug":"<slug>"}'
export const specs: Record<string, LookSpec> = {};
