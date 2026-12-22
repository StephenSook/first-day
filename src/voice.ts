import { useEffect, useState } from "react";
import { recall, remember } from "./store";

const STORE = "first-day-quiet";

/**
 * One player for every line. Safari lets a player speak only after somebody has touched the page
 * while that same player was started, so it is started without sound on the first touch or key.
 */
const player = new Audio();
const TOUCHES = ["pointerdown", "keydown"] as const;

function unlock() {
  // On the first screen he has nothing to say yet, so the touch after it does this instead.
  if (!player.src) return;
  for (const touch of TOUCHES) removeEventListener(touch, unlock, { capture: true });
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
for (const touch of TOUCHES) addEventListener(touch, unlock, { capture: true });

/**
 * Says each new line out loud, given its file. Browsers stay silent until the first tap or key, and
 * so does he. No file means he says nothing, and a line still playing stops.
 */
export function useVoice(file: string | undefined, startQuiet: boolean) {
  const [quiet, setQuiet] = useState(() => startQuiet || recall(STORE) === "yes");

  useEffect(() => {
    if (!file) return;
    player.src = file;
    if (quiet) return;
    player.muted = false;
    // Refused before the first tap. The words are on the screen, so there is nothing to report.
    player.play().catch(() => undefined);
    return () => player.pause();
  }, [file, quiet]);

  return {
    quiet,
    toggle: () => {
      remember(STORE, quiet ? "no" : "yes");
      setQuiet(!quiet);
    },
  };
}
