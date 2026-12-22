import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";

const port = process.env.PERF_PROBE_PORT ?? "43931";
const url = `http://127.0.0.1:${port}`;
const server = spawn("npm", ["run", "preview", "--", "--host", "127.0.0.1", "--port", port, "--strictPort"], { stdio: "ignore" });
let browser;
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Preview server did not become ready")), 20_000);
    const poll = async () => {
      try { const response = await fetch(url); if (response.ok) { clearTimeout(timeout); resolve(); return; } } catch {}
      setTimeout(poll, 250);
    };
    poll();
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(url);
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.locator(".city-scene-canvas").waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const initial = await page.evaluate(() => ({
    userAgent: navigator.userAgent, viewport: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio,
    gl: (() => { const canvas = document.querySelector("canvas"); const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl"); const ext = gl?.getExtension("WEBGL_debug_renderer_info"); return ext && gl ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unavailable"; })(),
    resources: performance.getEntriesByType("resource").map((entry) => ({ path: new URL(entry.name).pathname, transferBytes: "transferSize" in entry ? entry.transferSize : null, decodedBytes: "decodedBodySize" in entry ? entry.decodedBodySize : null, durationMs: Number(entry.duration.toFixed(2)) })),
    thirdDimensionalTransferBytes: performance.getEntriesByType("resource").filter((entry) => /\/cesium\/|CityScene-|bright_stars|milkyway_/.test(new URL(entry.name).pathname)).reduce((sum, entry) => sum + ("transferSize" in entry ? entry.transferSize : 0), 0)
  }));
  const cycles = [];
  for (let cycle = 1; cycle <= 20; cycle += 1) {
    await page.getByRole("button", { name: "2D", exact: true }).click();
    await page.locator(".city-scene-canvas").waitFor({ state: "detached", timeout: 10_000 });
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await page.locator(".city-scene-canvas").waitFor({ state: "visible", timeout: 20_000 });
    cycles.push({ cycle, canvasCount: await page.locator(".city-scene-canvas").count(), hostCount: await page.locator(".city-scene-host").count() });
  }
  await page.waitForTimeout(2000);
  const idleStart = Number(await page.locator(".city-scene-host").getAttribute("data-post-render-frames"));
  await page.waitForTimeout(1000);
  const idleEnd = Number(await page.locator(".city-scene-host").getAttribute("data-post-render-frames"));
  const sceneCommandCount = Number(await page.locator(".city-scene-host").getAttribute("data-scene-command-count"));
  const syntheticCesiumRequestCount = requests.filter((request) => new URL(request).pathname.startsWith("/cesium/")).length;
  const syntheticExternalRequests = requests.filter((request) => new URL(request).origin !== url);
  if (cycles.some((cycle) => cycle.canvasCount !== 1 || cycle.hostCount !== 1)) throw new Error("Viewer lifecycle left duplicate host/canvas nodes");
  if (syntheticExternalRequests.length) throw new Error("Synthetic mode unexpectedly made an external request");

  await page.route("https://**/*", (route) => route.abort());
  let started = performance.now();
  await page.getByRole("button", { name: "Real place (online)" }).click();
  const placeEntryLatencyMs = performance.now() - started;
  await page.getByRole("button", { name: "I understand · continue" }).click();
  started = performance.now();
  await page.getByRole("button", { name: "Load bundled sample" }).click();
  await page.getByText(/Bundled offline Westminster snapshot:/).waitFor({ state: "visible", timeout: 20_000 });
  const bundledLoadLatencyMs = performance.now() - started;
  await page.locator(".place-engine-result").waitFor({ state: "visible" });
  const placeBuild = await page.locator("[data-testid=place-workbench]").evaluate((element) => ({
    osmElements: Number(element.getAttribute("data-osm-element-count")), nodes: Number(element.getAttribute("data-graph-node-count")), arcs: Number(element.getAttribute("data-directed-arc-count")), features: Number(element.getAttribute("data-feature-count")),
    graphBuildMs: Number(element.getAttribute("data-graph-build-ms")), engineRunMs: Number(element.getAttribute("data-engine-run-ms")), engineReady: element.getAttribute("data-engine-ready") === "true", heapUsedBytes: performance.memory?.usedJSHeapSize ?? null
  }));

  started = performance.now();
  await page.getByRole("tab", { name: "outage" }).click();
  await page.locator(".place-engine-result").getByText("Hypothetical mapped substation outage", { exact: false }).waitFor({ state: "visible", timeout: 20_000 });
  const scenarioSwitchLatencyMs = performance.now() - started;

  await page.locator(".place-network-index summary").click();
  await page.locator(".place-network-index button").first().waitFor({ state: "visible" });
  started = performance.now();
  await page.locator(".place-network-index button").first().click();
  await page.locator(".place-inspector").waitFor({ state: "visible" });
  const featureSelectionLatencyMs = performance.now() - started;

  started = performance.now();
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.locator(".place-scene-host").waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(() => Number(document.querySelector(".place-scene-host")?.getAttribute("data-first-frame-ms")) > 0, null, { timeout: 30_000 });
  const place3DReadyLatencyMs = performance.now() - started;
  const placeScene = await page.locator(".place-scene-host").evaluate((element) => ({
    imagery: element.getAttribute("data-map-imagery"), dpr: Number(element.getAttribute("data-device-pixel-ratio")), resolutionScale: Number(element.getAttribute("data-resolution-scale")),
    canvasWidth: Number(element.getAttribute("data-canvas-width")), canvasClientWidth: Number(element.getAttribute("data-canvas-client-width")), canvasHeight: Number(element.getAttribute("data-canvas-height")), canvasClientHeight: Number(element.getAttribute("data-canvas-client-height")),
    firstFrameMs: Number(element.getAttribute("data-first-frame-ms")), entityCount: Number(element.getAttribute("data-entity-count")), commandListCount: Number(element.getAttribute("data-command-list-count")), postRenderFrames: Number(element.getAttribute("data-post-render-frames")), requestRenderMode: element.getAttribute("data-request-render-mode")
  }));
  const placeExternalRequests = requests.filter((request) => new URL(request).origin !== url);
  const result = {
    capturedAt: new Date().toISOString(), environment: "Automated headless Chromium; renderer may be SwiftShader/software. Timings are not representative device GPU evidence.", initial,
    synthetic: { cesiumRequestCount: syntheticCesiumRequestCount, externalRequests: syntheticExternalRequests, idleObservation: { seconds: 1, postRenderDelta: idleEnd - idleStart, commandListCount: sceneCommandCount, commandListIsCesiumInternal: true }, viewerCreateDisposeCycles: cycles },
    place: { entryLatencyMs: Number(placeEntryLatencyMs.toFixed(2)), bundledLoadLatencyMs: Number(bundledLoadLatencyMs.toFixed(2)), scenarioSwitchLatencyMs: Number(scenarioSwitchLatencyMs.toFixed(2)), featureSelectionLatencyMs: Number(featureSelectionLatencyMs.toFixed(2)), switchTo3DReadyLatencyMs: Number(place3DReadyLatencyMs.toFixed(2)), graphAndEngine: placeBuild, scene: placeScene, externalRequests: placeExternalRequests, browserAllowlistPass: placeExternalRequests.every((request) => ["services.arcgisonline.com", "elevation3d.arcgis.com"].includes(new URL(request).hostname)) }
  };
  if (!placeBuild.engineReady || !Number.isFinite(placeBuild.graphBuildMs) || !Number.isFinite(placeBuild.engineRunMs)) throw new Error("Place graph/engine metrics were not available");
  if (!result.place.browserAllowlistPass) throw new Error("Unexpected external request in Place mode");
  await writeFile("stage8-perf-probe.json", `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
