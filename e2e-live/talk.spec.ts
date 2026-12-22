import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";

// Uses the real AssemblyAI service, so it runs by hand and never in CI.
test("somebody talks, the words appear, and he acts on them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  // AssemblyAI's first message echoes the settings it really applied.
  let applied: Record<string, unknown> | undefined;
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string" || !payload.includes('"Begin"')) return;
      applied = (JSON.parse(payload) as { configuration?: Record<string, unknown> }).configuration;
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: garden.title }).click();
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("dialog")).toContainText("Is everyone happy to be heard?");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ask.png` });
  await page.getByRole("button", { name: "Yes, start listening" }).click();
  const started = Date.now();
  await expect(page.getByRole("button", { name: "Listening", exact: true })).toBeVisible({
    timeout: 10_000,
  });
  console.log("microphone open after ms", Date.now() - started);
  await expect.poll(() => applied, { timeout: 10_000 }).toBeDefined();
  console.log("AssemblyAI applied:", JSON.stringify(applied));
  expect(applied).toMatchObject({ voice_focus: "far-field" });
  await expect(page.getByLabel("What did he get wrong?")).not.toHaveValue("", { timeout: 15_000 });
  console.log("first words after ms", Date.now() - started);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hearing.png` });
  await expect(page.getByLabel("His notebook")).toContainText("metal end", { timeout: 15_000 });
  console.log("written down after ms", Date.now() - started);
  console.log("notebook:", await page.getByLabel("His notebook").innerText());
  // The question steps aside on a phone while he works, so there is another way to stop.
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-stop.png` });
  }
  await expect(page.locator(".says")).toContainText(garden.steps[1].doing, { timeout: 20_000 });
  await page.getByRole("button", { name: "Listening", exact: true }).click();
  await expect(page.getByRole("button", { name: "Talk" })).toBeVisible();
  expect(errors).toEqual([]);
});
