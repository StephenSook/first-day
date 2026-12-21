import { expect, test } from "@playwright/test";
import { garden } from "../convex/jobs/garden";

const [dig, plant] = garden.steps;

test("a clip that won't load turns into a picture, and the visit goes on", async ({ page }) => {
  await page.route("**/clips/1-dig-right.mp4", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator('.picture img[src$="1-dig-right.webp"]')).toBeVisible();
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
});

test("a half-typed answer does not carry over when the other screen answers first", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Two screens" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  const other = await context.newPage();
  await other.goto("/");
  await page.getByLabel("What did he get wrong?").fill("Use the metal end");
  await other.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 25_000 });
  await expect(page.getByLabel("What did he get wrong?")).toHaveValue("");
});

test("a second visit in another tab leaves this tab's visit alone", async ({ page, context }) => {
  await page.goto("/");
  await page.getByLabel("What did he get wrong?").fill("I like your apron");
  await page.getByRole("button", { name: "Tell him" }).click();
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");

  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByLabel("His notebook")).toContainText("I like your apron");
  await other.getByRole("button", { name: "Start again" }).click();
  await expect(other.getByLabel("His notebook")).not.toContainText("I like your apron");

  await page.reload();
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");
});
