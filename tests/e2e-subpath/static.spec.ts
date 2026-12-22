import { expect, test, type Page } from "@playwright/test";

const BASE = process.env.CASCADE_BASE ?? "/Cascade/";
const ORIGIN = `http://127.0.0.1:${process.env.PLAYWRIGHT_SUBPATH_PORT ?? "42771"}`;
const label = BASE === "/" ? "static build at /" : `static build at ${BASE}`;

function track(page: Page) {
  const seen: Array<{ path: string; status: number }> = []; const external: string[] = []; const errors: string[] = []; const apiCalls: string[] = [];
  page.on("response", (response) => { const url = new URL(response.url()); if (url.origin === ORIGIN) seen.push({ path: url.pathname, status: response.status() }); });
  page.on("request", (request) => { const url = request.url(); if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:") && !url.startsWith("blob:")) external.push(url); if (url.includes("/api/place")) apiCalls.push(url); });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  return { seen, external, errors, apiCalls };
}

test(`${label}: the app and the explorable load from the base path with no stray or failing requests`, async ({ page }) => {
  const t = track(page);
  await page.goto("./");
  await expect(page.getByTestId("guided-panel")).toHaveAttribute("data-ready", "true"); // the explorable is the default entry
  await page.getByTestId("mode-free").click();
  await page.locator('[data-segment="SEG-H-2-3"]').click();
  await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%");
  await expect(page.getByTestId("headline")).toContainText("pushed road D2–E2 over its capacity");
  const outside = t.seen.filter((r) => !r.path.startsWith(BASE));
  expect(outside, "every same-origin request stays under the base path").toEqual([]);
  expect(t.seen.filter((r) => r.status >= 400)).toEqual([]);
  expect(t.seen.some((r) => /\/assets\/ClosureExplorer-.*\.js$/.test(r.path))).toBe(true);
  expect(t.external).toEqual([]); expect(t.errors).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe("#free-play");
});

test(`${label}: optional Cesium 3D loads its runtime, stylesheet and assets from the base path`, async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.route("**/*", (route) => { const url = route.request().url(); return /^https?:/.test(url) && !url.startsWith("http://127.0.0.1:") ? route.abort() : route.continue(); });
  const t = track(page);
  await page.goto("./#workshop");
  expect(t.seen.some((r) => r.path.includes("cesium/"))).toBe(false); // 2D never touches Cesium
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toBeVisible({ timeout: 60000 });
  const cesium = t.seen.filter((r) => r.path.includes("/cesium/") || r.path.startsWith("/cesium"));
  const expectedPrefix = `${BASE}cesium/`;
  expect(cesium.length).toBeGreaterThan(2);
  expect(cesium.filter((r) => !r.path.startsWith(expectedPrefix)), "no request escapes to a root-level /cesium/").toEqual([]);
  expect(cesium.some((r) => r.path === `${expectedPrefix}Cesium.js` && r.status === 200)).toBe(true);
  expect(cesium.some((r) => r.path === `${expectedPrefix}Widgets/widgets.css` && r.status === 200)).toBe(true);
  expect(cesium.filter((r) => r.status >= 400)).toEqual([]);
  // Cesium resolves its own workers and assets relative to where its script was loaded from.
  expect(await page.evaluate(() => (window as unknown as { Cesium: { buildModuleUrl: (path: string) => string } }).Cesium.buildModuleUrl("Workers/probe.js"))).toBe(`${ORIGIN}${expectedPrefix}Workers/probe.js`);
  testInfo.annotations.push({ type: "cesium-requests", description: String(cesium.length) }, { type: "cesium-worker-or-asset-requests", description: String(cesium.filter((r) => /Workers|Assets|ThirdParty/.test(r.path)).length) });
  expect(t.seen.filter((r) => r.status >= 400)).toEqual([]);
  expect(t.errors).toEqual([]);
});

async function openPlace(page: Page) {
  await page.goto("./#workshop");
  await page.getByRole("button", { name: "Real place (online)" }).click();
  const consent = page.getByRole("button", { name: "I understand · continue" }); const chooser = page.getByText("Choose a location or load a snapshot");
  await expect(consent.or(chooser)).toBeVisible(); // consent is remembered by the browser after the first visit
  if (await consent.isVisible()) await consent.click();
  await expect(chooser).toBeVisible();
}

test(`${label}: bundled and uploaded place snapshots load from static files`, async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const t = track(page);
  await openPlace(page);
  const fixtureResponse = page.waitForResponse((response) => response.url().endsWith("/place-fixtures/london-westminster.snapshot.json"));
  await page.getByRole("button", { name: "Load bundled sample" }).click();
  await fixtureResponse;
  await expect(page.getByRole("heading", { name: /Westminster, London · OSM snapshot/ }).first()).toBeVisible({ timeout: 30000 });
  const fixture = t.seen.find((r) => r.path.endsWith("/place-fixtures/london-westminster.snapshot.json"));
  expect(fixture?.path).toBe(`${BASE}place-fixtures/london-westminster.snapshot.json`);
  expect(fixture?.status).toBe(200);
  await expect(page.locator(".place-engine-result")).toContainText("modeled zones");
  // An uploaded snapshot never leaves the browser: same file, loaded through the file input.
  const response = await page.request.get(`${BASE}place-fixtures/london-westminster.snapshot.json`);
  const body = await response.body();
  await page.reload(); // a real reload: going to the same #workshop address again would not reload the page
  await openPlace(page); // a fresh page with nothing loaded
  const before = t.seen.length;
  await page.locator('.place-upload input[type="file"]').setInputFiles({ name: "uploaded.snapshot.json", mimeType: "application/json", buffer: body });
  await expect(page.getByRole("heading", { name: /Westminster, London · OSM snapshot/ }).first()).toBeVisible({ timeout: 30000 });
  expect(t.seen.slice(before).some((r) => r.path.includes("place-fixtures"))).toBe(false);
  expect(t.external).toEqual([]); expect(t.errors).toEqual([]);
  testInfo.annotations.push({ type: "fixture-bytes", description: String(body.length) });
});

test(`${label}: live OpenStreetMap import is shown as unavailable and never sends a broken request`, async ({ page }) => {
  const t = track(page);
  await openPlace(page);
  const live = page.getByRole("button", { name: "Load OSM snapshot" });
  await expect(live).toBeDisabled();
  await expect(page.locator(".place-static-note")).toContainText("Live import is unavailable on this static site");
  await expect(page.locator(".place-static-note")).toContainText("bundled sample, a saved snapshot, or upload a snapshot file");
  await live.evaluate((el) => (el as HTMLButtonElement).click()); // a disabled button ignores clicks; nothing may be sent
  await page.waitForTimeout(500);
  expect(t.apiCalls).toEqual([]);
  expect(t.external).toEqual([]);
  // The offline routes next to it still work.
  await expect(page.getByRole("button", { name: "Load bundled sample" })).toBeEnabled();
});
