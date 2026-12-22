import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import { garden } from "../jobs/garden";
import { start } from "./start";
import { between } from "./wire";

/** The local backend these tests run against (playwright.config.ts), never a cloud deployment. */
const local = new ConvexHttpClient("http://127.0.0.1:3210");

test("a screen still holding an erased visit's keys starts a new visit, and the old film link stays empty", async ({
  page,
}) => {
  const [dig, plant] = garden.steps;
  const wire = await between(page);
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
  const old = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string; filmKey: string },
  );
  // The page shows the note before the server has it, so wait until the server holds the visit.
  await expect.poll(() => local.query(api.visits.get, { token: old.token })).not.toBeNull();

  // The visit is erased on another screen. Before this one hears of it, it answers the next step.
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
  wire.hold();
  await local.mutation(api.visits.erase, { token: old.token });
  await page.getByRole("button", { name: plant.taps[0] }).click();
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  wire.release();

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

test("an answer to a visit already left can't start the new one over", async ({ page }) => {
  const [dig, plant] = garden.steps;
  const wire = await between(page);
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const keysNow = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string });
  const first = await keysNow();
  await expect.poll(() => local.query(api.visits.get, { token: first.token })).not.toBeNull();

  // The visit is erased, and before the page hears of it, a correction goes out. Its "erased"
  // answer is held back.
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
  wire.hold();
  await local.mutation(api.visits.erase, { token: first.token });
  wire.holdNextTell();
  await page.getByRole("button", { name: plant.taps[0] }).click();
  await expect.poll(() => wire.held() !== undefined).toBe(true);

  // Meanwhile somebody starts again, and the new visit begins.
  await page.getByRole("button", { name: "Start again" }).click();
  wire.release();
  await page.getByRole("button", { name: garden.title }).click();
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const second = await keysNow();
  expect(second.token).not.toBe(first.token);
  await expect.poll(() => local.query(api.visits.get, { token: second.token })).not.toBeNull();

  // The old answer arrives late. The new visit stays.
  wire.held()!();
  await page.waitForTimeout(500);
  expect((await keysNow()).token).toBe(second.token);
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
});

test("a screen whose visit is erased elsewhere starts a new one without being told anything", async ({
  page,
}) => {
  const [dig] = garden.steps;
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const old = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string },
  );
  await expect.poll(() => local.query(api.visits.get, { token: old.token })).not.toBeNull();
  await local.mutation(api.visits.erase, { token: old.token });
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  await expect(page.locator(".trouble")).toHaveCount(0);
});

test("a second screen whose visit is erased by the first starts a new visit", async ({
  page,
  browser,
}) => {
  const [dig] = garden.steps;
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const first = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string; filmKey: string },
  );
  await expect.poll(() => local.query(api.visits.get, { token: first.token })).not.toBeNull();

  const phone = await (await browser.newContext()).newPage();
  await phone.goto(`/#with=${first.token}.${first.filmKey}`);
  // The phone is on the same visit: the first step's note is in its notebook too.
  await expect(phone.locator(".notebook li").first()).toHaveAttribute("data-done", "");

  await page.getByRole("button", { name: "Start again" }).click();
  await local.mutation(api.visits.erase, { token: first.token });
  // The phone does not wait for ever on a visit that is gone: it starts its own.
  await expect(phone.getByRole("button", { name: garden.title })).toBeVisible({ timeout: 15_000 });
  const own = await phone.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string; joined: boolean },
  );
  expect(own.token).not.toBe(first.token);
  expect(own.joined).toBe(false);
  await phone.context().close();
});

test("a browser reopened on an erased visit starts a new one before he says anything", async ({
  page,
  context,
}) => {
  const [dig] = garden.steps;
  await start(page, garden);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  const kept = await page.evaluate(
    () => JSON.parse(localStorage.getItem("first-day")!) as { token: string; job: string },
  );
  expect(kept.job).toBe(garden.slug);
  await expect.poll(() => local.query(api.visits.get, { token: kept.token })).not.toBeNull();
  await local.mutation(api.visits.erase, { token: kept.token });
  await page.close();

  // A new tab has no copy of its own, so it reads the browser's: the erased visit.
  const again = await context.newPage();
  // Notes whether he ever speaks on this page, even for a moment.
  await again.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector(".says")) Object.assign(window, { spoke: true });
    }).observe(document, { childList: true, subtree: true });
  });
  await again.goto("/");
  await expect(again.getByRole("button", { name: garden.title })).toBeVisible();
  expect(await again.evaluate(() => "spoke" in window)).toBe(false);
  // The browser no longer keeps the erased visit's keys.
  expect(await again.evaluate(() => localStorage.getItem("first-day"))).toBeNull();
  const own = await again.evaluate(
    () => JSON.parse(sessionStorage.getItem("first-day")!) as { token: string },
  );
  expect(own.token).not.toBe(kept.token);
});
