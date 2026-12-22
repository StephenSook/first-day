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
  // And they keep still: no lift under the pointer, no drop when pressed.
  await page.mouse.move(0, 0);
  const rest = (await tell.boundingBox())!.y;
  await tell.hover();
  expect((await tell.boundingBox())!.y).toBe(rest);
  await page.mouse.down();
  expect((await tell.boundingBox())!.y).toBe(rest);
  await page.mouse.up();
});

test("with motion allowed, a key lifts under the pointer", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "A phone has no pointer to hover with.");
  await start(page);
  const tell = page.getByRole("button", { name: "Tell him" });
  await page.mouse.move(0, 0);
  const rest = (await tell.boundingBox())!.y;
  await tell.hover();
  await expect.poll(async () => (await tell.boundingBox())!.y).toBeLessThan(rest);
});

test("while he is busy putting it right, the answer box takes no typing", async ({ page }) => {
  await start(page);
  const box = page.getByLabel("What did he get wrong?");
  await page.getByRole("button", { name: "The shovel is upside down" }).click();
  await expect(box).toHaveAttribute("readonly", "");
  await box.focus();
  await page.keyboard.type("lost words");
  await expect(box).toHaveValue("");
});
