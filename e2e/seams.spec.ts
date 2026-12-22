import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

test("the right clip fades in over the wrong one, which then goes", async ({ page }) => {
  // Notes each time a clip is held under the one fading in.
  await page.addInitScript(() => {
    const held: string[] = [];
    // How see-through the new clip is, frame by frame, while the old one is under it.
    const fades: number[] = [];
    Object.assign(window, { held, fades });
    new MutationObserver(() => {
      const was = document.querySelector<HTMLVideoElement>(".picture video.was");
      const on = document.querySelector<HTMLVideoElement>(".picture video.on");
      const pair = `${was?.dataset.clip} under ${on?.dataset.clip}`;
      if (!was || held.at(-1) === pair) return;
      held.push(pair);
      const look = () => {
        if (!document.querySelector(".picture video.was")) return;
        fades.push(Number(getComputedStyle(on!).opacity));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
  await start(page, garden);
  const [dig] = garden.steps;
  await expect(page.locator(".picture video.on")).toHaveAttribute("data-clip", `${dig.key}-wrong`);
  const fade = await page
    .locator(".picture video.on")
    .evaluate((video) => getComputedStyle(video).transitionProperty);
  expect(fade).toContain("opacity");

  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".picture video.on")).toHaveAttribute("data-clip", `${dig.key}-right`, {
    timeout: 10_000,
  });
  await expect(page.locator(".picture video.was")).toHaveCount(0);
  const { held, fades } = await page.evaluate(() => {
    const seen = window as unknown as { held: string[]; fades: number[] };
    return { held: seen.held, fades: seen.fades };
  });
  expect(held).toContain(`${dig.key}-wrong under ${dig.key}-right`);
  // A real fade, not a cut: the new clip is part-way there in some frame.
  expect(
    fades.some((opacity) => opacity > 0.05 && opacity < 0.95),
    fades.join(" "),
  ).toBe(true);
});
