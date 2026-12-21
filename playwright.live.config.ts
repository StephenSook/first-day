import { defineConfig, devices } from "@playwright/test";

// Needs FAKE_MIC, a 16 kHz mono .wav that Chromium plays as if it came from the microphone.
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
        `--use-file-for-fake-audio-capture=${process.env.FAKE_MIC}%noloop`,
      ],
    },
  },
});
