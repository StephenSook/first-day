import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

/** Clips play ten times faster, so the wrong clip ends in half a second. */
const hurry = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });
const animation = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => getComputedStyle(el).animationName);

test("while he waits to be told, the scene breathes; once told, it stops", async ({ page }) => {
  await hurry(page);
  await start(page, garden);
  const [dig] = garden.steps;
  await expect(page.locator(".stage[data-idle]")).toHaveCount(1, { timeout: 10_000 });
  expect(await animation(page, ".picture video.on")).toBe("breathe");
  expect(await animation(page, ".says")).toBe("bob");

  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".picture video.on")).toHaveAttribute("data-clip", `${dig.key}-right`, {
    timeout: 10_000,
  });
  await expect(page.locator(".stage[data-idle]")).toHaveCount(0);
});

test("with less motion asked for, nothing breathes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, garden);
  await expect(page.locator(".picture img")).toBeVisible();
  // Still pictures stand in for clips; give the step time to have "ended".
  await page.waitForTimeout(4000);
  await expect(page.locator(".stage[data-idle]")).toHaveCount(0);
  expect(await animation(page, ".says")).toBe("none");
});
