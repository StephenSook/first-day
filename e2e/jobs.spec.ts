import { expect, test, type Page } from "@playwright/test";
import { JOBS } from "../jobs";
import { bread } from "../jobs/bread";
import { fence } from "../jobs/fence";
import { garden } from "../jobs/garden";
import { start } from "./start";

/** Clips play ten times faster, and every line he is asked to say is noted. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) {
        if (!this.muted) said.push(new URL(this.src).pathname);
        return Promise.resolve();
      }
      this.playbackRate = 10;
      return play.call(this);
    };
  });
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said);

test("the first screen shows every job, the garden first", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".jobs button")).toHaveText(JOBS.map((job) => job.title));
  for (const job of JOBS) {
    await expect(page.getByRole("button", { name: job.title }).locator("img")).toHaveAttribute(
      "src",
      `/clips/${job.slug}/start.webp`,
    );
  }
});

test("picking the bread starts him on the bread", async ({ page }) => {
  await watch(page);
  await start(page, bread);
  const [flour, knead] = bread.steps;
  await expect(page.locator(".says")).toContainText(flour.doing);
  await expect(page.locator(".world")).toHaveAttribute("data-job", "bread");
  await expect(page.getByLabel("His notebook").getByRole("heading")).toHaveText(bread.title);
  await expect(page.locator(".picture video.on")).toHaveAttribute(
    "src",
    `/clips/bread/${flour.key}-wrong.mp4`,
  );
  await expect.poll(() => said(page)).toContain(`/voice/bread/${flour.key}-doing.mp3`);

  await page.getByRole("button", { name: flour.taps[0], exact: true }).click();
  await expect(page.getByLabel("His notebook")).toContainText(flour.taps[0]);
  await expect(page.locator(".says")).toContainText(knead.doing, { timeout: 15_000 });
  await expect.poll(() => said(page)).toContain(`/voice/bread/${knead.key}-doing.mp3`);

  // A reload keeps the job.
  await page.reload();
  await expect(page.locator(".says")).toContainText(knead.doing);
});

test("a second screen joins the bread, not the garden", async ({ page, browser }) => {
  await start(page, bread);
  await page.getByRole("button", { name: "Two screens" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  const keys = await page.evaluate(() => JSON.parse(localStorage.getItem("first-day")!));

  const phone = await (await browser.newContext()).newPage();
  await phone.goto(`/#with=${keys.token}.${keys.filmKey}`);
  await expect(phone.locator(".says")).toContainText(bread.steps[0].doing);
  await expect(phone.locator(".world")).toHaveAttribute("data-job", "bread");
  await phone.context().close();
});

test("a job picked by mistake can be changed before he is told anything", async ({ page }) => {
  await start(page, bread);
  await expect(page.locator(".says")).toContainText(bread.steps[0].doing);
  await page.getByRole("button", { name: "Start again" }).click();
  await page.getByRole("button", { name: fence.title }).click();
  await expect(page.locator(".says")).toContainText(fence.steps[0].doing);
});

test("two tabs that pick different jobs both end on the job the visit started with", async ({
  context,
}) => {
  const first = await context.newPage();
  await first.goto("/");
  const second = await context.newPage();
  const asked: string[] = [];
  const errors: string[] = [];
  second.on("request", (request) => asked.push(new URL(request.url()).pathname));
  second.on("pageerror", (error) => errors.push(error.message));
  await start(second, garden);
  await expect(second.locator(".world")).toHaveAttribute("data-job", "garden");

  await first.getByRole("button", { name: bread.title }).click();
  await first.getByRole("button", { name: bread.steps[0].taps[0], exact: true }).click();
  await expect(second.locator(".world")).toHaveAttribute("data-job", "bread");
  await expect(second.getByLabel("His notebook").getByRole("heading")).toHaveText(bread.title);
  // No garden clip is asked for from the bread's folder.
  const strays = asked.filter(
    (path) =>
      path.startsWith("/clips/bread/") && garden.steps.some(({ key }) => path.includes(key)),
  );
  expect(strays).toEqual([]);
  expect(errors).toEqual([]);
});

test("an address that names a job skips the first screen, then tidies itself", async ({ page }) => {
  await page.goto("/?job=fence");
  await expect(page.locator(".says")).toContainText(fence.steps[0].doing);
  await expect(page).toHaveURL(/\/$/);
  await page.reload();
  await expect(page.locator(".says")).toContainText(fence.steps[0].doing);
});

test("an address that names no job he knows shows the first screen", async ({ page }) => {
  await page.goto("/?job=pottery");
  await expect(page.getByRole("button", { name: garden.title })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("naming the same job keeps the visit, naming another starts a new one", async ({
  page,
  context,
}) => {
  await start(page);
  await page.getByLabel("What did he get wrong?").fill("I like your apron");
  await page.getByRole("button", { name: "Tell him" }).click();
  // The notebook shows words before the server has them. Another tab only sees the server's.
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByLabel("His notebook")).toContainText("I like your apron");
  await other.close();

  await page.goto("/?job=garden");
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");

  await page.goto("/?job=bread");
  await expect(page.locator(".says")).toContainText(bread.steps[0].doing);
  await expect(page.getByLabel("His notebook")).not.toContainText("I like your apron");
});
