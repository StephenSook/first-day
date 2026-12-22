import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { garden } from "../jobs/garden";
import { start } from "./start";

/** The local backend these tests run against (playwright.config.ts), never a cloud deployment. */
const local = new ConvexHttpClient("http://127.0.0.1:3210");

test("a screen still holding an erased visit's keys starts a new visit, and the old film link stays empty", async ({
  page,
}) => {
  const [dig] = garden.steps;
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
  const old = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string; filmKey: string },
  );
  // The page shows the note before the server has it, so wait until the server holds the visit.
  await expect.poll(() => local.query(api.visits.get, { token: old.token })).not.toBeNull();

  // The visit is erased on another screen. This one still holds its keys and answers again.
  await local.mutation(api.visits.erase, { token: old.token });
  await page.getByRole("button", { name: dig.taps[0] }).click({ timeout: 15_000 });

  // The keys are refused, so this screen starts over with new ones, like Start again.
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  const now = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string; filmKey: string },
  );
  expect(now.token).not.toBe(old.token);
  expect(now.filmKey).not.toBe(old.filmKey);
  await expect(page.locator(".trouble")).toHaveCount(0);
  // The new visit works.
  await page.getByRole("button", { name: garden.title }).click();
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect.poll(() => local.query(api.visits.get, { token: now.token })).not.toBeNull();
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
  await expect(page.locator(".trouble")).toHaveCount(0);
  // Nothing came back under the old keys, so a film link sent earlier never shows a newer visit.
  expect(await local.query(api.visits.get, { token: old.token })).toBeNull();
  expect(await local.query(api.visits.film, { filmKey: old.filmKey })).toBeNull();
});
