import { expect, test } from "@playwright/test";
import { JOBS } from "../jobs";

test("the front page leads to how he was made, and it shows every job's pictures and clips", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  const clips: string[] = [];
  page.on("request", (request) => request.url().endsWith(".mp4") && clips.push(request.url()));

  await page.goto("/");
  await page.getByRole("link", { name: "How he was made" }).click();
  await expect(page).toHaveURL(/\/made$/);
  await expect(page.getByRole("heading", { level: 1, name: "How he was made" })).toBeVisible();
  await expect(page).toHaveTitle("How he was made · First Day");
  // The title comes first on every screen size, above the numbers.
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  const numbers = await page.locator(".tiles").boundingBox();
  expect(title!.y).toBeLessThan(numbers!.y);

  // The numbers come from the ledger; the unit test pins them. Here they only have to be shown.
  const tiles = page.locator(".tiles > div");
  await expect(tiles).toHaveCount(4);
  await expect(tiles.filter({ hasText: "Charged by Hedra" })).toContainText(/\$\d+\.\d\d/);

  for (const job of JOBS) {
    const section = page.getByRole("region", { name: job.title });
    // The first picture, then each step done wrong and done right.
    await expect(section.locator("figure")).toHaveCount(1 + job.steps.length * 2);
    await expect(section.locator("video")).toHaveCount(job.steps.length * 2);
  }

  // The clips wait to be played, so the page asks for no clip until somebody presses play.
  const first = page.locator(".shots img").first();
  await first.scrollIntoViewIfNeeded();
  await expect
    .poll(() => first.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect(clips).toEqual([]);

  await page.getByRole("link", { name: "First Day" }).click();
  await expect(page.getByRole("button", { name: JOBS[0].title })).toBeVisible();
  expect(errors).toEqual([]);
});
