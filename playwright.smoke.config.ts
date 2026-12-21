import { defineConfig, devices } from "@playwright/test";

// Walks the deployed site once. It erases its own visit.
export default defineConfig({
  testDir: "./e2e-live",
  testMatch: "smoke.spec.ts",
  timeout: 90_000,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: process.env.LIVE_URL ?? "http://127.0.0.1:5173" },
});
