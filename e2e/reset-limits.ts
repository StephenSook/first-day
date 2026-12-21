import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every local test run comes from the same address, so a few runs in a row use up the per-caller
// limit on new visits. Before a local run, empty the rate limiter's table on the LOCAL backend.
// CI starts a fresh backend each time and never needs this. Refuses to touch any cloud deployment.
export default function resetLimits() {
  if (process.env.CI) return;
  // A deploy key or deployment set in the shell wins over .env.local, so refuse those as well.
  if (process.env.CONVEX_DEPLOY_KEY) {
    throw new Error(
      "Not resetting limits: CONVEX_DEPLOY_KEY is set, which points at a cloud deployment.",
    );
  }
  const env = readFileSync(".env.local", "utf8");
  const deployment =
    process.env.CONVEX_DEPLOYMENT ?? /^CONVEX_DEPLOYMENT=(\S+)/m.exec(env)?.[1] ?? "";
  if (!/^(anonymous|local):/.test(deployment)) {
    throw new Error(
      `Not resetting limits: ${deployment || "no deployment"} is not a local backend.`,
    );
  }
  const empty = join(mkdtempSync(join(tmpdir(), "fd-limits-")), "empty.jsonl");
  writeFileSync(empty, "");
  execFileSync(
    "npx",
    [
      "convex",
      "import",
      "--component",
      "rateLimiter",
      "--table",
      "rateLimits",
      "--replace",
      "-y",
      empty,
    ],
    { stdio: "pipe" },
  );
}
