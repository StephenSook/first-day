import { defineConfig, devices } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * FAKE_MIC is a 16 kHz mono .wav that Chromium plays as if it came from the microphone. Without
 * it Chromium plays a beep, nobody is heard, and the talk test fails for a reason that is not real.
 */
function recording(path: string | undefined) {
  if (!path) throw new Error("Set FAKE_MIC to a 16 kHz mono .wav of somebody talking.");
  const head = readFileSync(path).subarray(0, 12).toString("latin1");
  if (!head.startsWith("RIFF") || !head.endsWith("WAVE")) {
    throw new Error(`FAKE_MIC is not a .wav file: ${path}`);
  }
  return path;
}

export default defineConfig({
  testDir: "./e2e-live",
  timeout: 60_000,
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  testIgnore: "smoke.spec.ts",
  projects: [
    {
      name: "laptop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  use: {
    baseURL: process.env.LIVE_URL ?? "http://127.0.0.1:5173",
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${recording(process.env.FAKE_MIC)}%noloop`,
      ],
    },
  },
});
