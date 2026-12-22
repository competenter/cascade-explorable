import { defineConfig, devices } from "@playwright/test";

// Cross-browser run of the same ./tests/e2e specs: PLAYWRIGHT_BROWSER=firefox or webkit (default firefox).
// A separate config keeps playwright.config.ts, which defines the original Chromium baseline, untouched.
const port = process.env.PLAYWRIGHT_PORT ?? "42761";
const browser = process.env.PLAYWRIGHT_BROWSER === "webkit" ? "webkit" : "firefox";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  projects: [{ name: browser, use: { ...devices[browser === "webkit" ? "Desktop Safari" : "Desktop Firefox"] } }],
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 30_000
  }
});
