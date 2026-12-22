import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

// The screens a family meets are checked against WCAG 2.2 A and AA with axe, on the laptop and
// the phone: the job chooser, a visit, the two-screen panel, the microphone question, the finale,
// the film page, a waiting second screen, a film link that leads nowhere, and how he was made. The
// texting form is off in this local backend, so it is not scanned. axe cannot judge the contrast
// of text drawn over a playing film, so this does not cover that; everything else must pass here.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

/**
 * Waits until every animation that ends has ended, so axe reads the screen a person reads: a
 * scene that is still fading in would fail on contrast for a moment nobody reads it in.
 */
async function settle(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const moving = document
            .getAnimations()
            .filter(
              (a) =>
                a.effect?.getComputedTiming().iterations !== Infinity && a.playState !== "finished",
            );
          await Promise.all(moving.map((a) => a.finished.catch(() => undefined)));
          return moving.length;
        }),
      { timeout: 10_000 },
    )
    .toBe(0);
}

async function expectAccessible(page: Page, screen: string) {
  await settle(page);
  const { violations, passes } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  // A scan that checked nothing would pass too.
  expect(passes.length, `${screen}: axe ran no checks`).toBeGreaterThan(5);
  const found = violations.map(
    ({ id, impact, nodes }) =>
      `${id} (${impact}): ${nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(found, `${screen} has accessibility problems`).toEqual([]);
}

/** Clips play ten times faster, so a step is over in about a second. */
const hurry = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });

test("the job chooser and the evidence page pass", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  await expectAccessible(page, "the job chooser");
  await page.goto("/made");
  await expect(page.locator("main")).toBeVisible();
  await expectAccessible(page, "how he was made");
});

test("a visit, its panels, the finale and the film page pass", async ({ page }) => {
  await hurry(page);
  await start(page, garden);
  await expect(page.locator(".says")).toContainText(garden.steps[0].doing, { timeout: 15_000 });
  await expectAccessible(page, "a visit");

  await page.getByRole("button", { name: "Two screens" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page, "the two-screen panel");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("dialog", { name: "Is everyone happy to be heard?" })).toBeVisible();
  await expectAccessible(page, "the microphone question");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  for (const step of garden.steps) {
    await expect(page.locator(".says")).toContainText(step.doing, { timeout: 15_000 });
    await page.getByRole("button", { name: step.taps[0] }).click();
  }
  await expect(page.getByRole("button", { name: "Send the film" })).toBeVisible({
    timeout: 20_000,
  });
  await expectAccessible(page, "the finale");

  const { filmKey } = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { filmKey: string },
  );
  await page.goto(`/film#${filmKey}`);
  await expect(page.locator(".card")).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page, "the film page");
});

test("a second screen waiting for the first, and a film link that leads nowhere, pass", async ({
  page,
}) => {
  // Keys of a visit nobody has started: the second screen waits for the first.
  const keys = () => crypto.randomUUID();
  await page.goto(`/#with=${keys()}.${keys()}`);
  await expect(page.getByText("Waiting for the other screen to start.")).toBeVisible({
    timeout: 15_000,
  });
  await expectAccessible(page, "a waiting second screen");
  await page.goto(`/film#${keys()}`);
  await expect(page.getByText("This film isn't here any more.")).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page, "a film link that leads nowhere");
});
