import { expect, test, type Locator, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

/**
 * Where something sits on the page, not on the screen. The glide back to the top after the last
 * step can still be moving when the film starts, which moves everything on the screen at once.
 */
const onPage = (thing: Locator) =>
  thing.evaluate((el) => {
    const { top, height } = el.getBoundingClientRect();
    return { y: top + scrollY, height };
  });

/** Clips play ten times faster, so a step is over in about a second. */
const hurry = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });
/** Teaches him every step with its first tap, from `from` on. */
const teach = async (page: Page, from = 0, to = garden.steps.length) => {
  for (const step of garden.steps.slice(from, to)) {
    await expect(page.locator(".says")).toContainText(step.doing, { timeout: 15_000 });
    await page.getByRole("button", { name: step.taps[0] }).click();
  }
};
const lines = (page: Page) =>
  page
    .locator(".card li")
    .evaluateAll((all) =>
      all.map(
        (li) => `${getComputedStyle(li).animationName} ${getComputedStyle(li).animationDelay}`,
      ),
    );

test("the film opens on the job's name, then plays, and the card's lines are stamped in turn", async ({
  page,
}) => {
  await hurry(page);
  // Notes when the name goes up and when the film first plays after it.
  await page.addInitScript(() => {
    const seen = { title: 0, film: 0 };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (!seen.title && document.querySelector(".title-card")) seen.title = performance.now();
    }).observe(document, { subtree: true, childList: true });
    const note = () => {
      if (seen.title && !seen.film) seen.film = performance.now();
    };
    document.addEventListener("playing", note, true);
  });
  await start(page, garden);
  await teach(page);

  const title = page.locator(".title-card");
  await expect(title).toHaveText(garden.title, { timeout: 15_000 });
  expect(await title.evaluate((el) => getComputedStyle(el).animationName)).toBe("title");
  await expect(title).toHaveCount(0, { timeout: 10_000 });
  // The film waited the name's whole time before it played.
  const { title: up, film } = await page.evaluate(
    () => (window as unknown as { seen: { title: number; film: number } }).seen,
  );
  const hold = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--t-title")),
  );
  expect(hold).toBe(1400);
  expect(film - up).toBeGreaterThanOrEqual(hold - 100);

  expect(await lines(page)).toEqual([
    "press 1.4s",
    "press 1.52s",
    "press 1.64s",
    "press 1.76s",
    "press 1.88s",
  ]);
  // Answering the last step can leave the page scrolled down; the film comes back into view.
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);

  const again = page.getByRole("button", { name: "Watch again" });
  await expect(again).toBeVisible({ timeout: 15_000 });
  expect(await again.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/px 0px$/);
  // Watching again starts the film straight away, without the name.
  await again.click();
  await expect(page.locator(".film-words")).toBeVisible();
  await expect(title).toHaveCount(0);
});

test("with less motion asked for, the film starts at once and the card is simply there", async ({
  page,
}) => {
  await hurry(page);
  await start(page, garden);
  await teach(page, 0, 4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await teach(page, 4);

  await expect(page.locator(".film-words")).toBeVisible({ timeout: 15_000 });
  // Counted at once: a name shown by mistake would go by itself when the first step ends.
  expect(await page.locator(".title-card").count()).toBe(0);
  const all = await lines(page);
  expect(all).toHaveLength(5);
  expect(all.every((line) => line.startsWith("none"))).toBe(true);
});

test("asking for less motion while the name is up takes it away at once", async ({ page }) => {
  await hurry(page);
  await start(page, garden);
  await teach(page);
  const title = page.locator(".title-card");
  await expect(title).toBeVisible({ timeout: 15_000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Left alone, the name would stay up for more than a second yet.
  await expect(title).toHaveCount(0, { timeout: 500 });
  await expect(page.locator(".film-words")).toBeVisible();
});

test("leaving while the job's name is up stops the film cleanly", async ({ page }) => {
  await hurry(page);
  // Notes every time any clip is asked to play, so a timer left running after leaving shows up.
  await page.addInitScript(() => {
    const plays: number[] = [];
    Object.assign(window, { plays });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      plays.push(performance.now());
      return play.call(this);
    };
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await start(page, garden);
  await teach(page);

  await expect(page.locator(".title-card")).toHaveText(garden.title, { timeout: 15_000 });
  const left = await page.evaluate(() => performance.now());
  await page.getByRole("button", { name: "Start again" }).click();

  // The chooser is back, and nothing from the film carries on behind it, even after the time
  // the name would have stood and the first step would have played.
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  await page.waitForTimeout(1400 + 1500);
  await expect(page.locator(".title-card")).toHaveCount(0);
  await expect(page.locator(".film-words, .card, video")).toHaveCount(0);
  const late = await page.evaluate(
    (since) => (window as unknown as { plays: number[] }).plays.filter((at) => at > since).length,
    left,
  );
  expect(late).toBe(0);
  expect(errors).toEqual([]);
});

for (const [size, said] of [
  [
    "a long",
    "Turn it right over and dig with the metal end, like a spade. Then make it as deep as your hand.",
  ],
  [
    "the longest",
    "Turn it right over, love, and dig with the flat metal end, not the wooden handle. Make the hole about as deep as your whole hand, then stop and show me before the flower goes in there.",
  ],
] as const) {
  test(`on a phone ${size} sentence of theirs stays in the sky above him, and the picture holds still`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "phone", "only a phone puts their words over the picture");
    await hurry(page);
    await start(page);
    const box = page.getByLabel("What did he get wrong?");
    await box.fill(said);
    await page.getByRole("button", { name: "Tell him" }).click();
    await expect(page.locator(".says")).toContainText(/write that down/);
    await teach(page, 1);

    const theirs = page.locator(".film-words").filter({ hasText: said.slice(0, 24) });
    await expect(theirs).toBeVisible({ timeout: 20_000 });
    const picture = page.locator(".row-scene .picture");
    const [words, frame] = [await onPage(theirs), await onPage(picture)];
    // His head starts about a tenth of the way down the picture.
    expect(words.y + words.height).toBeLessThanOrEqual(frame.y + frame.height * 0.08);

    // A later step's caption (clips run fast here, so any later one).
    await expect(page.locator(".film-words")).not.toContainText(said.slice(0, 24), {
      timeout: 20_000,
    });
    await expect(page.locator(".film-words")).toBeVisible();
    expect((await onPage(picture)).y).toBeCloseTo(frame.y, 0);
  });
}

test("on a laptop the job's name over the film never covers the edge of the card", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "laptop", "only a laptop puts the card beside the picture");
  await hurry(page);
  await start(page);
  await teach(page);
  await expect(page.locator(".title-card")).toBeVisible({ timeout: 20_000 });
  // The name lets taps through, so the hit test would skip it. Only this probe makes it solid.
  await page.addStyleTag({ content: ".title-card { pointer-events: auto !important; }" });
  // The card's left edge sits over the picture's faded right edge, by design. The page can still be
  // gliding back to the top while the name is up, so each probe finds the card and tests the point
  // in the same frame, frame after frame, never with a place read a moment earlier.
  const owners = await page.evaluate(async () => {
    const card = document.querySelector('[aria-label="The card"]')!;
    const seen: (string | undefined)[] = [];
    for (let frame = 0; frame < 30 && document.querySelector(".title-card"); frame += 1) {
      const { x, y } = card.getBoundingClientRect();
      seen.push(
        document.elementFromPoint(x + 12, y + 40)?.closest(".card, .title-card")?.className,
      );
      await new Promise(requestAnimationFrame);
    }
    return seen;
  });
  expect(owners.length).toBeGreaterThan(0);
  expect(owners.filter((owner) => owner !== "card")).toEqual([]);
});

test("on a phone the card's pictures are big enough to see what he did", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a laptop card has room beside each line");
  await hurry(page);
  await start(page, garden);
  await teach(page, 0, 4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await teach(page, 4);
  await expect(page.locator(".film-words")).toBeVisible({ timeout: 15_000 });
  const widths = await page
    .locator(".card li img")
    .evaluateAll((all) => all.map((img) => img.getBoundingClientRect().width));
  expect(widths).toHaveLength(5);
  // A stranger on a phone could not read them at about 85 px wide.
  expect(Math.min(...widths)).toBeGreaterThan(120);
});
