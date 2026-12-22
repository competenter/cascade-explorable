import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The engine's own output (compiled by `npm run build`) is the oracle: the page must show what the engine computes.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { runClosureExperiment } = require("../../dist/explorable/runClosure.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { extractFacts } = require("../../dist/explorable/facts.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { explain } = require("../../dist/explorable/explain.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { scenarioInput } = require("../../dist/data/scenario.js");

const expected = (ids: string[]) => {
  const r = runClosureExperiment(scenarioInput, ids);
  const facts = extractFacts(scenarioInput, r.baseline, r.live, ids);
  return { facts, explanation: explain(facts), time: facts.indicators.travelTime.changePercent };
};
const road = (page: Page, id: string) => page.locator(`[data-segment="${id}"]`);
const closeRoad = async (page: Page, id: string) => { await road(page, id).click(); await page.getByTestId("toggle-closure").click(); };
const metrics = (page: Page) => page.locator(".xp-ind").innerText();

async function openExplorer(page: Page) {
  const outgoing: string[] = []; const errors: string[] = [];
  page.on("request", (request) => { const url = request.url(); if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:") && !url.startsWith("blob:")) outgoing.push(url); });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#free-play");
  await expect(page.getByRole("heading", { name: "What happens when a road closes?" })).toBeVisible();
  return { outgoing, errors };
}

test("1 · initial baseline: the whole city, three indicators at baseline, model disclaimer, no external requests", async ({ page }) => {
  const { outgoing, errors } = await openExplorer(page);
  await expect(page.getByTestId("explorer")).toContainText("invented city of 24 intersections joined by 38 roads");
  await expect(page.getByTestId("explorer")).toContainText("not a prediction of any real city");
  await expect(page.locator(".xp-road")).toHaveCount(38);
  const map = page.getByTestId("explorer-map");
  await expect(map).toHaveAttribute("data-closed", "");
  await expect(map).toHaveAttribute("data-ghost", "on");
  await expect(page.locator(".xp-node")).toHaveCount(24);
  await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
  await expect(page.getByTestId("indicator-time")).toContainText("9,450 → 9,450");
  await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-live", "2");
  await expect(page.getByTestId("indicator-stranded")).toContainText("None");
  await expect(page.getByTestId("headline")).toContainText("No road is closed");
  await expect(page.getByTestId("reset")).toBeDisabled();
  await expect(page.locator(".xp-road[data-state='over']")).toHaveCount(2);
  expect(outgoing).toEqual([]); expect(errors).toEqual([]);
  expect(page.url()).toContain("#free-play");
});

test("2 · selecting a road highlights it, shows traffic and capacity, and explains the experiment before anything changes", async ({ page }) => {
  await openExplorer(page);
  await road(page, "SEG-H-2-3").click();
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".xp-selected-ring")).toHaveCount(1);
  const card = page.getByTestId("road-card");
  await expect(card).toContainText("D3–E3");
  await expect(card).toContainText("Arterial road");
  const base = expected([]).facts;
  expect(base.closed).toEqual([]);
  await expect(card).toContainText("354");
  await expect(page.getByTestId("expect")).toContainText("354 vehicles per hour that use it today must find other routes");
  await expect(page.getByTestId("toggle-closure")).toHaveText("Close road D3–E3");
  // Selecting changes nothing about the simulation.
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
  await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
  // The dropdown is an equivalent route to the same selection.
  await page.getByLabel("Or choose a road").selectOption("SEG-V-1-2");
  await expect(road(page, "SEG-V-1-2")).toHaveAttribute("aria-pressed", "true");
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("aria-pressed", "false");
});

test("3 · closing a road recomputes with the engine: metrics, redistribution and explanation match the model", async ({ page }) => {
  await openExplorer(page);
  await closeRoad(page, "SEG-H-2-3");
  const e = expected(["SEG-H-2-3"]);
  expect(e.time).toBeGreaterThan(3.3); expect(e.time).toBeLessThan(3.5);
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-2-3");
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%");
  expect(Number(await page.getByTestId("indicator-time").getAttribute("data-change"))).toBeCloseTo(e.time, 3);
  await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-live", String(e.facts.indicators.overloaded.live.length));
  await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-baseline", "2");
  await expect(page.getByTestId("indicator-stranded")).toContainText("None");
  await expect(page.getByTestId("headline")).toHaveText(e.explanation.headline);
  await expect(page.getByTestId("headline")).toContainText("pushed road D2–E2 over its capacity (66% → 124%); city travel time rose 3.4%");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-explanation-kind", "overload");
  // Closed road is marked three ways: state attribute, accessible name, drawn ✕.
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("data-state", "closed");
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("aria-label", /closed, 0 vehicles per hour, was 354 before/);
  await expect(page.locator(".xp-x")).toHaveCount(1);
  // The overloaded alternative and the biggest gains/losses are visible on the map, with numbers from the engine.
  await expect(road(page, "SEG-H-1-3")).toHaveAttribute("data-state", "over");
  for (const gain of e.facts.gainers) await expect(page.locator(".xp-delta.up", { hasText: `+${Math.round(gain.delta)}` })).toHaveCount(1);
  for (const loss of e.facts.losers) await expect(page.locator(".xp-delta.down", { hasText: `−${Math.round(Math.abs(loss.delta))}` })).toHaveCount(1);
  await expect(page.getByTestId("live-region")).toContainText("City travel time +3.4%");
  await expect(page.getByTestId("toggle-closure")).toHaveText("Reopen road D3–E3");
});

test("4 · the baseline ghost stays visible behind the disrupted network and can be switched off", async ({ page }) => {
  await openExplorer(page);
  const ghosts = page.locator(".xp-ghost");
  const before = await ghosts.count();
  expect(before).toBe(22); // roads that carry baseline traffic: 38 minus the 16 idle ones
  await closeRoad(page, "SEG-H-2-2");
  await expect(page.locator(".xp-closed .xp-ghost")).toHaveCount(1); // where the traffic used to be
  expect(await ghosts.count()).toBe(before);
  const widthOf = async (id: string, cls: string) => (await page.locator(`.xp-seg[data-seg="${id}"] ${cls}`).evaluateAll((els) => els.map((el) => parseFloat((el as unknown as SVGElement).style.strokeWidth))))[0] ?? 0; // 0 when the road carried nothing in that layer
  // A road that gained traffic draws its live flow wider than its baseline ghost (the ghost adds a 3-unit margin); a road that was idle has no ghost at all.
  const gained = expected(["SEG-H-2-2"]).facts.gainers[0];
  const ghostW = await widthOf(gained.segmentId, ".xp-ghost"); const flowW = await widthOf(gained.segmentId, ".xp-flow");
  expect(flowW).toBeGreaterThan(ghostW - 3);
  await page.getByLabel("Show baseline traffic as a ghost").uncheck();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-ghost", "off");
  await expect(ghosts).toHaveCount(0);
  await page.getByLabel("Show baseline traffic as a ghost").check();
  await expect(ghosts).toHaveCount(before);
});

test("5 · closing the busiest road lowers the overloaded count yet raises travel time, and says why", async ({ page }) => {
  await openExplorer(page);
  await closeRoad(page, "SEG-H-2-2");
  await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-live", "0");
  await expect(page.getByTestId("indicator-overloaded")).toContainText("2 fewer");
  await expect(page.getByTestId("indicator-time")).toContainText("+3.2%");
  const text = await page.getByTestId("explanation").innerText();
  expect(text).toContain("Fewer roads are over capacity (2 → 0), yet city travel time rose 3.2%");
  expect(text).toContain("was over capacity before and no longer counts because it is closed");
  expect(text).toContain("Traffic did not disappear");
  await expect(page.getByTestId("explanation")).toContainText("not a forecast");
});

test("6 · closing a road nobody uses changes nothing and says so honestly", async ({ page }) => {
  await openExplorer(page);
  await road(page, "SEG-H-0-0").click();
  await expect(page.getByTestId("expect")).toContainText("No modelled trip uses this road today");
  await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("headline")).toContainText("No modelled trip used road A1–B1, so closing it changes nothing.");
  await expect(page.getByTestId("indicator-time")).toContainText("no change");
  await expect(page.getByTestId("indicator-overloaded")).toContainText("no change");
  await expect(page.getByTestId("indicator-stranded")).toContainText("None");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-explanation-kind", "unused");
});

test("7 · several closures combine, results match the engine, and reopening one restores the single-closure state exactly", async ({ page }) => {
  await openExplorer(page);
  await closeRoad(page, "SEG-H-2-3");
  const single = await metrics(page); const singleHeadline = await page.getByTestId("headline").innerText();
  await closeRoad(page, "SEG-H-1-3");
  const pair = expected(["SEG-H-1-3", "SEG-H-2-3"]);
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-1-3,SEG-H-2-3");
  await expect(page.getByTestId("headline")).toHaveText(pair.explanation.headline);
  await expect(page.getByTestId("explanation")).toContainText("The closures overlap, so the results are for all 2 closed roads together.");
  expect(Number(await page.getByTestId("indicator-time").getAttribute("data-change"))).toBeCloseTo(pair.time, 3);
  expect(await metrics(page)).not.toEqual(single);
  await page.locator(".xp-closed-list").getByRole("button", { name: "Reopen road D2–E2" }).click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-2-3");
  expect(await metrics(page)).toEqual(single);
  await expect(page.getByTestId("headline")).toHaveText(singleHeadline);
});

test("8 · reset restores the exact baseline, and repeated experiments leave no residue", async ({ page }) => {
  await openExplorer(page);
  const initialMetrics = await metrics(page); const initialHeadline = await page.getByTestId("headline").innerText();
  const initialRoads = await page.locator(".xp-road").evaluateAll((els) => els.map((el) => `${el.getAttribute("data-segment")}|${el.getAttribute("data-state")}|${el.getAttribute("aria-label")}`));
  for (const [first, second] of [["SEG-H-2-3", "SEG-V-0-5"], ["SEG-H-2-2", "SEG-H-0-0"], ["SEG-V-1-5", "SEG-H-3-3"]]) {
    await closeRoad(page, first!); await closeRoad(page, second!);
    await expect(page.getByTestId("reset")).toBeEnabled();
    await page.getByTestId("reset").click();
    await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
    expect(await metrics(page)).toEqual(initialMetrics);
    await expect(page.getByTestId("headline")).toHaveText(initialHeadline);
    await expect(page.locator(".xp-x")).toHaveCount(0);
    await expect(page.locator(".xp-selected-ring")).toHaveCount(0);
    await expect(page.locator(".xp-closed-list")).toHaveCount(0);
    await expect(page.getByTestId("live-region")).toHaveText("All roads reopened. Baseline restored.");
    await expect(page.getByTestId("road-card")).toContainText("Select a road on the map");
    expect(await page.locator(".xp-road").evaluateAll((els) => els.map((el) => `${el.getAttribute("data-segment")}|${el.getAttribute("data-state")}|${el.getAttribute("aria-label")}`))).toEqual(initialRoads);
  }
  // After all that, an experiment gives the same answer as a fresh page would: no accumulated state.
  await closeRoad(page, "SEG-H-2-3");
  expect(Number(await page.getByTestId("indicator-time").getAttribute("data-change"))).toBeCloseTo(expected(["SEG-H-2-3"]).time, 3);
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%");
});

test("9 · leaving and re-entering the explorable starts from a clean baseline", async ({ page }) => {
  await openExplorer(page);
  await closeRoad(page, "SEG-H-2-3");
  await page.getByRole("link", { name: "Network overview and power-outage workshop" }).click();
  await expect(page.locator(".scenario-heading h1")).toBeVisible();
  expect(page.url()).toContain("#workshop");
  await page.getByRole("button", { name: "Open the explorable" }).click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
  await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
});

test("10 · the whole loop works from the keyboard, with announcements and visible focus", async ({ page }) => {
  await openExplorer(page);
  await road(page, "SEG-V-0-1").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".xp-road:focus")).toHaveCount(1);
  const focused = await page.locator(".xp-road:focus").getAttribute("data-segment");
  expect(focused).not.toBe("SEG-V-0-1");
  await road(page, "SEG-H-2-3").focus();
  await page.keyboard.press("Enter");
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("toggle-closure").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-2-3");
  await expect(page.getByTestId("live-region")).toContainText("City travel time +3.4%");
  await expect(page.getByTestId("live-region")).toHaveAttribute("aria-live", "polite");
  await page.getByTestId("reset").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
  // Exactly one road is a tab stop at a time (roving tabindex), not 38.
  await expect(page.locator('.xp-road[tabindex="0"]')).toHaveCount(1);
  // Focus is visible: the focused road's halo is drawn.
  await road(page, "SEG-H-2-3").focus();
  expect(await road(page, "SEG-H-2-3").locator(".xp-halo").evaluate((el) => getComputedStyle(el).opacity)).toBe("0.55");
});

test("11 · the explorable passes an automated accessibility scan with a closure applied", async ({ page }) => {
  await openExplorer(page);
  await closeRoad(page, "SEG-H-2-3");
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(scan.violations, JSON.stringify(scan.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) })))).toEqual([]);
});

test("12 · phone-width layout: one column, nothing overflows, roads are easy to hit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExplorer(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await page.getByTestId("explorer-map").boundingBox();
  expect(box!.width).toBeGreaterThan(330);
  const hit = await road(page, "SEG-H-2-3").locator(".xp-hit").boundingBox();
  expect(hit!.height).toBeGreaterThanOrEqual(30); // 44 CSS px is the touch guideline; 64 viewBox units render at about 32 px here
  expect(hit!.width).toBeGreaterThan(40);
  await closeRoad(page, "SEG-H-2-3");
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const small = await page.locator(".xp button, .xp select, .xp input").evaluateAll((els) => els.flatMap((el) => { const r = el.getBoundingClientRect(); return r.height < 24 || r.width < 24 ? [el.outerHTML.slice(0, 80)] : []; }));
  expect(small).toEqual([]);
});

test("13 · a closure recomputes and repaints quickly", async ({ page }, testInfo) => {
  await openExplorer(page);
  await road(page, "SEG-H-2-3").click();
  const ms = await page.evaluate(async () => {
    const map = document.querySelector("[data-testid=explorer-map]")!; const button = document.querySelector<HTMLButtonElement>("[data-testid=toggle-closure]")!;
    const t0 = performance.now();
    const done = new Promise<number>((resolve) => new MutationObserver((_, o) => { o.disconnect(); requestAnimationFrame(() => resolve(performance.now() - t0)); }).observe(map, { attributes: true, attributeFilter: ["data-closed"] }));
    button.click(); return done;
  });
  const compute = Number(await page.getByTestId("explorer").getAttribute("data-compute-ms"));
  testInfo.annotations.push({ type: "click-to-paint-ms", description: ms.toFixed(1) }, { type: "engine-compute-ms", description: compute.toFixed(2) });
  console.log(`click-to-paint ${ms.toFixed(1)} ms; engine compute ${compute.toFixed(2)} ms`);
  expect(compute).toBeLessThan(100);
  expect(ms).toBeLessThan(500);
});
