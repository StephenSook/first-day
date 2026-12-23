import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";

test("the live site runs a whole visit and erases it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (answer) => {
    if (answer.status() >= 400) errors.push(`${answer.status()} ${answer.url()}`);
  });
  // The free Convex plan has 1 GB of downloads a month, shared by every app on the team, and this
  // walk runs after each deploy and twice a day. So only the first clip loads, which proves clips
  // are served and play; the rest are refused and the visit goes on in pictures, as it does for
  // anybody whose clips fail. That is about 0.5 MB a walk instead of about 5 MB.
  const first = `${garden.steps[0].key}-wrong.mp4`;
  let refused = 0;
  await page.route("**/*.mp4", (clip) =>
    clip.request().url().endsWith(`/${first}`) ? clip.continue() : (refused++, clip.abort()),
  );
  await page.goto("/");
  await page.getByRole("button", { name: garden.title }).click();
  await expect
    .poll(
      () =>
        page.evaluate(
          (name) =>
            document.querySelector<HTMLVideoElement>(`video[data-clip="${name}"]`)?.readyState ?? 0,
          first.replace(".mp4", ""),
        ),
      { timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(2);
  // A ready state says data arrived. A decoded frame of the right size says the clip really plays.
  await expect
    .poll(
      () =>
        page.evaluate(
          (name) => {
            const clip = document.querySelector<HTMLVideoElement>(`video[data-clip="${name}"]`);
            if (!clip || clip.videoWidth === 0) return 0;
            return clip.getVideoPlaybackQuality().totalVideoFrames;
          },
          first.replace(".mp4", ""),
        ),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  for (const { doing, taps } of garden.steps) {
    await expect(page.locator(".says")).toContainText(doing, { timeout: 20_000 });
    await page.getByRole("button", { name: taps[0], exact: true }).click();
    await expect(page.getByLabel("His notebook")).toContainText(taps[0]);
  }
  await expect(page.getByLabel("The card")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Erase all of it" }).click();
  await page.getByRole("button", { name: "Yes, erase it" }).click();
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  console.log("clips refused to save downloads:", refused);
  expect(errors).toEqual([]);
});
