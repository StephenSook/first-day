import { useAction } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { listen } from "./ears";
import type { Keys } from "./keys";

type Heard = {
  onWords: (words: string) => void;
  onSentence: (words: string) => void;
  onProblem: (message: string) => void;
};

/** The microphone, on or off. It stays on from one step to the next. */
export function useEars({ token, filmKey }: Keys, heard: Heard) {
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
    close.current = listen(() => getToken({ token, filmKey }), {
      onOpen: () => setState("on"),
      onWords: (words) => now.current.onWords(words),
      onSentence: (words) => now.current.onSentence(words),
      onClose: (problem) => {
        close.current = undefined;
        setState("off");
        if (problem) now.current.onProblem(problem);
      },
    });
  }, [getToken, token, filmKey]);
  const stop = useCallback(() => close.current?.(), []);

  return { state, start, stop };
}
