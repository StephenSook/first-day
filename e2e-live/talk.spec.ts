import { expect, test } from "@playwright/test";
import { garden } from "../convex/jobs/garden";

// Uses the real AssemblyAI service, so it runs by hand and never in CI.
test("somebody talks, the words appear, and he acts on them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  await page.goto("/");
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("dialog")).toContainText("Is everyone happy to be heard?");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ask.png` });
  await page.getByRole("button", { name: "Yes, start listening" }).click();
  const started = Date.now();
  await expect(page.getByRole("button", { name: "Listening" })).toBeVisible({ timeout: 10_000 });
  console.log("microphone open after ms", Date.now() - started);
  await expect(page.getByLabel("What did he get wrong?")).not.toHaveValue("", { timeout: 15_000 });
  console.log("first words after ms", Date.now() - started);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hearing.png` });
  await expect(page.getByLabel("His notebook")).toContainText("metal end", { timeout: 15_000 });
  console.log("written down after ms", Date.now() - started);
  console.log("notebook:", await page.getByLabel("His notebook").innerText());
  await expect(page.locator(".says")).toContainText(garden.steps[1].doing, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Listening" })).toBeVisible();
  await page.getByRole("button", { name: "Listening" }).click();
  await expect(page.getByRole("button", { name: "Talk" })).toBeVisible();
  expect(errors).toEqual([]);
});
