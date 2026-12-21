import { expect, test, type Locator } from "@playwright/test";
import { start } from "./start";

const SUN = "rgb(243, 189, 47)";
const background = (key: Locator) => key.evaluate((el) => getComputedStyle(el).backgroundColor);
const motion = (key: Locator) => key.evaluate((el) => getComputedStyle(el).transitionDuration);

test("Talk is the main key until there are words in the box, then Tell him is", async ({
  page,
}) => {
  await start(page);
  const talk = page.getByRole("button", { name: "Talk" });
  const tell = page.getByRole("button", { name: "Tell him" });
  await expect.poll(() => background(talk)).toBe(SUN);
  expect(await background(tell)).not.toBe(SUN);

  await page.getByLabel("What did he get wrong?").fill("That's the wrong hole");
  await expect.poll(() => background(tell)).toBe(SUN);
  expect(await background(talk)).not.toBe(SUN);

  await page.getByLabel("What did he get wrong?").fill("  ");
  await expect.poll(() => background(talk)).toBe(SUN);
});

test("keys move only for people who have not asked for less motion", async ({ page }) => {
  await start(page);
  const tell = page.getByRole("button", { name: "Tell him" });
  expect(await motion(tell)).not.toMatch(/^0s(, 0s)*$/);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => motion(tell)).toMatch(/^0s(, 0s)*$/);
});
