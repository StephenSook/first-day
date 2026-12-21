import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

test("the right clip fades in over the wrong one, which then goes", async ({ page }) => {
  // Notes each time a clip is held under the one fading in.
  await page.addInitScript(() => {
    const held: string[] = [];
    Object.assign(window, { held });
    new MutationObserver(() => {
      const was = document.querySelector<HTMLVideoElement>(".picture video.was");
      const on = document.querySelector<HTMLVideoElement>(".picture video.on");
      const pair = `${was?.dataset.clip} under ${on?.dataset.clip}`;
      if (was && held.at(-1) !== pair) held.push(pair);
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
  const held = await page.evaluate(() => (window as unknown as { held: string[] }).held);
  expect(held).toContain(`${dig.key}-wrong under ${dig.key}-right`);
});
