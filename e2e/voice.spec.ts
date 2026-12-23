import { expect, test } from "@playwright/test";
import { start } from "./start";

/** Records what the page's one player was asked to say, and whether it was allowed to. */
test("his voice starts on the first tap, and stays on after a reload", async ({ page }) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    HTMLAudioElement.prototype.play = function () {
      const line = this.src.split("/").pop()!;
      // React runs effects twice in development.
      if (!this.muted && said.at(-1) !== line) said.push(line);
      return Promise.resolve();
    };
    // Clips play ten times faster. This test is about which lines he says, not how long a clip
    // takes: at full speed his learned line needs 4.3 s of a 5 s wait and failed on a slow runner.
    const play = HTMLVideoElement.prototype.play;
    HTMLVideoElement.prototype.play = function () {
      this.playbackRate = 10;
      return play.call(this);
    };
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
  await start(page);
  await expect.poll(said).toEqual(["1-dig-doing.mp3"]);
  await page.getByRole("button", { name: "The shovel is upside down" }).click();
  // His next step's line follows soon after, so only the first three are compared.
  await expect
    .poll(async () => (await said()).slice(0, 3))
    .toEqual(["1-dig-doing.mp3", "write.mp3", "1-dig-learned.mp3"]);

  await page.reload();
  await expect(page.getByRole("button", { name: "Turn sound off" })).toBeVisible();
  await page.getByRole("button", { name: "Turn sound off" }).click();
  await expect(page.getByRole("button", { name: "Turn sound on" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Turn sound on" })).toBeVisible();
  // The button shows before the visit loads. Wait until he shows his line and the page has drawn
  // it, so a line he wrongly said would already be on record.
  await expect(page.locator(".says")).not.toBeEmpty();
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0))),
  );
  expect(await said()).toEqual([]);
});

test("a browser that refuses storage still opens the garden", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("refused", "SecurityError");
      },
    });
  });
  await start(page);
  await expect(page.getByLabel("What did he get wrong?")).toBeVisible();
});

test("a phone held sideways still shows him", async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 375 });
  await start(page);
  const picture = await page.locator(".picture").boundingBox();
  expect(picture!.height).toBeGreaterThan(150);
});
