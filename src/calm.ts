import { useSyncExternalStore } from "react";

const CALM = "(prefers-reduced-motion: reduce)";

/** Whether somebody has asked for less motion, now and whenever they change it. */
export const calm = {
  subscribe(change: () => void) {
    const query = matchMedia(CALM);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  },
  now: () => matchMedia(CALM).matches,
};

/** How the page scrolls: gliding, or straight there for people who asked for less motion. */
export const glide = (): ScrollBehavior => (calm.now() ? "auto" : "smooth");

/** Follows the less-motion setting, so a change takes effect at once. */
export const useCalm = () => useSyncExternalStore(calm.subscribe, calm.now);
