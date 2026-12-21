import { defineConfig, devices } from "@playwright/test";

const APP = "http://127.0.0.1:5173";

// Runs against a local Convex backend (no account, nothing in the cloud) and the Vite server.
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/reset-limits.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: APP, trace: "retain-on-failure" },
  projects: [
    {
      name: "laptop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: "npm run dev:backend",
      // Answers only once the functions are pushed.
      url: "http://127.0.0.1:3211/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: "npm run dev",
      url: APP,
      reuseExistingServer: !process.env.CI,
      env: { VITE_CONVEX_URL: "http://127.0.0.1:3210" },
    },
  ],
});
