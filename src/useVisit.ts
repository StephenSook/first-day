import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import { garden } from "../jobs/garden";
import { landsOn, tidy } from "../convex/listen";
import type { Keys } from "./keys";

export type Visit = NonNullable<FunctionReturnType<typeof api.visits.get>>;
export type Note = Visit["notes"][number];
export type How = Note["how"];

const FRESH: Visit = {
  job: garden.slug,
  step: 0,
  phase: "wrong",
  asides: 0,
  teacher: undefined,
  notes: [],
};

/** Changes what this screen shows at once. The server's answer replaces it a moment later. */
function draft(store: OptimisticLocalStore, token: string, change: (now: Visit) => Visit) {
  const now = store.getQuery(api.visits.get, { token });
  if (now === undefined) return;
  store.setQuery(api.visits.get, { token }, change(now ?? FRESH));
}

export function useVisit({ token, filmKey }: Keys, resumed: boolean) {
  const live = useQuery(api.visits.get, { token });

  const tell = useMutation(api.visits.tell).withOptimisticUpdate((store, args) =>
    draft(store, args.token, (now) => {
      const words = tidy(args.words);
      if (now.phase !== "wrong" || now.step !== args.step || now.asides !== args.asides) return now;
      if (!words) return now;
      const acted = now.asides > 0 || landsOn(garden.steps[args.step], words);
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
    draft(store, args.token, (now) =>
      now.phase === "wrong" && now.step === args.step ? { ...now, phase: "right", asides: 0 } : now,
    ),
  );
  const next = useMutation(api.visits.next).withOptimisticUpdate((store, args) =>
    draft(store, args.token, (now) => {
      if (now.phase !== "right" || now.step !== args.step) return now;
      return args.step + 1 >= garden.steps.length
        ? { ...now, phase: "done" }
        : { ...now, phase: "wrong", step: args.step + 1 };
    }),
  );
  const open = useMutation(api.visits.open);
  const sign = useMutation(api.visits.sign);
  const erase = useMutation(api.visits.erase);

  return {
    /** Undefined only while a visit that was already open is being fetched. */
    now: live ?? (live === null || !resumed ? FRESH : undefined),
    tell: (step: number, asides: number, words: string, how: How) =>
      tell({ token, filmKey, step, asides, words, how }),
    letHim: (step: number) => letHim({ token, filmKey, step }),
    next: (step: number) => next({ token, step }),
    open: () => open({ token, filmKey }),
    sign: (teacher: string) => sign({ token, teacher }),
    erase: () => erase({ token }),
  };
}

/** The words for one step: what he acted on, or whatever was said, or nothing. */
export const wordsFor = (notes: Note[], step: number) =>
  (notes.find((n) => n.step === step && n.acted) ?? notes.findLast((n) => n.step === step))?.words;
