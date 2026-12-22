import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { garden } from "../jobs/garden";
import { start } from "./start";
import { between } from "./wire";

/** The local backend these tests run against (playwright.config.ts), never a cloud deployment. */
const local = new ConvexHttpClient("http://127.0.0.1:3210");

// A fake microphone, so the page gets as far as asking the server for a listening token.
test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("talking on a screen whose visit was erased starts a new visit", async ({ page }) => {
  const [dig, plant] = garden.steps;
  const wire = await between(page);
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const old = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string },
  );
  await expect.poll(() => local.query(api.visits.get, { token: old.token })).not.toBeNull();
  // The visit is erased on another screen. Before this one hears of it, somebody presses Talk.
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
  wire.hold();
  await local.mutation(api.visits.erase, { token: old.token });

  await page.getByRole("button", { name: "Talk" }).click();
  await page.getByRole("button", { name: "Yes, start listening" }).click();
  // The server won't open the microphone for an erased visit, so the screen starts over.
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible({ timeout: 15_000 });
  wire.release();
  const now = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string },
  );
  expect(now.token).not.toBe(old.token);
});
