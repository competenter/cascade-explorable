import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function expectAccessible(page: import("@playwright/test").Page, include?: string) {
  const builder = new AxeBuilder({ page });
  if (include) builder.include(include);
  const accessibility = await builder.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations.map(({ id, impact, description, nodes }) => ({ id, impact, description, elements: nodes.map((node) => node.target) })))).toEqual([]);
}

test("offline expanded-city flow computes the Eastbank cascade, applies a ranked intervention, and resets", async ({ page }) => {
  test.setTimeout(60000);
  const externalRequests: string[] = [];
  const failedRequests: string[] = [];
  const consoleErrors: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) externalRequests.push(request.url());
  });
  page.on("requestfailed", (request) => failedRequests.push(`${request.url()} ${request.failure()?.errorText ?? "failed"}`));
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("response", (response) => { if (response.url().startsWith("http://127.0.0.1:") && response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`); });
  await page.goto("/#workshop");
  await expect(page.getByText("Synthetic reference city · illustrative model", { exact: false }).first()).toBeVisible();
  await expect(page.locator("#map-description")).toContainText("24 intersections");
  await expect(page.locator("#map-description")).toContainText("76 directed road arcs");
  await expect(page.getByRole("combobox", { name: "Scenario" })).toHaveValue("EASTBANK-OUTAGE");
  await expectAccessible(page);
  const runButton = page.getByRole("button", { name: "Run selected scenario" });
  await runButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("TARGET EXCEEDED", { exact: true })).toBeVisible();
  await expect(page.getByText("FUNCTIONAL CASCADE", { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/0\.08 min over 8\.22 min target/)).toBeVisible();
  await expect(page.getByText("Backup Central Crossing", { exact: true })).toBeVisible();
  await expect(page.getByText(/Selected: highest-ranked outcome/).first()).toBeVisible();
  await expect(page.getByText("Targets met: 4/4").first()).toBeVisible();
  const robustness = page.locator(".robustness-panel");
  await expect(robustness.getByText("6/9 retain nominal breach finding")).toBeVisible();
  await robustness.locator(":scope > summary").click();
  await expect(robustness.getByText(/Parameter-sensitive conclusion/)).toBeVisible();
  await expect(robustness.locator(".sensitivity-changed")).toHaveCount(3);
  await expect(robustness.getByText(/not probabilities, confidence intervals/)).toBeVisible();
  const comparison = page.locator(".scenario-comparison");
  await expect(comparison.locator(":scope > summary")).toContainText("5 fresh runs");
  await comparison.locator(":scope > summary").click();
  await expect(comparison.getByText(/Eastbank outage \+ South Canal bridge closure/)).toBeVisible();
  await expectAccessible(page, ".robustness-panel");
  await expectAccessible(page, ".scenario-comparison");
  await page.getByRole("button", { name: /Inspect causal evidence.*SIG-E-CENTRAL/ }).click();
  await expect(page.getByRole("heading", { name: "Sig E Central" })).toBeVisible();
  await expect(page.locator(".dependency-lines .dependency-selected")).toHaveCount(2);
  const applyButton = page.getByRole("button", { name: "Apply BACKUP-CENTRAL-CROSSING" });
  await applyButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".status-pill").getByText("WITHIN TARGET")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Applied" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".resolution-all_targets_met")).toContainText("ALL ACCESS TARGETS MET");
  await expect(page.getByText(/No monetary cost or action duration is modeled/).first()).toBeVisible();
  await expectAccessible(page, ".candidate-list");
  const resetButton = page.getByRole("button", { name: "Reset to baseline" });
  await resetButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "baseline" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".impact-section .delta-strip")).toContainText("No disruption applied");
  await expect(page.locator(".candidate-applied")).toHaveCount(0);
  const networkIndex = page.getByText(/NETWORK INDEX/);
  await networkIndex.click();
  const directRoad = page.locator(".index-item").filter({ hasText: "SEG-H-1-2" }).filter({ hasText: "forward" });
  await directRoad.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Seg H 1 2.*forward/i })).toBeVisible();
  expect(externalRequests).toEqual([]);
  expect(failedRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("narrow viewport keeps the core flow in one scroll column without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#workshop");
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".scene-selection")).toBeVisible();
  const featureSelect = page.getByRole("combobox", { name: "Select scene feature" });
  await featureSelect.selectOption({ index: (await featureSelect.locator("option").count()) - 1 });
  await expect(page.locator(".inspector")).toContainText("No power, population, occupancy, or structural data");
  if (process.env.CAPTURE_STAGE6 === "1") await page.screenshot({ path: "test-results/cascade-stage6-mobile.png", fullPage: false });
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  await expect(page.getByRole("button", { name: "Run selected scenario" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Three-dimensional synthetic city view" })).toBeVisible();
  await expectAccessible(page);
});

test("3D canvas renders at capped DPR and HUD regions stay docked without overlap", async ({ browser }) => {
  test.setTimeout(60000);
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: dpr });
    const retinaPage = await context.newPage();
    await retinaPage.goto("/#workshop");
    await retinaPage.getByRole("button", { name: "3D", exact: true }).click();
    const canvas = retinaPage.locator(".city-scene-canvas");
    const scene = retinaPage.getByTestId("city-scene");
    await expect(canvas).toBeVisible({ timeout: 30000 });
    await expect(scene).toHaveAttribute("data-request-render-mode", "true");
    await expect(scene).toHaveAttribute("data-use-browser-recommended-resolution", "false");
    await expect(scene).toHaveAttribute("data-msaa-samples", "4");
    const dimensions = await canvas.evaluate((element) => ({ width: element.width, height: element.height, clientWidth: element.clientWidth, clientHeight: element.clientHeight, dpr: window.devicePixelRatio }));
    const targetScale = Math.min(dimensions.dpr, 2);
    expect(Math.abs(dimensions.width - dimensions.clientWidth * targetScale)).toBeLessThanOrEqual(2);
    expect(Math.abs(dimensions.height - dimensions.clientHeight * targetScale)).toBeLessThanOrEqual(2);
    for (const [first, second] of [[".display-only-note", ".scene-context"], [".scene-selection", ".scene-legend"], [".scene-legend", ".scene-secondary-controls"], [".scene-secondary-controls", ".scene-asset-attribution"]]) {
      const a = await retinaPage.locator(first).boundingBox(); const b = await retinaPage.locator(second).boundingBox();
      expect(a, `${first} should be laid out`).not.toBeNull(); expect(b, `${second} should be laid out`).not.toBeNull();
      expect(a!.y + a!.height <= b!.y || b!.y + b!.height <= a!.y || a!.x + a!.width <= b!.x || b!.x + b!.width <= a!.x, `${first} overlaps ${second} at DPR ${dpr}`).toBeTruthy();
    }
    await expect(retinaPage.getByText("Synthetic city — not a real location").last()).toBeVisible();
    await expect(retinaPage.locator(".scene-asset-attribution")).toContainText("CC BY 4.0");
    const inspector = retinaPage.getByRole("combobox", { name: "Select scene feature" });
    const choices = await inspector.locator("option").allTextContents();
    expect(choices).toContain("P-WEST");
    expect(choices).toContain("FACILITY-SOUTH-CLINIC");
    await inspector.selectOption("component:P-WEST");
    await expect(retinaPage.locator(".scene-selection")).toContainText("P-WEST");
    await inspector.selectOption("facility:FACILITY-SOUTH-CLINIC");
    await expect(retinaPage.locator(".scene-selection")).toContainText("FACILITY-SOUTH-CLINIC");
    if (dpr === 2) {
      await retinaPage.getByRole("checkbox", { name: "Adaptive resolution while moving" }).check();
      const bounds = await canvas.boundingBox(); expect(bounds).not.toBeNull();
      await retinaPage.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
      await retinaPage.mouse.down();
      await retinaPage.mouse.move(bounds!.x + bounds!.width / 2 + 20, bounds!.y + bounds!.height / 2 + 10, { steps: 2 });
      await expect.poll(() => scene.getAttribute("data-resolution-scale")).toBe("0.5");
      await retinaPage.mouse.up();
      await expect.poll(() => scene.getAttribute("data-resolution-scale")).toBe("1");
    }
    await context.close();
  }
});

test("real-place mode is explicitly opted in, loads an offline OSM snapshot, and preserves modeled-data labels", async ({ page }) => {
  test.setTimeout(60000);
  const outgoing: string[] = []; const consoleErrors: string[] = [];
  page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) outgoing.push(request.url()); });
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  await page.goto("/#workshop");
  await expect(page.locator(".synthetic-badge")).toContainText("Synthetic city — not a real location");
  await page.getByRole("button", { name: "Real place (online)" }).click();
  await expect(page.getByRole("heading", { name: "Real geography. Modeled outcomes." })).toBeVisible();
  await expect(page.getByText(/not a forecast, not operational guidance/).first()).toBeVisible();
  expect(outgoing).toEqual([]);
  await page.getByRole("button", { name: "I understand · continue" }).click();
  await expect(page.getByText(/Real map data \(OpenStreetMap\).*not a forecast, not operational guidance/).first()).toBeVisible();
  await expect(page.getByText("Choose a location or load a snapshot")).toBeVisible();
  await page.getByRole("button", { name: "Load bundled sample" }).click();
  await expect(page.getByRole("heading", { name: /Westminster, London/ })).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".place-mode-badge")).toContainText("Real place");
  await expect(page.locator(".place-map-footer")).toContainText("© OpenStreetMap contributors");
  await expect(page.locator(".place-engine-result")).toContainText("modeled zones");
  await expect(page.locator(".place-assumptions")).toContainText("not observed traffic");
  await expect(page.getByText(/not an infrastructure vulnerability assessment/)).toBeVisible();
  await expectAccessible(page);
  const undersized = await page.locator("button, input, select, [role=button]").evaluateAll((elements) => elements.flatMap((element) => {
    const rect = element.getBoundingClientRect(); return rect.width < 24 || rect.height < 24 ? [{ tag: element.tagName, text: (element.textContent || "").trim().slice(0, 50), width: rect.width, height: rect.height }] : [];
  }));
  expect(undersized).toEqual([]);
  expect(outgoing).toEqual([]);
  expect(consoleErrors).toEqual([]);
  await page.screenshot({ path: "artifacts/stage8/screenshots/westminster-desktop-dpr1.png", fullPage: false });
  await page.locator(".place-network-index summary").click();
  await page.locator(".place-network-index button").filter({ hasText: "osm-way-" }).first().click();
  await expect(page.locator(".place-inspector")).toContainText("travel time");
  await expect(page.locator(".place-inspector")).toContainText("delay above modeled free flow");
  if ((await page.locator(".place-state-tabs button").count()) >= 2) {
    await page.getByRole("tab", { name: "outage" }).click();
    await expect(page.locator(".place-engine-result")).toContainText("Hypothetical mapped substation outage");
    await page.screenshot({ path: "artifacts/stage8/screenshots/westminster-outage-desktop-dpr1.png", fullPage: false });
  }
  await page.getByRole("button", { name: "Synthetic city (offline)" }).click();
  await expect(page.locator(".synthetic-badge")).toContainText("Synthetic city — not a real location");
  await page.getByRole("button", { name: "Real place (online)" }).click();
  await page.getByRole("button", { name: "Load saved offline" }).click();
  await expect(page.getByRole("heading", { name: /Westminster, London/ })).toBeVisible();
  expect(outgoing).toEqual([]);
});

test("real-place coordinate, radius, and saved snapshot controls are local until import", async ({ page }) => {
  const outgoing: string[] = [];
  page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) outgoing.push(request.url()); });
  await page.goto("/#workshop"); await page.getByRole("button", { name: "Real place (online)" }).click(); await page.getByRole("button", { name: "I understand · continue" }).click();
  await page.getByLabel("Latitude or geo URI").fill("geo:1.2834,103.8607");
  await page.getByRole("button", { name: "Use coordinates" }).click();
  await expect(page.getByRole("heading", { name: "Selected coordinates" })).toBeVisible();
  await page.getByLabel("Analysis radius").selectOption("1500");
  await expect(page.getByText("Max radius 1.5 km")).toBeVisible();
  await page.getByRole("button", { name: "Load saved offline" }).click();
  await expect(page.getByRole("alert")).toContainText(/No saved offline snapshot/);
  expect(outgoing).toEqual([]);
});

test("typed coordinates are used on direct import and an Overpass timeout exits loading state", async ({ page }) => {
  let submittedBBox: { south: number; west: number; north: number; east: number } | null = null;
  let releaseRequest!: () => void;
  const requestHold = new Promise<void>((resolve) => { releaseRequest = resolve; });
  await page.route("**/api/place/overpass", async (route) => {
    submittedBBox = route.request().postDataJSON().bbox;
    await requestHold;
    await route.fulfill({ status: 504, contentType: "application/json", body: JSON.stringify({ error: "OpenStreetMap import timed out after 65 seconds across the configured public mirrors; retry later or load an offline snapshot." }) });
  });
  await page.goto("/#workshop"); await page.getByRole("button", { name: "Real place (online)" }).click(); await page.getByRole("button", { name: "I understand · continue" }).click();
  await page.getByLabel("Latitude or geo URI").fill("1.2834"); await page.getByLabel("Longitude").fill("103.8607");
  await page.getByRole("button", { name: "Load OSM snapshot" }).click();
  const querying = page.getByRole("button", { name: /Querying OSM/ });
  try {
    await expect(querying).toBeDisabled();
    await expect.poll(() => querying.textContent()).toMatch(/Querying OSM · [1-9]\d*s/);
  } finally { releaseRequest(); }
  await expect(page.getByRole("button", { name: "Load OSM snapshot" })).toBeEnabled();
  await expect(page.getByRole("alert")).toContainText("timed out after 65 seconds");
  await expect(page.locator(".place-live-status")).toContainText("no simulation was run");
  expect(submittedBBox).not.toBeNull();
  expect((submittedBBox!.south + submittedBBox!.north) / 2).toBeCloseTo(1.2834, 7);
  expect((submittedBBox!.west + submittedBBox!.east) / 2).toBeCloseTo(103.8607, 7);
});

test("Place mode keeps an offline snapshot inspectable on a narrow Retina viewport", async ({ browser }) => {
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); const page = await context.newPage();
    const outgoing: string[] = []; page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) outgoing.push(request.url()); });
    await page.route("https://**/*", (route) => route.abort());
    await page.goto("/#workshop"); await page.getByRole("button", { name: "Real place (online)" }).click(); await page.getByRole("button", { name: "I understand · continue" }).click();
    await page.getByRole("button", { name: "Load bundled sample" }).click(); await expect(page.getByRole("heading", { name: /Westminster, London/ })).toBeVisible();
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })); expect(dimensions.width).toBeLessThanOrEqual(dimensions.client);
    await expectAccessible(page); await page.screenshot({ path: `artifacts/stage8/screenshots/westminster-mobile-2d-dpr${dpr}.png`, fullPage: false });
    await page.getByRole("button", { name: "3D", exact: true }).click(); await expect(page.locator(".place-scene-host canvas")).toHaveCount(1); await expect(page.locator(".place-imagery-status")).toContainText("imagery unavailable", { timeout: 30000 });
    await expectAccessible(page); await page.screenshot({ path: `artifacts/stage8/screenshots/westminster-mobile-3d-offline-dpr${dpr}.png`, fullPage: false });
    expect(outgoing.map((request) => new URL(request).hostname).every((host) => ["services.arcgisonline.com", "elevation3d.arcgis.com"].includes(host))).toBeTruthy(); await context.close();
  }
});

test("Place 3D remains lazy, falls back offline, and sizes its Retina canvas to capped device pixels", async ({ browser }) => {
  test.setTimeout(120000);
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, deviceScaleFactor: dpr }); const page = await context.newPage(); const imageryHosts: string[] = [];
    page.on("request", (request) => { if (request.url().startsWith("https://")) imageryHosts.push(new URL(request.url()).hostname); });
    await page.route("https://**/*", (route) => route.abort());
    await page.goto("/#workshop"); await page.getByRole("button", { name: "Real place (online)" }).click(); await page.getByRole("button", { name: "I understand · continue" }).click();
    await page.getByRole("button", { name: "Load bundled sample" }).click(); await expect(page.getByRole("heading", { name: /Westminster, London/ })).toBeVisible();
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await expect(page.getByRole("group", { name: "Real-place three-dimensional view" })).toBeVisible();
    await expect(page.locator(".place-imagery-status")).toContainText("imagery unavailable", { timeout: 30000 });
    await expect(page.locator(".place-scene-attribution")).toContainText("Esri World Imagery");
    await expect(page.locator(".place-map-footer")).toContainText("© OpenStreetMap contributors");
    await expect(page.locator(".place-scene-host")).toHaveAttribute("data-contract-version", "cascade-place-scene/1");
    await expect.poll(async () => page.locator(".place-scene-host").evaluate((host) => { const canvas = host.querySelector("canvas"); return !!canvas && canvas.width > 0 && canvas.clientWidth > 0; })).toBeTruthy();
    const sharpness = await page.locator(".place-scene-host").evaluate((host) => { const canvas = host.querySelector("canvas")!; return { dpr: window.devicePixelRatio, canvasWidth: canvas.width, clientWidth: canvas.clientWidth, canvasHeight: canvas.height, clientHeight: canvas.clientHeight, resolutionScale: Number((host as HTMLElement).dataset.resolutionScale) }; });
    const expectedScale = Math.min(sharpness.dpr, 2);
    expect(Math.abs(sharpness.canvasWidth - sharpness.clientWidth * expectedScale)).toBeLessThanOrEqual(2);
    expect(Math.abs(sharpness.canvasHeight - sharpness.clientHeight * expectedScale)).toBeLessThanOrEqual(2);
    expect(sharpness.dpr).toBe(dpr);
    const placeMapHostAllowlist = ["services.arcgisonline.com", "elevation3d.arcgis.com"];
    expect(imageryHosts.every((host) => placeMapHostAllowlist.includes(host))).toBeTruthy();
    expect(imageryHosts).toContain("services.arcgisonline.com"); expect(imageryHosts).toContain("elevation3d.arcgis.com");
    await page.screenshot({ path: `artifacts/stage8/screenshots/westminster-3d-imagery-offline-dpr${dpr}.png`, fullPage: false }); await context.close();
    if (dpr === 1) {
      const cycleContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }); const cyclePage = await cycleContext.newPage();
      await cyclePage.route("https://**/*", (route) => route.abort());
      await cyclePage.goto("/#workshop"); await cyclePage.getByRole("button", { name: "Real place (online)" }).click(); await cyclePage.getByRole("button", { name: "I understand · continue" }).click(); await cyclePage.getByRole("button", { name: "Load bundled sample" }).click(); await expect(cyclePage.getByRole("heading", { name: /Westminster, London/ })).toBeVisible();
      for (let cycle = 0; cycle < 20; cycle += 1) {
        await cyclePage.getByRole("button", { name: "3D", exact: true }).click();
        await expect(cyclePage.locator(".place-scene-host canvas")).toHaveCount(1, { timeout: 10000 });
        await expect(cyclePage.locator(".place-scene-host")).toHaveAttribute("data-contract-version", "cascade-place-scene/1");
        await cyclePage.getByRole("button", { name: "2D", exact: true }).click();
        await expect(cyclePage.locator(".place-scene-host")).toHaveCount(0);
      }
      await cycleContext.close();
    }
  }
});

test("mobile 3D dock retains readable targets and separates filters, inspector, legend, and attribution", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#workshop");
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".scene-selection")).toBeVisible();
  await expect(page.locator(".scene-legend")).toBeVisible();
  await expect(page.locator(".scene-asset-attribution")).toContainText("CesiumJS");
  const targetHeights = await page.locator(".scene-dock button, .scene-dock select, .scene-adaptive").evaluateAll((items) => items.map((item) => ({ name: item.getAttribute("aria-label") ?? item.textContent?.trim() ?? item.tagName, height: item.getBoundingClientRect().height })));
  expect(targetHeights.length).toBeGreaterThan(2);
  expect(targetHeights.filter((target) => target.height < 40)).toEqual([]);
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  await expectAccessible(page);
});

test("secondary bridge scenario remains transport-only and closes the modeled bridge arcs", async ({ page }) => {
  await page.goto("/#workshop");
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("SOUTH-CANAL-BRIDGE-CLOSURE");
  await expect(page.getByText("TRANSPORT-ONLY DISRUPTION", { exact: false })).toBeVisible();
  await expect(page.getByText("Directed arc closed").first()).toBeVisible();
  await expect(page.locator(".trace-provenance").first()).toBeVisible();
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("EASTBANK-PLUS-BRIDGE");
  await expect(page.getByRole("heading", { name: "Eastbank outage + South Canal bridge closure", exact: true })).toBeVisible();
  await expect(page.getByText("FUNCTIONAL CASCADE", { exact: false }).first()).toBeVisible();
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("EASTBANK-OUTAGE");
  await expect(page.getByText(/0\.08 min over 8\.22 min target/)).toBeVisible();
  await expectAccessible(page);
});

test("lazy 3D scene renders engine-backed topology and refreshes across baseline, outage, and intervention", async ({ page }) => {
  test.setTimeout(60000);
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:") && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) externalRequests.push(request.url());
  });
  await page.goto("/#workshop");
  await expect(page.getByRole("button", { name: "2D", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "3D", exact: true }).click();
  const canvas = page.locator(".city-scene-canvas");
  await expect(canvas).toBeVisible({ timeout: 20000 });
  const scene = page.getByTestId("city-scene");
  await expect(scene).toHaveAttribute("data-road-count", "38");
  await expect(scene).toHaveAttribute("data-arc-count", "76");
  await expect(scene).toHaveAttribute("data-node-count", "24");
  await expect(scene).toHaveAttribute("data-demand-count", "4");
  await expect(scene).toHaveAttribute("data-view", "baseline");
  await expect(scene).toHaveAttribute("data-building-count", "60");
  await expect(scene).toHaveAttribute("data-architecture-families", "courtyard,sawtooth,slab,stepped,tower");
  await expect(page.getByText("Synthetic city — not a real location").last()).toBeVisible();
  await expect(scene).toHaveAttribute("data-visible-demand-markers", "4");
  const initialSelectionText = await page.locator(".scene-selection").innerText();
  const initialCanvasBounds = await canvas.boundingBox();
  expect(initialCanvasBounds).not.toBeNull();
  for (const [x, y] of [[0.5, 0.5], [0.35, 0.45], [0.65, 0.45], [0.35, 0.65], [0.65, 0.65], [0.5, 0.3], [0.5, 0.72]]) {
    if (await page.locator(".scene-selection").innerText() !== initialSelectionText) break;
    await page.mouse.click(initialCanvasBounds!.x + initialCanvasBounds!.width * x, initialCanvasBounds!.y + initialCanvasBounds!.height * y);
  }
  await expect.poll(() => page.locator(".scene-selection").innerText()).not.toBe(initialSelectionText);
  if (process.env.CAPTURE_STAGE6 === "1") await page.screenshot({ path: "test-results/cascade-stage6-desktop.png", fullPage: false });
  await page.getByRole("combobox", { name: "Select scene feature" }).selectOption("road:SEG-H-0-0-F");
  await expect(page.locator(".scene-selection")).toContainText("SEG-H-0-0");
  await page.getByRole("button", { name: "Clear selection" }).click();
  const canvasBounds = await canvas.boundingBox();
  expect(canvasBounds).not.toBeNull();
  const cameraX = canvasBounds!.x + canvasBounds!.width / 2;
  const cameraY = canvasBounds!.y + canvasBounds!.height / 2;
  await page.mouse.move(cameraX, cameraY);
  await page.mouse.down(); await page.mouse.move(cameraX + 28, cameraY + 14); await page.mouse.up();
  await page.mouse.wheel(0, -110);
  await page.mouse.move(cameraX, cameraY);
  await page.mouse.down({ button: "right" }); await page.mouse.move(cameraX + 12, cameraY + 8); await page.mouse.up({ button: "right" });
  await page.getByRole("button", { name: "Reset camera" }).click();
  await page.locator(".layer-demand").click();
  await expect(scene).toHaveAttribute("data-visible-demand-markers", "0");
  await page.locator(".layer-demand").click();
  await expect(scene).toHaveAttribute("data-visible-demand-markers", "4");
  const buildingSignature = await scene.getAttribute("data-building-signature");
  const routeFilter = page.getByRole("combobox", { name: "Filter computed routes" });
  await routeFilter.selectOption("OD-NORTH-CLINIC");
  await expect(scene).toHaveAttribute("data-active-route-filter", "OD-NORTH-CLINIC");
  await routeFilter.selectOption("all");
  if (process.env.CAPTURE_STAGE6 === "1") await page.screenshot({ path: "test-results/cascade-stage6-desktop.png", fullPage: false });
  await expect(scene).toHaveAttribute("data-primitive-groups", "8");
  await expect(scene).toHaveAttribute("data-first-state-render-ms", /.+/);
  const startupMetrics = await scene.evaluate((element) => ({ firstStateRenderMs: element.getAttribute("data-first-state-render-ms"), primitiveGroups: element.getAttribute("data-primitive-groups") }));
  const initialPrimitiveGroups = Number(startupMetrics.primitiveGroups);
  expect(Number(startupMetrics.firstStateRenderMs)).toBeGreaterThan(0);
  expect(initialPrimitiveGroups).toBeGreaterThan(0);
  if (process.env.CAPTURE_STAGE6 === "1") {
    const browserMetrics = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      viewport: `${innerWidth}×${innerHeight}`,
      pixelRatio: devicePixelRatio,
      sceneResources: performance.getEntriesByType("resource").filter((entry) => entry.name.includes("CityScene") || entry.name.includes("/cesium/Cesium.js") || entry.name.includes("bright_stars") || entry.name.includes("milkyway_")).map((entry) => ({ name: new URL(entry.name).pathname, durationMs: Number(entry.duration.toFixed(2)), transferBytes: "transferSize" in entry ? (entry as PerformanceResourceTiming).transferSize : null, decodedBytes: "decodedBodySize" in entry ? (entry as PerformanceResourceTiming).decodedBodySize : null }))
    }));
    console.log(`Stage 6 browser performance snapshot ${JSON.stringify({ startupMetrics, browserMetrics })}`);
  }
  const switchStart = Date.now();
  await page.getByRole("button", { name: "Run selected scenario" }).click();
  await expect(scene).toHaveAttribute("data-view", "outage");
  const scenarioSwitchMs = Date.now() - switchStart;
  const outagePrimitiveGroups = Number(await scene.getAttribute("data-primitive-groups"));
  expect(outagePrimitiveGroups).toBeGreaterThan(0);
  await expect(scene).toHaveAttribute("data-active-scenario", "EASTBANK-OUTAGE");
  expect(await scene.getAttribute("data-building-signature")).toBe(buildingSignature);
  const outageChangedRoutes = Number(await scene.getAttribute("data-changed-route-edges"));
  expect(outageChangedRoutes).toBeGreaterThan(0);

  const networkIndex = page.getByText(/NETWORK INDEX/);
  await networkIndex.click();
  await page.locator(".index-item").filter({ hasText: "ZONE-CENTRAL" }).click();
  await expect(page.locator(".scene-selection")).toContainText("newly breached");
  await expect(page.locator(".scene-selection")).toContainText("disruption 8.300 min (target missed)");
  await page.locator(".index-item").filter({ hasText: "SIG-E-CENTRAL" }).click();
  await expect(page.locator(".scene-selection")).toContainText("SIG-E-CENTRAL");
  await expect(page.locator(".scene-selection")).toContainText("failed");

  await page.getByRole("button", { name: "Apply BACKUP-CENTRAL-CROSSING" }).click();
  await expect(scene).toHaveAttribute("data-view", "mitigated");
  expect(Number(await scene.getAttribute("data-primitive-groups"))).toBeGreaterThan(0);
  await expect(page.locator(".scene-selection")).toContainText("restored");
  expect(Number(await scene.getAttribute("data-route-edges"))).toBeGreaterThan(0);
  await page.locator(".index-item").filter({ hasText: "ZONE-CENTRAL" }).click();
  await expect(page.locator(".scene-selection")).toContainText("resolved");
  await expect(page.locator(".scene-selection")).toContainText("disruption 8.300 min (target missed)");

  await page.getByRole("button", { name: "Reset to baseline" }).click();
  await expect(scene).toHaveAttribute("data-view", "baseline");
  expect(Number(await scene.getAttribute("data-primitive-groups"))).toBe(initialPrimitiveGroups);
  await expect(page.locator(".scene-selection")).not.toContainText("restored");
  if (!(await page.locator(".network-index").evaluate((element) => (element as HTMLDetailsElement).open))) await page.locator(".network-index").locator("summary").click();
  await page.locator(".index-item").filter({ hasText: "ZONE-CENTRAL" }).click();
  await expect(page.locator(".scene-selection")).toContainText("target missed");
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.locator(".scene-selection")).toContainText("Scene data");
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("SOUTH-CANAL-BRIDGE-CLOSURE");
  await page.getByRole("button", { name: "Run selected scenario" }).click();
  await expect(scene).toHaveAttribute("data-active-scenario", "SOUTH-CANAL-BRIDGE-CLOSURE");
  await page.locator(".index-item").filter({ hasText: "SEG-H-1-2" }).first().click();
  await expect(page.locator(".scene-selection")).toContainText("closed");
  await expect(page.locator(".scene-selection")).toContainText("0/0 veh/h");
  await page.getByRole("button", { name: "Reset to baseline" }).click();
  await expect(scene).toHaveAttribute("data-view", "baseline");
  expect(Number(await scene.getAttribute("data-primitive-groups"))).toBe(initialPrimitiveGroups);
  expect(await scene.getAttribute("data-building-signature")).toBe(buildingSignature);
  await page.getByRole("combobox", { name: "Scenario" }).selectOption("EASTBANK-OUTAGE");
  await page.getByRole("button", { name: "Run selected scenario" }).click();
  await expect(scene).toHaveAttribute("data-view", "outage");
  expect(Number(await scene.getAttribute("data-primitive-groups"))).toBe(outagePrimitiveGroups);
  await page.getByRole("button", { name: "Reset to baseline" }).click();
  await expect(scene).toHaveAttribute("data-view", "baseline");
  await page.getByRole("button", { name: "2D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toHaveCount(0);
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toHaveCount(1);
  await expect(page.getByTestId("city-scene")).toHaveAttribute("data-building-signature", buildingSignature!);
  if (process.env.CAPTURE_STAGE6 === "1") console.log(`Stage 6 scenario switch to rendered outage state: ${scenarioSwitchMs} ms (Playwright wall clock)`);
  await expectAccessible(page, ".city-scene-wrap");
  expect(externalRequests).toEqual([]);
});

test("2D requests no Cesium assets; local 3D remains usable with remote origins blocked and browser offline", async ({ page, context }) => {
  test.setTimeout(90000);
  const requested: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith("http://127.0.0.1:")) return route.abort();
    return route.continue();
  });
  page.on("request", request => requested.push(new URL(request.url()).pathname));
  await page.goto("/#workshop");
  await expect(page.getByRole("button", { name: "2D", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(requested.some((path) => path.startsWith("/cesium/"))).toBe(false);
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toBeVisible({ timeout: 30000 });
  expect(requested.some((path) => path === "/cesium/Cesium.js")).toBe(true);
  expect(requested.some((path) => path === "/cesium/Widgets/widgets.css")).toBe(true);
  expect(requested.filter((path) => path.startsWith("/cesium/")).length).toBeGreaterThan(2);
  expect(requested.some((path) => path.includes("ion-credit.png"))).toBe(false);
  await page.getByRole("button", { name: "2D", exact: true }).click();
  await page.waitForTimeout(250);
  await context.setOffline(true);
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".city-scene-canvas")).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Run selected scenario" }).click();
  await expect(page.locator(".city-scene-host")).toHaveAttribute("data-view", "outage");
  await expect(page.locator(".scene-context")).toContainText("Synthetic city — not a real location");
  await expect(page.locator(".scene-asset-attribution")).toContainText("no remote map data");
  await context.setOffline(false);
});

test("3D renderer failure offers the retained offline 2D schematic", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
      if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") return null;
      return original.call(this, type as "2d", ...args as []);
    };
  });
  await page.goto("/#workshop");
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("3D view unavailable");
  await page.getByRole("button", { name: "Return to 2D schematic" }).click();
  await expect(page.locator("#map-description")).toContainText("24 intersections");
  await expect(page.getByRole("button", { name: "2D", exact: true })).toHaveAttribute("aria-pressed", "true");
});
