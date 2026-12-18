import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "test/hosted",
  outputDir: "test-results/hosted",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { ...devices["Desktop Chrome"] },
  webServer: {
    command:
      "pnpm --filter @sidecanvas/hosted exec wrangler dev --local --ip 127.0.0.1 --port 8787 --infer-origin-from-routes=false --show-interactive-dev-session=false --persist-to .wrangler/test-state",
    url: "http://localhost:8787/api/me",
    reuseExistingServer: !process.env.CI,
    env: { WRANGLER_SEND_METRICS: "false" },
  },
});
