import { expect, test } from "@playwright/test";
import { garden } from "../jobs/garden";
import { start } from "./start";

const [dig, plant] = garden.steps;

test("words that don't reach him go back in the box, and the next try works", async ({ page }) => {
  // The live connection to Convex passes through, except the first "tell", which the test refuses
  // the way the server refuses a failed mutation. The test also watches for the server accepting
  // the second "tell", because the notebook shows words before the server has them.
  let refused = 0;
  const retried: number[] = [];
  let accepted!: () => void;
  let refusedAgain!: (error: Error) => void;
  const serverAccepted = new Promise<void>((resolve, reject) => {
    accepted = resolve;
    refusedAgain = reject;
  });
  await page.routeWebSocket(/:3210\/api\/.+\/sync/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      const got = typeof message === "string" && message.startsWith("{") ? JSON.parse(message) : {};
      if (got.type === "MutationResponse" && retried.includes(got.requestId)) {
        if (got.success) accepted();
        else refusedAgain(new Error(`The server refused the retry: ${JSON.stringify(got.result)}`));
      }
      ws.send(message);
    });
    ws.onMessage((message) => {
      const sent =
        typeof message === "string" && message.startsWith("{") ? JSON.parse(message) : {};
      if (sent.type === "Mutation" && /^visits(\.js)?:tell$/.test(sent.udfPath) && !refused) {
        refused++;
        ws.send(
          JSON.stringify({
            type: "MutationResponse",
            requestId: sent.requestId,
            success: false,
            result: "Refused by the test",
            logLines: [],
          }),
        );
        return;
      }
      if (sent.type === "Mutation" && /^visits(\.js)?:tell$/.test(sent.udfPath)) {
        retried.push(sent.requestId);
      }
      server.send(message);
    });
  });
  await start(page);
  const box = page.getByLabel("What did he get wrong?");
  await box.fill("Turn it round, son");
  await page.getByRole("button", { name: "Tell him" }).click();
  await expect(page.getByRole("alert")).toHaveText("That didn't reach him. Try once more.");
  await expect(box).toHaveValue("Turn it round, son");
  expect(refused).toBe(1);

  await page.getByRole("button", { name: "Tell him" }).click();
  await Promise.race([
    serverAccepted,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("The server never accepted the retry.")), 15_000),
    ),
  ]);
  // After a reload the notebook comes from the server alone, and holds the words exactly once.
  await page.reload();
  await expect(page.getByLabel("His notebook").getByText("Turn it round, son")).toHaveCount(1);
});

test("a clip that won't load turns into a picture, and the visit goes on", async ({ page }) => {
  await page.route("**/clips/garden/1-dig-right.mp4", (route) => route.abort());
  await start(page);
  await page.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator('.picture img[src$="1-dig-right.webp"]')).toBeVisible();
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 15_000 });
});

test("a half-typed answer does not carry over when the other screen answers first", async ({
  page,
  context,
}) => {
  await start(page);
  await page.getByRole("button", { name: "Two screens" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  const other = await context.newPage();
  await other.goto("/");
  await page.getByLabel("What did he get wrong?").fill("Use the metal end");
  await other.getByRole("button", { name: dig.taps[0] }).click();
  await expect(page.locator(".says")).toContainText(plant.doing, { timeout: 25_000 });
  await expect(page.getByLabel("What did he get wrong?")).toHaveValue("");
});

test("a second visit in another tab leaves this tab's visit alone", async ({ page, context }) => {
  await start(page);
  await page.getByLabel("What did he get wrong?").fill("I like your apron");
  await page.getByRole("button", { name: "Tell him" }).click();
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");

  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByLabel("His notebook")).toContainText("I like your apron");
  await other.getByRole("button", { name: "Start again" }).click();
  await other.getByRole("button", { name: garden.title }).click();
  await expect(other.getByLabel("His notebook")).not.toContainText("I like your apron");

  await page.reload();
  await expect(page.getByLabel("His notebook")).toContainText("I like your apron");
});
