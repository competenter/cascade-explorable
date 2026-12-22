import { defineConfig, devices } from "@playwright/test";

// Static-deployment checks: builds the app for a base path and serves the built files, as a static host would.
// CASCADE_BASE=/Cascade/ (default) is a GitHub Pages project site; CASCADE_BASE=/ checks a static build at the root.
// This is a separate config so the original playwright.config.ts and its 13 tests are untouched.
const base = process.env.CASCADE_BASE ?? "/Cascade/";
const port = process.env.PLAYWRIGHT_SUBPATH_PORT ?? "42771";
const browser = process.env.PLAYWRIGHT_BROWSER === "webkit" ? "webkit" : process.env.PLAYWRIGHT_BROWSER === "firefox" ? "firefox" : "chromium";
const device = { chromium: "Desktop Chrome", firefox: "Desktop Firefox", webkit: "Desktop Safari" }[browser];
const outDir = `dist/static-check-${base.replace(/\W/g, "") || "root"}`;
const env = `CASCADE_BASE=${base} CASCADE_OUT_DIR=${outDir} VITE_CASCADE_STATIC=1`;

export default defineConfig({
  testDir: "./tests/e2e-subpath",
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}${base}`, trace: "retain-on-failure" },
  projects: [{ name: browser, use: { ...devices[device] } }],
  webServer: {
    command: `${env} npx vite build --logLevel warn && ${env} npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}${base}`,
    reuseExistingServer: false,
    timeout: 180_000
  }
});
