import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { fence } from "../jobs/fence";

/** Notes where the scene's picture is on every frame from the moment it exists. */
const watchPicture = (page: Page) =>
  page.addInitScript(() => {
    const frames: { x: number; y: number; w: number; h: number }[] = [];
    Object.assign(window, { frames });
    const look = () => {
      const p = document.querySelector(".picture")?.getBoundingClientRect();
      if (p) frames.push({ x: p.left, y: p.top, w: p.width, h: p.height });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
const frames = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { frames: { x: number; y: number; w: number; h: number }[] }).frames,
  );

test("the job cards land one after another, and the picked card grows into the scene", async ({
  page,
}) => {
  await watchPicture(page);
  await page.goto("/");
  const cards = page.locator(".jobs li");
  await expect(cards).toHaveCount(3);
  const looks = await cards.evaluateAll((all) =>
    all.map((li) => `${getComputedStyle(li).animationName} ${getComputedStyle(li).animationDelay}`),
  );
  expect(looks).toEqual(["land 0s", "land 0.075s", "land 0.15s"]);

  const pick = page.getByRole("button", { name: garden.title });
  await page.waitForTimeout(500);
  const card = (await pick.locator("img").boundingBox())!;
  await pick.click();
  await expect(page.locator(".world[data-arriving]")).toHaveCount(1);
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0, { timeout: 3000 });
  const [first] = await frames(page);
  const end = (await page.locator(".picture").boundingBox())!;
  // It starts on the card and ends as the scene.
  expect(Math.abs(first.x - card.x)).toBeLessThan(3);
  expect(Math.abs(first.w - card.width)).toBeLessThan(3);
  expect(end.width).toBeGreaterThan(card.width + 20);
  expect((await frames(page)).at(-1)).toMatchObject({ x: end.x, w: end.width });
});

test("asking for less motion while the scene grows puts it in place at once", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: garden.title }).click();
  await expect(page.locator(".world[data-arriving]")).toHaveCount(1);
  const growing = () => page.locator(".picture").evaluate((el) => el.getAnimations().length);
  // Still growing when less motion is asked for, and slowed tenfold, so the 600 ms grow can't end
  // by itself inside the window below however slow the runner is.
  const slowed = await page
    .locator(".picture")
    .evaluate((el) => el.getAnimations().map((a) => (a.playbackRate = 0.1)).length);
  expect(slowed).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Asked part way, it stops at once.
  await expect
    .poll(growing, {
      timeout: 250,
    })
    .toBe(0);
});

test("with less motion asked for, the cards and the scene simply appear", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watchPicture(page);
  await page.goto("/");
  expect(
    await page
      .locator(".jobs li")
      .first()
      .evaluate((li) => getComputedStyle(li).animationName),
  ).toBe("none");
  await page.getByRole("button", { name: garden.title }).click();
  await expect(page.locator(".picture")).toBeVisible();
  await expect(page.locator(".world[data-arriving]")).toHaveCount(0);
  // With nothing moving, the test can get here before the first frame with the picture is noted.
  await expect.poll(async () => (await frames(page)).length).toBeGreaterThan(0);
  const [first] = await frames(page);
  const end = (await page.locator(".picture").boundingBox())!;
  expect(Math.abs(first.x - end.x)).toBeLessThan(1);
  expect(Math.abs(first.w - end.width)).toBeLessThan(1);
});

for (const reduced of [false, true])
  test(`on a small screen, a job picked further down opens with him in view${reduced ? ", with less motion" : ""}`, async ({
    page,
  }) => {
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    else await watchPicture(page);
    // Where the card is at the moment of the click, which is where the scene grows from.
    await page.addInitScript(() =>
      document.addEventListener(
        "click",
        (event) => {
          const img = (event.target as Element).closest(".jobs button")?.querySelector("img");
          if (img) Object.assign(window, { clicked: img.getBoundingClientRect().toJSON() });
        },
        true,
      ),
    );
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    // The last card is below the fold, so reaching it scrolls the chooser down.
    const last = page.getByRole("button", { name: fence.title });
    await last.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await last.click();
    await expect(page.locator(".says")).toContainText(fence.steps[0].doing);
    await page.waitForTimeout(800);
    await expect(page.locator(".picture")).toBeInViewport({ ratio: 1 });
    // Back up from the chooser to his words. (A short phone then scrolls a little further down to
    // lift the answers above his notebook, never past his words; sheet.spec.ts checks that part.)
    await expect(page.locator(".says")).toBeInViewport({ ratio: 1 });
    if (reduced) return;
    // The growth still starts where the card was on screen, though the page moved under it.
    const [first] = await frames(page);
    const card = await page.evaluate(
      () =>
        (window as unknown as { clicked: { x: number; y: number; width: number; height: number } })
          .clicked,
    );
    expect(Math.abs(first.x - card.x)).toBeLessThan(3);
    expect(Math.abs(first.w - card.width)).toBeLessThan(3);
    expect(Math.abs(first.y + first.h / 2 - (card.y + card.height / 2))).toBeLessThan(3);
  });
