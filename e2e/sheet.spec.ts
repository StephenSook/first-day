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
/** Waits for the sheet to finish sliding and the page to stop scrolling. */
const settled = async (page: Page) => {
  await page
    .locator(".notebook")
    .evaluate((el) => Promise.all(el.getAnimations().map((motion) => motion.finished)));
  await expect
    .poll(async () => {
      const before = await page.evaluate(() => scrollY);
      await page.waitForTimeout(150);
      return (await page.evaluate(() => scrollY)) === before;
    })
    .toBe(true);
};
/** The sheet never covers him: its top is at or below the bottom of the picture. */
const clear = async (page: Page, label: string) => {
  const picture = await box(page, ".picture");
  expect((await box(page, ".notebook")).y, label).toBeGreaterThanOrEqual(
    picture.y + picture.height - 1,
  );
};

test("the header buttons show their names, and the picture is big enough to see him", async ({
  page,
}) => {
  await start(page, garden);
  // Measured once the picked card has finished growing into the scene.
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
  for (const name of ["Turn sound off", "Two screens", "Start again"])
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
  // Escape closes it from anywhere, even when it opened by itself and the keyboard is elsewhere.
  await page.keyboard.press("Escape");
  await expect(book).not.toHaveAttribute("data-open");
  await pull.click();
  await expect(book).toHaveAttribute("data-open", "");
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
  // A small phone, a phone on its side (too little room, so it stays shut), and a laptop at 200%.
  for (const { width, height, opens } of [
    { width: 320, height: 568, opens: true },
    { width: 844, height: 390, opens: false },
    { width: 720, height: 450, opens: true },
  ]) {
    await page.setViewportSize({ width, height });
    await start(page, garden);
    await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
    await page.getByRole("button", { name: dig.taps[0] }).click();
    await expect(book.locator(".stamps i[data-done]")).toHaveCount(1);
    const label = `${width}x${height}`;
    // Answering from under the picture, he still does it right in full view.
    await expect(page.locator(".picture"), label).toBeInViewport({ ratio: 1 });
    await settled(page);
    await clear(page, label);
    expect(await book.getAttribute("data-open"), label).toBe(opens ? "" : null);
    // Where it does open, the new note is the line in view.
    if (opens) await expect(book.locator("li").first().locator("p"), label).toBeInViewport();
    await page.getByRole("button", { name: "Start again" }).click();
  }
});

test("on a short phone, every short answer shows above his notebook, not under it", async ({
  page,
}) => {
  await hurry(page);
  /** True when nothing covers the button's middle or its bottom edge: a person sees it whole. */
  const uncovered = (el: Element) => {
    const r = el.getBoundingClientRect();
    return [r.y + r.height / 2, r.bottom - 2].every((y) => {
      const hit = document.elementFromPoint(r.x + r.width / 2, y);
      return !!hit && el.contains(hit);
    });
  };
  // One visit (the suite shares one limit on new visits). An iPhone 15 Pro in Safari, whose short
  // answers sat under the sheet (2026-12-23), shows every answer for steps 1 and 2. Then the smallest
  // phone the layout supports, with no room for all of it: for step 3 his words and the picture stay
  // in view and the first answer shows. The test never scrolls: the page has to.
  await page.setViewportSize({ width: 393, height: 659 });
  await start(page, garden);
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
  for (const [k, step] of garden.steps.slice(0, 3).entries()) {
    const all = k < 2;
    if (!all) await page.setViewportSize({ width: 320, height: 568 });
    const taps = page.locator(".tell .taps button");
    await expect(taps.first()).toHaveText(step.taps[0], { timeout: 20_000 });
    await expect(taps.first()).toBeEnabled({ timeout: 20_000 });
    await settled(page);
    const label = `${page.viewportSize()!.width}x${page.viewportSize()!.height} step ${k + 1}`;
    await expect(page.locator(".says"), label).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".picture"), label).toBeInViewport({ ratio: 1 });
    for (const tap of all ? await taps.all() : [taps.first()])
      expect(await tap.evaluate(uncovered), `${label} "${await tap.innerText()}"`).toBe(true);
    // Step 2's answer is given at the small size, so step 3 arrives there.
    if (k === 1) await page.setViewportSize({ width: 320, height: 568 });
    if (k < 2) await taps.first().click();
  }
});

test("on a tablet, on its side or upright, his notebook sits beside him in full", async ({
  page,
}) => {
  test.skip(phone(), "A tablet gets the wide layout; phones are checked above.");
  // Two iPads on their sides, an iPad Pro both ways, and the narrowest window with the wide layout.
  for (const [width, height] of [
    [1024, 768],
    [1180, 820],
    [1366, 1024],
    [1024, 1366],
    [961, 1200],
  ]) {
    await page.setViewportSize({ width, height });
    await start(page, garden);
    await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
    const label = `${width}x${height}`;
    await expect(page.locator(".notebook"), label).toBeInViewport({ ratio: 1 });
    const stage = await box(page, ".stage");
    expect(stage.x, label).toBeGreaterThanOrEqual(0);
    expect(stage.x + stage.width, label).toBeLessThanOrEqual(width);
    await page.getByRole("button", { name: "Start again" }).click();
  }
});

test("on a short screen, each new note is the line in view as the sheet opens", async ({
  page,
}) => {
  await hurry(page);
  await page.setViewportSize({ width: 720, height: 450 });
  await start(page, garden);
  const book = page.locator(".notebook");
  for (const [i, step] of garden.steps.entries()) {
    await expect(page.locator(".says")).toContainText(step.doing, { timeout: 15_000 });
    await page.getByRole("button", { name: step.taps[0] }).click();
    await expect(book.locator(".stamps i[data-done]")).toHaveCount(i + 1);
    await expect(book).toHaveAttribute("data-open", "");
    await settled(page);
    await expect(book.locator(`li:nth-child(${i + 1}) > p`).last(), `step ${i + 1}`).toBeInViewport(
      {
        ratio: 0.9,
      },
    );
  }
});

test("turned on its side while the notebook is open, it shuts so it does not cover him", async ({
  page,
}) => {
  test.skip(!phone(), "Only a phone turns.");
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, garden);
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
  const book = page.locator(".notebook");
  await page.getByRole("button", { name: garden.steps[0].taps[0] }).click();
  await expect(book).toHaveAttribute("data-open", "");
  await settled(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(book).not.toHaveAttribute("data-open");
  await settled(page);
  // Only its strip is left at the bottom.
  expect((await box(page, ".notebook")).y).toBeGreaterThanOrEqual(390 - 61);
});

test("while it listens, a way to stop it is always in view, and problems show above the notebook", async ({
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
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".trouble")),
    [trouble.x + trouble.width / 2, trouble.y + trouble.height - 3],
  );
  expect(onTop).toBe(true);
  if (phone())
    expect(trouble.y + trouble.height).toBeLessThanOrEqual((await box(page, ".notebook")).y);

  await page.getByRole("button", { name: "Talk" }).click();
  const key = page.getByRole("button", { name: "One second" });
  await expect(key).toBeVisible();
  if (!phone()) {
    // On a laptop nothing covers the key, and it stops listening itself.
    await key.click();
    await expect(page.getByRole("button", { name: "Talk" })).toHaveAttribute("data-ears", "off");
    return;
  }
  // On a phone the open notebook can cover the key, so the notebook's strip can stop it too.
  await page.getByRole("button", { name: garden.steps[0].taps[0] }).click();
  await expect(page.locator(".notebook")).toHaveAttribute("data-open", "");
  const stop = page.locator(".notebook").getByRole("button", { name: "Stop listening" });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Talk" })).toHaveAttribute("data-ears", "off");
  // The button is gone, so the keyboard lands on the notebook's handle, not the top of the page.
  await expect(page.locator(".notebook .pull")).toBeFocused();
});
