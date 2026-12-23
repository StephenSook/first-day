import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

const SHOTS = process.env.SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
};

/** Clips are five seconds long. This plays them ten times faster so the whole visit fits a test. */
const hurry = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });

/** Notes every painted frame in which no clip has a picture to show. */
const watchForGaps = (page: Page) =>
  page.addInitScript(() => {
    const seen = window as unknown as { gaps: string[]; frames: number };
    seen.gaps = [];
    seen.frames = 0;
    const loaded = (url: string) => {
      const [file] = performance.getEntriesByName(url) as PerformanceResourceTiming[];
      return !!file?.responseEnd;
    };
    const look = () => {
      const on = document.querySelector<HTMLVideoElement>(".picture video.on");
      if (on) {
        seen.frames++;
        // A clip with no frame yet shows its stand-in picture, if that picture has arrived.
        // While it seeks, it goes on showing its last frame.
        if (on.readyState < 2 && !on.seeking && !loaded(on.poster))
          seen.gaps.push(on.dataset.clip!);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

test("a whole visit: five corrections, the film, the card and the link", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  if (!SHOTS) await hurry(page);
  await watchForGaps(page);

  await page.goto("/");
  await shot(page, "0-pick-a-job");
  await page.getByRole("button", { name: garden.title }).click();
  await expect(page.getByText(garden.steps[0].doing)).toBeVisible();
  if (SHOTS) await page.waitForTimeout(4500);
  await shot(page, "1-first-look");

  const box = page.getByLabel("What did he get wrong?");
  await box.fill("I like your apron");
  await page.getByRole("button", { name: "Tell him" }).click();
  await expect(page.getByText("So which bit do I change?")).toBeVisible();
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");
  await shot(page, "2-aside");

  const said = [
    "Turn it round, love, use the metal end",
    garden.steps[1].taps[0],
    garden.steps[2].taps[0],
    garden.steps[3].taps[0],
    garden.steps[4].taps[1],
  ];
  for (const [step, words] of said.entries()) {
    await expect(page.locator(".says")).toContainText(
      step ? garden.steps[step].doing : "So which bit",
      { timeout: 15_000 },
    );
    if (step) {
      await page.getByRole("button", { name: words }).click();
    } else {
      await box.fill(words);
      await box.press("Enter");
    }
    await expect(page.locator(".says")).toContainText(/write that down/);
    await expect(page.getByLabel("His notebook")).toContainText(words);
    if (step === 0) await shot(page, "3-writes-it-down");
    if (step === 0 && SHOTS) await page.waitForTimeout(5400);
    if (step === 0) await shot(page, "4-does-it-right");
    if (step === 3) await shot(page, "5-fourth-step");
  }

  const card = page.getByLabel("The card");
  await expect(card).toBeVisible({ timeout: 15_000 });
  for (const words of said) await expect(card).toContainText(words);
  await page.getByLabel("Who taught him?").fill("Grandad");
  await page.getByRole("button", { name: "Put it on the card" }).click();
  await expect(card).toContainText("as told by Grandad");
  if (SHOTS) await page.waitForTimeout(2500);
  await shot(page, "6-film-and-card");

  // He never disappears between two clips.
  const { gaps, frames } = await page.evaluate(() => {
    const { gaps, frames } = window as unknown as { gaps: string[]; frames: number };
    return { gaps, frames };
  });
  expect(frames).toBeGreaterThan(100);
  // The first page load may paint once or twice before any picture has arrived.
  expect(gaps.filter((clip) => clip !== "1-dig-wrong")).toEqual([]);

  // The link opens the film for somebody with nothing saved in their browser.
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("first-day")!));
  const guest = await context.browser()!.newContext();
  const other = await guest.newPage();
  await other.goto(`/film#${kept.filmKey}`);
  await expect(other.getByLabel("The card")).toContainText("Turn it round, love");
  await expect(other.getByLabel("What did he get wrong?")).toHaveCount(0);
  await shot(other, "7-film-link");
  await guest.close();

  await page.getByRole("button", { name: "Erase all of it" }).click();
  await page.getByRole("button", { name: "Yes, erase it" }).click();
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  expect(errors).toEqual([]);
});

test("two screens show the same moment", async ({ page, browser, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await hurry(page);
  await start(page);
  await page.getByRole("button", { name: "Two screens" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml,/);
  await shot(page, "8-two-screens");
  // The second screen opens the very link the dialog hands out, not one the test builds.
  await dialog.getByRole("button", { name: "Copy the link" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Link copied");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).origin).toBe(new URL(page.url()).origin);
  const token = /#with=([\w-]+)\./.exec(link)?.[1] ?? "";
  expect(token).not.toBe("");
  await dialog.getByRole("button", { name: "Close" }).click();

  const phone = await (await browser.newContext()).newPage();
  await hurry(phone);
  await phone.goto(link);
  await expect(phone.getByText(garden.steps[0].doing)).toBeVisible();
  expect(phone.url()).not.toContain(token);
  await phone.getByRole("button", { name: garden.steps[0].taps[0] }).click();
  await expect(page.getByLabel("His notebook")).toContainText(garden.steps[0].taps[0]);
  await expect(page.locator(".says")).toContainText(garden.steps[1].doing, { timeout: 15_000 });
  await phone.context().close();
});

test("somebody who asks for less motion gets pictures, and can still finish", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.locator(".picture img")).toHaveAttribute(
    "src",
    "/clips/garden/1-dig-wrong.webp",
  );
  await page.getByRole("button", { name: "Let him work it out" }).click();
  await expect(page.locator(".says")).toContainText(garden.steps[1].doing, { timeout: 15_000 });
});
