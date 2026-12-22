import { calm } from "./calm";

/** How long the words take to cross from where they were said to the notebook. */
export const FLIGHT = 600;

/** Words still on their way, so a visit that ends can take them away. */
const flying = new Set<Animation>();

/** Takes away every copy still in the air, for a visit that ends or a page that goes still. */
export function land() {
  for (const flight of flying) flight.cancel();
}

/**
 * Sends a copy of somebody's words from where they said them to the line he writes them on, then
 * removes it. The note itself writes in underneath as the copy arrives. Nothing moves for people
 * who asked for less motion, and nothing is read out twice: the copy is hidden from screen readers.
 * `from` is where the words were said, on the page rather than the screen, and so is the copy: a
 * scroll before or during the flight moves the words, the copy and the line together.
 */
export function fly(words: string, from: DOMRect, to: Element) {
  if (calm.now()) return;
  const line = to.getBoundingClientRect();
  if (!from.width || !line.width) return;
  const end = new DOMRect(line.left + scrollX, line.top + scrollY, line.width, line.height);
  const copy = document.createElement("span");
  copy.className = "flying hand";
  copy.textContent = words;
  copy.setAttribute("aria-hidden", "true");
  copy.style.left = `${from.left}px`;
  copy.style.top = `${from.top + (from.height - end.height) / 2}px`;
  copy.style.maxWidth = `${end.width}px`;
  document.body.append(copy);
  const across = `${end.left - from.left}px ${end.top - from.top - (from.height - end.height) / 2}px`;
  const flight = copy.animate(
    [
      // The ease is on the journey alone, so the words travel the whole way rather than jump.
      { translate: "0 0", opacity: 1, easing: "cubic-bezier(0.55, 0, 0.1, 1)" },
      { translate: across, opacity: 1, offset: 0.75 },
      { translate: across, opacity: 0 },
    ],
    { duration: FLIGHT },
  );
  flying.add(flight);
  // Asking for less motion part way takes the words away at once.
  const still = () => calm.now() && flight.cancel();
  const off = calm.subscribe(still);
  flight.finished
    .catch(() => undefined)
    .finally(() => {
      off();
      flying.delete(flight);
      copy.remove();
    });
}
