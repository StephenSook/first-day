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
  // Escape closes it too, and leaves the keyboard on its handle.
  await page.keyboard.press("Escape");
  await expect(book).not.toHaveAttribute("data-open");
  await expect(pull).toBeFocused();
  await pull.click();
  await expect(book).toHaveAttribute("data-open", "");

  // Left open by hand, it still closes at the next step, so it never covers the question.
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
  await expect(book).not.toHaveAttribute("data-open");
  await pull.click();
  await expect(book).toHaveAttribute("data-open", "");
  await expect(list).toBeVisible();
});

test("opening by itself, the notebook never covers him, even on a short or sideways screen", async ({
  page,
}) => {
  const [dig] = garden.steps;
  const book = page.locator(".notebook");
  // A small phone, a phone on its side, and a laptop at 200% zoom.
  for (const size of [
    { width: 320, height: 568 },
    { width: 844, height: 390 },
    { width: 720, height: 450 },
  ]) {
    await page.setViewportSize(size);
    await start(page, garden);
    await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("button", { name: dig.taps[0] }).click();
    await expect(book.locator(".stamps i[data-done]")).toHaveCount(1);
    const label = `${size.width}x${size.height}`;
    // Answering from under the picture, he still does it right in full view.
    await expect(page.locator(".picture"), label).toBeInViewport({ ratio: 1 });
    // Measured once the sheet has finished sliding and the page has stopped scrolling.
    await book.evaluate((el) => Promise.all(el.getAnimations().map((motion) => motion.finished)));
    await expect
      .poll(async () => {
        const before = await page.evaluate(() => scrollY);
        await page.waitForTimeout(150);
        return (await page.evaluate(() => scrollY)) === before;
      }, label)
      .toBe(true);
    const picture = await box(page, ".picture");
    const sheet = await box(page, ".notebook");
    expect(sheet.y, label).toBeGreaterThanOrEqual(picture.y + picture.height - 1);
    // Where it does open, the new note is the line in view.
    if (await book.getAttribute("data-open")) {
      await expect(book.locator("li").first().locator("p"), label).toBeInViewport();
    }
    await page.getByRole("button", { name: "Start again" }).click();
  }
});

test("while it listens, Stop listening is in the header, and problems show above the notebook", async ({
  page,
}) => {
  // The microphone refuses the first time, then never answers, so it stays on its way.
  await page.addInitScript(() => {
    let asked = 0;
    navigator.mediaDevices.getUserMedia = () =>
      asked++
        ? new Promise<MediaStream>(() => undefined)
        : Promise.reject(new DOMException("No", "NotAllowedError"));
  });
  await start(page, garden);
  await page.getByRole("button", { name: "Talk" }).click();
  await page.getByRole("button", { name: "Yes, start listening" }).click();
  await expect(page.locator(".trouble")).toHaveText(
    "The browser is blocking the microphone. Typing works.",
  );
  // Nothing is drawn over the message, and on a phone it sits above the notebook's strip.
  const trouble = await box(page, ".trouble");
  const onTop = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest(".trouble") !== null,
    [trouble.x + trouble.width / 2, trouble.y + trouble.height - 3],
  );
  expect(onTop).toBe(true);
  if (phone())
    expect(trouble.y + trouble.height).toBeLessThanOrEqual((await box(page, ".notebook")).y);

  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("button", { name: "One second" })).toBeVisible();
  // On a phone the notebook can cover the question, so the header has a way to stop too.
  if (phone()) await expect(page.getByRole("button", { name: "Stop listening" })).toBeInViewport();
});
