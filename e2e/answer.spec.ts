import { expect, test, type Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

/** Notes the words of every copy sent flying into the notebook, and where the last one got to. */
const watchFlights = (page: Page) =>
  page.addInitScript(() => {
    const flown: string[] = [];
    const landed = { x: 0, y: 0 };
    Object.assign(window, { flown, landed });
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.addedNodes)
          if (node instanceof HTMLElement && node.classList.contains("flying"))
            flown.push(node.textContent ?? "");
    }).observe(document, { subtree: true, childList: true });
    const look = () => {
      const copy = document.querySelector(".flying")?.getBoundingClientRect();
      if (copy) Object.assign(landed, { x: copy.left, y: copy.top });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
const flown = (page: Page) => page.evaluate(() => (window as unknown as { flown: string[] }).flown);
/** On a phone the notebook is a sheet that slides up as he writes, so nothing flies there. */
const flies = () => test.info().project.name !== "phone";

test("a correction flies into the notebook, stamps the step, and his learned line lands", async ({
  page,
}) => {
  await watchFlights(page);
  await start(page, garden);
  const [dig] = garden.steps;
  const first = page.locator(".notebook li").first();
  await expect(first).not.toHaveAttribute("data-done");

  // A correction offered as a tap always lands on its step; here it is typed instead.
  await page.getByLabel("What did he get wrong?").fill(dig.taps[1]);
  await page.getByLabel("What did he get wrong?").press("Enter");
  await expect(first).toHaveAttribute("data-done", "");
  expect(await first.evaluate((li) => getComputedStyle(li, "::before").animationName)).toBe(
    "stamp",
  );
  // The copy goes once it has arrived; the note itself stays.
  await expect(page.locator(".flying")).toHaveCount(0);
  await expect(first.locator("p.hand")).toHaveCount(1);
  if (flies()) {
    expect(await flown(page)).toEqual([dig.taps[1]]);
    const line = (await first.locator("p.hand").boundingBox())!;
    const landed = await page.evaluate(() => (window as unknown as { landed: DOMRect }).landed);
    expect(Math.abs(landed.x - line.x)).toBeLessThan(4);
    expect(Math.abs(landed.y - line.y)).toBeLessThan(4);
  } else {
    expect(await flown(page)).toEqual([]);
    await expect(page.locator(".notebook")).toHaveAttribute("data-open", "");
    await expect(page.locator(".notebook ol")).toBeInViewport();
  }

  await expect(page.locator('.says[data-line="learned"]')).toContainText(dig.learned, {
    timeout: 15_000,
  });
  expect(
    await page
      .locator('.says[data-line="learned"] > *')
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("slam");
});

test("a tapped correction flies too, but nothing flies for people who asked for less motion", async ({
  page,
}) => {
  await watchFlights(page);
  await start(page, garden);
  const [dig] = garden.steps;
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
  const once = flies() ? [dig.taps[0]] : [];
  expect(await flown(page)).toEqual(once);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Start again" }).click();
  await page.getByRole("button", { name: garden.title }).click();
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".notebook li").first()).toHaveAttribute("data-done", "");
  expect(await flown(page)).toEqual(once);
});
