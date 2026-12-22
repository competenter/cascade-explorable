import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";

const port = process.env.LIVE_SMOKE_PORT ?? "43932";
const url = `http://127.0.0.1:${port}`;
const server = spawn("npm", ["run", "dev", "--", "--host", "127.0.0.1", "--port", port, "--strictPort"], { stdio: "inherit" });
let browser;
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Vite dev server did not become ready within 20 seconds.")), 20_000);
    const poll = async () => {
      try { const response = await fetch(url); if (response.ok) { clearTimeout(timeout); resolve(); return; } } catch {}
      setTimeout(poll, 250);
    };
    poll();
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  const browserHosts = new Set();
  page.on("request", (request) => { if (request.url().startsWith("https://")) browserHosts.add(new URL(request.url()).hostname); });
  await page.goto(url);
  await page.getByRole("button", { name: "Real place (online)" }).click();
  await page.getByRole("button", { name: "I understand · continue" }).click();
  await page.getByLabel("Analysis radius").selectOption("500");
  await page.getByRole("button", { name: "Load OSM snapshot" }).click();
  await page.getByText(/Fresh OSM snapshot:/).waitFor({ state: "visible", timeout: 90_000 });
  const snapshot = await page.locator("[data-testid=place-workbench]").evaluate((element) => ({ osmElements: Number(element.getAttribute("data-osm-element-count")), nodes: Number(element.getAttribute("data-graph-node-count")), arcs: Number(element.getAttribute("data-directed-arc-count")), features: Number(element.getAttribute("data-feature-count")), engineReady: element.getAttribute("data-engine-ready") === "true" }));
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.getByText("Esri World Imagery", { exact: true }).waitFor({ state: "visible", timeout: 45_000 });
  const imageryState = await page.locator(".place-imagery-status").innerText();
  const result = { capturedAt: new Date().toISOString(), place: "Westminster coordinates (live, 500 m radius)", snapshot, imageryState, browserHosts: [...browserHosts], note: "Optional live smoke only; public services can rate-limit or be unavailable. Browser rendering is headless/SwiftShader and is not device-GPU evidence." };
  if ([...browserHosts].some((host) => !["services.arcgisonline.com", "elevation3d.arcgis.com"].includes(host))) throw new Error(`Unexpected browser host: ${[...browserHosts].join(", ")}`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
