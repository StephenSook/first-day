/** How long the words take to cross from where they were said to the notebook. */
export const FLIGHT = 600;

/**
 * Sends a copy of somebody's words from where they said them to the line he writes them on, then
 * removes it. The note itself writes in underneath as the copy arrives. Nothing moves for people
 * who asked for less motion, and nothing is read out twice: the copy is hidden from screen readers.
 */
export function fly(words: string, from: DOMRect, to: Element) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const end = to.getBoundingClientRect();
  if (!from.width || !end.width) return;
  const copy = document.createElement("span");
  copy.className = "flying hand";
  copy.textContent = words;
  copy.setAttribute("aria-hidden", "true");
  copy.style.left = `${from.left}px`;
  copy.style.top = `${from.top + (from.height - end.height) / 2}px`;
  copy.style.maxWidth = `${end.width}px`;
  document.body.append(copy);
  const across = `${end.left - from.left}px ${end.top - from.top - (from.height - end.height) / 2}px`;
  copy
    .animate(
      [
        // The ease is on the journey alone, so the words travel the whole way rather than jump.
        { translate: "0 0", opacity: 1, easing: "cubic-bezier(0.55, 0, 0.1, 1)" },
        { translate: across, opacity: 1, offset: 0.75 },
        { translate: across, opacity: 0 },
      ],
      { duration: FLIGHT },
    )
    .finished.catch(() => undefined)
    .finally(() => copy.remove());
}
