import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";

test("the live site runs a whole visit and erases it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (answer) => {
    if (answer.status() >= 400) errors.push(`${answer.status()} ${answer.url()}`);
  });
  await page.goto("/");
  await page.getByRole("button", { name: garden.title }).click();
  for (const { doing, taps } of garden.steps) {
    await expect(page.locator(".says")).toContainText(doing, { timeout: 20_000 });
    await page.getByRole("button", { name: taps[0], exact: true }).click();
    await expect(page.getByLabel("His notebook")).toContainText(taps[0]);
  }
  await expect(page.getByLabel("The card")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Erase all of it" }).click();
  await page.getByRole("button", { name: "Yes, erase it" }).click();
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  expect(errors).toEqual([]);
});
