import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: process.env.LOCALFORGE_BASE_URL ?? "http://app.localhost:8080",
    headless: true,
    trace: "retain-on-failure",
  },
});
