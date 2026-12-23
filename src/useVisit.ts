import { useAction, useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import { landsOn, tidy } from "../convex/listen";
import type { Keys } from "./keys";
import { jobNamed } from "./useJob";

export type Visit = NonNullable<FunctionReturnType<typeof api.visits.get>>;
export type Note = Visit["notes"][number];
export type How = Note["how"];

/** A visit of this job that nobody has spoken to yet. */
const fresh = (job: string): Visit => ({
  job,
  step: 0,
  phase: "wrong",
  asides: 0,
  teacher: undefined,
  notes: [],
});

/**
 * Changes what this screen shows at once. The server's answer replaces it a moment later. A visit
 * that has not started yet is drawn from the job this call starts it with.
 */
function draft(
  store: OptimisticLocalStore,
  token: string,
  job: string | undefined,
  change: (now: Visit) => Visit,
) {
  const now = store.getQuery(api.visits.get, { token });
  if (now === undefined) return;
  const base = now ?? (job ? fresh(job) : undefined);
  if (base) store.setQuery(api.visits.get, { token }, change(base));
}

/** One visit, live on every screen. `picked` is the job chosen here, until the visit has its own. */
export function useVisit({ token, filmKey }: Keys, resumed: boolean, picked?: string) {
  const live = useQuery(api.visits.get, { token });
  const job = live?.job ?? picked;

  const tell = useMutation(api.visits.tell).withOptimisticUpdate((store, args) =>
    draft(store, args.token, args.job, (now) => {
      const words = tidy(args.words);
      if (now.phase !== "wrong" || now.step !== args.step || now.asides !== args.asides) return now;
      if (!words) return now;
      const acted = now.asides > 0 || landsOn(jobNamed(now.job).steps[args.step], words);
      const note: Note = { step: args.step, words, how: args.how, acted };
      return {
        ...now,
        phase: acted ? "right" : "wrong",
        asides: acted ? 0 : now.asides + 1,
        notes: [...now.notes, note],
      };
    }),
  );
  const letHim = useMutation(api.visits.letHim).withOptimisticUpdate((store, args) =>
    draft(store, args.token, args.job, (now) =>
      now.phase === "wrong" && now.step === args.step ? { ...now, phase: "right", asides: 0 } : now,
    ),
  );
  const next = useMutation(api.visits.next).withOptimisticUpdate((store, args) =>
    draft(store, args.token, undefined, (now) => {
      if (now.phase !== "right" || now.step !== args.step) return now;
      return args.step + 1 >= jobNamed(now.job).steps.length
        ? { ...now, phase: "done" }
        : { ...now, phase: "wrong", step: args.step + 1 };
    }),
  );
  const open = useMutation(api.visits.open);
  const sign = useMutation(api.visits.sign);
  const erase = useMutation(api.visits.erase);
  const hear = useAction(api.visits.hear);

  return {
    /**
     * Undefined while a visit that may already have started is fetched. Null until somebody picks
     * the job.
     */
    now: live ?? (live === undefined && resumed ? undefined : job ? fresh(job) : null),
    /** The server has no visit under these keys: not opened yet, or erased. */
    missing: live === null,
    tell: (step: number, asides: number, words: string, how: How) =>
      tell({ token, filmKey, job, step, asides, words, how }),
    /** Like `tell`, but he asks the LLM Gateway first. Nothing changes on screen until it answers. */
    hear: (step: number, asides: number, words: string, how: How, overheard = false) =>
      hear({ token, filmKey, job, step, asides, words, how, overheard }),
    letHim: (step: number) => letHim({ token, filmKey, job, step }),
    next: (step: number) => next({ token, step }),
    open: () => open({ token, filmKey, job }),
    sign: (teacher: string) => sign({ token, teacher }),
    erase: () => erase({ token }),
  };
}

/** The words for one step: what he acted on, or whatever was said, or nothing. */
export const wordsFor = (notes: Note[], step: number) =>
  (notes.find((n) => n.step === step && n.acted) ?? notes.findLast((n) => n.step === step))?.words;
