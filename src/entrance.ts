import { calm } from "./calm";

/** How long the picked card takes to grow into the scene. Matches --t-pop plus a little. */
export const GROW = 600;

let card: { rect: DOMRect; at: number } | undefined;

/** Remembers where the picked card was, so the scene can grow out of it. */
export function remember(rect: DOMRect) {
  card = { rect, at: performance.now() };
}

/** Where the picked card was, and how long ago it was picked. Given out once. */
function take() {
  const picked = card;
  card = undefined;
  return picked && { rect: picked.rect, age: performance.now() - picked.at };
}

/**
 * Grows the scene's picture out of the card that was picked, then lets the rest of the scene
 * arrive around it. The picture keeps its shape: it is scaled evenly and its top and bottom are
 * clipped to the card's shape while it grows. Nothing moves for people who asked for less motion.
 */
export function grow(picture: HTMLElement) {
  const picked = take();
  if (!picked) return;
  // Reaching a card lower down scrolls the chooser. The scene starts at the top, so he is in view
  // on a small screen too, however long the scene took to arrive. The card's place was noted on
  // screen, so the growth still starts there.
  if (scrollY) scrollTo({ top: 0, behavior: "instant" });
  // A few seconds after the tap (a slow phone or network), growing from the card means nothing.
  if (picked.age > 4000 || calm.now()) return;
  const from = picked.rect;
  const end = picture.getBoundingClientRect();
  if (!end.width || !from.width) return;
  const scale = from.width / end.width;
  const clip = Math.max(0, (end.height - from.height / scale) / 2);
  const growing = picture.animate(
    [
      {
        transformOrigin: "0 0",
        transform: `translate(${from.left - end.left}px, ${from.top - end.top - clip * scale}px) scale(${scale})`,
        clipPath: `inset(${clip}px 0 round ${8 / scale}px)`,
      },
      { transformOrigin: "0 0", transform: "none", clipPath: "inset(0 0 round 0)" },
    ],
    { duration: GROW, easing: "cubic-bezier(0.55, 0, 0.1, 1)" },
  );
  // Asking for less motion part way puts the picture straight in its place.
  const off = calm.subscribe(() => calm.now() && growing.cancel());
  growing.finished.catch(() => undefined).finally(off);
  const world = picture.closest<HTMLElement>(".world");
  if (!world) return;
  world.dataset.arriving = "";
  setTimeout(() => delete world.dataset.arriving, GROW + 600);
}
