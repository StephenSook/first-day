/**
 * How far the page comes back up as he starts doing it right, so he does it in full view: to the
 * top of his stage when part of the picture is above the screen, otherwise not at all.
 */
export function comeBack(): number {
  const stage = document.querySelector(".world > main .stage");
  const picture = stage?.querySelector(".picture");
  if (!stage || !picture || picture.getBoundingClientRect().top >= 0) return 0;
  return -stage.getBoundingClientRect().top;
}
