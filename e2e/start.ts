import type { Page } from "@playwright/test";
import { garden } from "../jobs/garden";
import type { Job } from "../jobs/types";

/** Opens the first screen and picks a job with one tap, the way a person does. */
export async function start(page: Page, job: Job = garden) {
  await page.goto("/");
  await page.getByRole("button", { name: job.title }).click();
}
