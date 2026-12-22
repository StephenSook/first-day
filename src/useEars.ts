import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { ERASED } from "../convex/messages";
import type { Job } from "../jobs/types";
import { listen } from "./ears";
import type { Keys } from "./keys";

type Heard = {
  onWords: (words: string) => void;
  onSentence: (words: string) => void;
  onProblem: (message: string) => void;
  /** The visit was erased, so the server will not open the microphone for it. */
  onErased: () => void;
};

/** The microphone, on or off, listening for words from this job. It stays on between steps. */
export function useEars({ token, filmKey }: Keys, job: Job, heard: Heard) {
  const getToken = useAction(api.speech.token);
  const [state, setState] = useState<"off" | "opening" | "on">("off");
  const close = useRef<() => void>(undefined);
  const now = useRef(heard);
  useEffect(() => {
    now.current = heard;
  });
  useEffect(() => () => close.current?.(), []);

  const start = useCallback(() => {
    if (close.current) return;
    setState("opening");
    const ask = () =>
      getToken({ token, filmKey, job: job.slug }).catch((error: unknown) => {
        if (error instanceof ConvexError && error.data === ERASED) now.current.onErased();
        throw error;
      });
    close.current = listen(job, ask, {
      onOpen: () => setState("on"),
      onWords: (words) => now.current.onWords(words),
      onSentence: (words) => now.current.onSentence(words),
      onClose: (problem) => {
        close.current = undefined;
        setState("off");
        if (problem) now.current.onProblem(problem);
      },
    });
  }, [getToken, token, filmKey, job]);
  const stop = useCallback(() => close.current?.(), []);

  return { state, start, stop };
}
