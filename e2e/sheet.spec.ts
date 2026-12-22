import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

const phone = () => test.info().project.name === "phone";
/** Clips play ten times faster, so a step is over in about a second. */
const hurry = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test("the header buttons show their names, and the picture is big enough to see him", async ({
  page,
}) => {
  await start(page, garden);
  // Measured once the picked card has finished growing into the scene.
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
  for (const name of ["Sound on", "Two screens", "Start again"])
    await expect(page.getByRole("button", { name }).getByText(name)).toBeVisible();
  const picture = await box(page, ".picture");
  const height = page.viewportSize()!.height;
  // On a phone the sides are cropped to make him bigger; a laptop shows the whole picture.
  if (phone()) expect(picture.height / height).toBeGreaterThan(0.34);
  else expect(picture.width / picture.height).toBeCloseTo(1.75, 1);
});

test("his notebook and its five stamps are always in view, and it opens while he writes", async ({
  page,
}) => {
  await hurry(page);
  await start(page, garden);
  const [dig, plant] = garden.steps;
  const book = page.locator(".notebook");
  const stamps = book.locator(".stamps i");
  const list = book.locator("ol");

  if (!phone()) {
    await expect(book.locator(".pull")).toBeHidden();
    await expect(list).toBeVisible();
    await page.getByRole("button", { name: dig.taps[0] }).click();
    await expect(list.locator("li").first()).toHaveAttribute("data-done", "");
    return;
  }
  await expect(stamps).toHaveCount(5);
  await expect(book.locator(".stamps i[data-done]")).toHaveCount(0);
  await expect(book.getByRole("heading", { name: garden.title })).toBeInViewport();
  await expect(list).toBeHidden();
  // Closed, it covers none of the ways to answer him.
  const last = await box(page, ".taps .quiet");
  expect(last.y + last.height).toBeLessThanOrEqual((await box(page, ".notebook")).y);

  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(book).toHaveAttribute("data-open", "");
  await expect(list).toBeInViewport();
  await expect(book.locator(".stamps i[data-done]")).toHaveCount(1);
  await expect(page.locator(".picture")).toBeInViewport({ ratio: 1 });

  const pull = book.getByRole("button", { name: /his notebook/ });
  await expect(pull).toHaveAttribute("aria-expanded", "true");
  await pull.click();
  await expect(book).not.toHaveAttribute("data-open");
  await expect(pull).toHaveAttribute("aria-expanded", "false");
  await pull.click();
  await expect(book).toHaveAttribute("data-open", "");

  // Left open by hand, it still closes at the next step, so it never covers the question.
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
  await expect(book).not.toHaveAttribute("data-open");
  await pull.click();
  await expect(book).toHaveAttribute("data-open", "");
  await expect(list).toBeVisible();
});
