import { useEffect, useState } from "react";

/** His lines, recorded once. A name is a file in `public/voice`. */
export type Line = "write" | "look" | "which" | `${string}-doing` | `${string}-learned`;

const STORE = "first-day-quiet";
let speaking: HTMLAudioElement | undefined;

/** Says each new line out loud. Browsers stay silent until the first tap or key, and so does he. */
export function useVoice(line: Line, startQuiet: boolean) {
  const [quiet, setQuiet] = useState(() => startQuiet || localStorage.getItem(STORE) === "yes");

  useEffect(() => {
    if (quiet) return;
    speaking?.pause();
    speaking = new Audio(`/voice/${line}.mp3`);
    // Refused before the first tap. The words are on the screen, so there is nothing to report.
    speaking.play().catch(() => undefined);
    return () => speaking?.pause();
  }, [line, quiet]);

  return {
    quiet,
    toggle: () => {
      localStorage.setItem(STORE, quiet ? "no" : "yes");
      setQuiet(!quiet);
    },
  };
}
