import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every test run comes from the same address, and one screen's whole suite opens about 40 new
// visits, which is the per-caller limit. So each screen runs in two halves (package.json), and
// before each run the rate limiter's table on the LOCAL backend is emptied, in CI too: the second
// half starts the same local deployment again. Never touches a cloud deployment: the deployment
// is checked first, then pinned with --env-file, which makes the Convex CLI read the deployment
// from that file alone (not .env.local, .env or the shell), and the CLI runs with no CONVEX_*
// variables at all.
export default function resetLimits() {
  const fromShell = Object.keys(process.env).filter(
    (name) => name.startsWith("CONVEX_") && name !== "CONVEX_DEPLOYMENT",
  );
  if (fromShell.length) {
    throw new Error(`Not resetting limits: ${fromShell.join(", ")} set in the shell.`);
  }
  const fromFile = existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "";
  const deployment =
    process.env.CONVEX_DEPLOYMENT ?? /^CONVEX_DEPLOYMENT=(\S+)/m.exec(fromFile)?.[1] ?? "";
  // The Convex CLI keeps a deployment local only when its name starts with "anonymous-" or "local-"
  // (isValidLocalDeploymentName in convex 1.52). "anonymous:<cloud name>" would reach the cloud.
  if (!/^(anonymous:anonymous-|local:(local|anonymous)-)[\w-]+$/.test(deployment)) {
    throw new Error(
      `Not resetting limits: ${deployment || "no deployment"} is not a local backend.`,
    );
  }
  const dir = mkdtempSync(join(tmpdir(), "fd-limits-"));
  const pinned = join(dir, "local.env");
  const empty = join(dir, "empty.jsonl");
  writeFileSync(pinned, `CONVEX_DEPLOYMENT=${deployment}\n`);
  writeFileSync(empty, "");
  const childEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("CONVEX_")),
  );
  try {
    execFileSync(
      "npx",
      [
        "convex",
        "import",
        "--env-file",
        pinned,
        "--component",
        "rateLimiter",
        "--table",
        "rateLimits",
        "--replace",
        "-y",
        empty,
      ],
      { stdio: "pipe", env: childEnv },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
