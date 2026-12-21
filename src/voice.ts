import { useEffect, useState } from "react";
import { recall, remember } from "./store";

/** His lines, recorded once. A name is a file in `public/voice`. */
export type Line = "write" | "look" | "which" | `${string}-doing` | `${string}-learned`;

const STORE = "first-day-quiet";

/**
 * One player for every line. Safari lets a player speak only after somebody has touched the page
 * while that same player was started, so it is started without sound on the first touch or key.
 */
const player = new Audio();

function unlock() {
  if (!player.paused) return;
  player.muted = true;
  const line = player.src;
  player.play().then(
    () => {
      if (player.muted && player.src === line) player.pause();
      player.muted = false;
    },
    () => (player.muted = false),
  );
}
addEventListener("pointerdown", unlock, { once: true, capture: true });
addEventListener("keydown", unlock, { once: true, capture: true });

/** Says each new line out loud. Browsers stay silent until the first tap or key, and so does he. */
export function useVoice(line: Line, startQuiet: boolean) {
  const [quiet, setQuiet] = useState(() => startQuiet || recall(STORE) === "yes");

  useEffect(() => {
    player.src = `/voice/${line}.mp3`;
    if (quiet) return;
    player.muted = false;
    // Refused before the first tap. The words are on the screen, so there is nothing to report.
    player.play().catch(() => undefined);
    return () => player.pause();
  }, [line, quiet]);

  return {
    quiet,
    toggle: () => {
      remember(STORE, quiet ? "no" : "yes");
      setQuiet(!quiet);
    },
  };
}
