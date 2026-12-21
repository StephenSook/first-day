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

  const start = useCallback(async () => {
    setState("opening");
    try {
      close.current = await listen(() => getToken({ token, filmKey }), {
        onWords: (words) => now.current.onWords(words),
        onSentence: (words) => now.current.onSentence(words),
        onClose: (problem) => {
          setState("off");
          if (problem) now.current.onProblem(problem);
        },
      });
      setState("on");
    } catch (error) {
      setState("off");
      const refused = error instanceof DOMException && error.name === "NotAllowedError";
      now.current.onProblem(
        refused
          ? "The browser is blocking the microphone. Typing works."
          : "He can't hear just now. Typing works.",
      );
    }
  }, [getToken, token, filmKey]);

  return { state, start, stop: () => close.current?.() };
}
