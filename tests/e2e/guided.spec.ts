import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The engine's compiled output (from `npm run build`) is the oracle: the page must show what the engine computes.
/* eslint-disable @typescript-eslint/no-require-imports */
const g = require("../../dist/explorable/guided.js");
const { scenarioInput } = require("../../dist/data/scenario.js");
const { buildNetworks } = require("../../dist/explorable/networks.js");
const { sweepSingleClosures } = require("../../dist/explorable/sweep.js");
const { bprMultiplier } = require("../../dist/explorable/concepts.js");
const { formatPercentChange } = require("../../dist/explorable/indicators.js");
/* eslint-enable @typescript-eslint/no-require-imports */

const networks = buildNetworks(scenarioInput);
const IDS: string[] = [...g.GUIDED_IDS];
const road = (page: Page, id: string) => page.locator(`[data-segment="${id}"]`);
const panel = (page: Page) => page.getByTestId("guided-panel");

function watch(page: Page) {
  const outgoing: string[] = []; const errors: string[] = [];
  page.on("request", (request) => { const url = request.url(); if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:") && !url.startsWith("blob:")) outgoing.push(url); });
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  return { outgoing, errors };
}
async function openGuided(page: Page, id?: string) {
  await page.goto(id ? `/#experiment/${id}` : "/");
  await expect(panel(page)).toHaveAttribute("data-ready", "true");
}
const run = async (page: Page, outcome: string) => { await page.getByTestId(`predict-${outcome}`).check(); await page.getByTestId("guided-run").click(); await expect(page.getByTestId("guided-reveal")).toBeVisible(); };

test("A · the explorable is the default entry, with no external requests, and the workshop is one link away and back", async ({ page }) => {
  const { outgoing, errors } = watch(page);
  await openGuided(page);
  await expect(page.getByRole("heading", { name: "What happens when a road closes?" })).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-experiment", IDS[0]);
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("link", { name: "Network overview and power-outage workshop" }).click();
  await expect(page.locator(".scenario-heading h1")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#workshop");
  await page.goBack();
  await expect(page.getByTestId("explorer")).toBeVisible();
  await page.goForward();
  await expect(page.locator(".scenario-heading h1")).toBeVisible();
  await page.reload();
  await expect(page.locator(".scenario-heading h1")).toBeVisible(); // a refresh stays on the workshop
  await page.getByRole("button", { name: "Open the explorable" }).click();
  await expect(page.getByTestId("explorer")).toBeVisible();
  expect(outgoing).toEqual([]); expect(errors).toEqual([]);
});

test("B · direct links and refreshes land on the same experiment, mode and view", async ({ page }) => {
  await openGuided(page, "the-bridge");
  await expect(panel(page)).toHaveAttribute("data-experiment", "the-bridge");
  await page.reload();
  await expect(panel(page)).toHaveAttribute("data-experiment", "the-bridge");
  await page.goto("/#free-play");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-mode", "free");
  await page.reload();
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-mode", "free");
  await page.goto("/#experiment/not-an-experiment");
  await expect(panel(page)).toHaveAttribute("data-experiment", IDS[0]);
  await page.goto("/#close-a-road"); // the Stage 3 link still works
  await expect(panel(page)).toHaveAttribute("data-experiment", IDS[0]);
});

for (const id of IDS) {
  test(`C · guided experiment "${id}": question, prediction, run and reveal all match the engine`, async ({ page }) => {
    const experiment = g.buildGuidedExperiment(scenarioInput, id);
    const expectedRun = g.runSetup(scenarioInput, experiment.setup);
    const reference = experiment.reference ? g.runSetup(scenarioInput, experiment.reference) : undefined;
    await openGuided(page, id);
    await expect(page.getByTestId("guided-question")).toHaveText(experiment.question);
    await expect(page.getByTestId("guided-run")).toBeDisabled(); // no run without a prediction
    await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
    await expect(page.getByTestId("explorer")).toHaveAttribute("data-network", experiment.setup.network);
    await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
    // Predict something wrong on purpose when possible, to exercise the "differs" branch; the right answer otherwise.
    const wrong = ["unchanged", "slower", "overload", "stranded"].find((o) => o !== expectedRun.outcome)!;
    await run(page, wrong);
    const reveal = page.getByTestId("guided-reveal");
    await expect(reveal).toHaveAttribute("data-verdict", "differs");
    await expect(reveal).toHaveAttribute("data-actual", expectedRun.outcome);
    await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", experiment.setup.closed.join(","));
    await expect(page.getByTestId("explorer")).toHaveAttribute("data-traffic", String(experiment.setup.demand));
    await expect(page.getByTestId("indicator-time")).toHaveAttribute("data-change", expectedRun.facts.indicators.travelTime.changePercent.toFixed(4));
    await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-live", String(expectedRun.facts.indicators.overloaded.live.length));
    await expect(page.getByTestId("indicator-stranded")).toHaveAttribute("data-live", expectedRun.facts.indicators.stranded.live.toFixed(3));
    await expect(page.getByTestId("headline")).toHaveText(expectedRun.explanation.headline);
    const expectedReveal = g.buildReveal(experiment, wrong, expectedRun, reference);
    await expect(reveal).toContainText(expectedReveal.headline);
    for (const line of expectedReveal.lines) await expect(reveal).toContainText(line);
    await expect(page.getByTestId(`step-${id}`)).toHaveText("✓");
    // Resetting returns to the question with the same experiment and a clean map.
    await page.getByTestId("guided-retry").click();
    await expect(panel(page)).toHaveAttribute("data-phase", "predict");
    await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
    await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
    await expect(page.getByTestId(`predict-${wrong}`)).not.toBeChecked();
    await expect(page.getByTestId("guided-run")).toBeDisabled();
    // Running again and predicting right gives a match, and the same numbers as before.
    await run(page, expectedRun.outcome);
    await expect(page.getByTestId("guided-reveal")).toHaveAttribute("data-verdict", "match");
    await expect(page.getByTestId("indicator-time")).toHaveAttribute("data-change", expectedRun.facts.indicators.travelTime.changePercent.toFixed(4));
  });
}

test("D · moving to the next experiment starts clean: no closure, prediction, selection or network carries over", async ({ page }) => {
  await openGuided(page, "fewer-connections");
  await run(page, "stranded");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-network", "reduced");
  await page.getByTestId("guided-next").click();
  await expect(panel(page)).toHaveAttribute("data-experiment", "rush-hour");
  await expect(panel(page)).toHaveAttribute("data-phase", "predict");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-network", "original");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-traffic", "2"); // that experiment's own setting, shown before any closure
  await expect(page.locator("[data-testid^=predict-]:checked")).toHaveCount(0);
  await expect(page.getByTestId("hypothetical-banner")).toHaveCount(0);
  await expect(page.locator(".xp-selected-ring")).toHaveCount(0);
  await expect(page.getByTestId("indicator-time")).toContainText("Baseline");
  expect(new URL(page.url()).hash).toBe("#experiment/rush-hour");
  // The last experiment leads on to free play.
  await run(page, "overload");
  await page.getByTestId("guided-next").click();
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-mode", "free");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
});

test("E · the thinner network is clearly labelled as hypothetical, and the comparison with the original city comes from the engine", async ({ page }) => {
  const experiment = g.buildGuidedExperiment(scenarioInput, "fewer-connections");
  const reducedRun = g.runSetup(scenarioInput, experiment.setup);
  const originalRun = g.runSetup(scenarioInput, experiment.reference);
  await openGuided(page, "fewer-connections");
  await expect(page.getByTestId("hypothetical-banner")).toContainText("Hypothetical network");
  await expect(page.getByTestId("hypothetical-banner")).toContainText("This is not the original city");
  await expect(page.getByTestId("map-status")).toContainText("Hypothetical");
  await expect(page.locator(".xp-removed")).toHaveCount(networks.reduced.removed.length);
  await expect(page.locator(".xp-road")).toHaveCount(networks.reduced.segments.length);
  await run(page, "unchanged");
  const table = page.getByTestId("network-compare");
  await expect(table).toBeVisible();
  const reducedRow = page.getByTestId("compare-reduced"); const originalRow = page.getByTestId("compare-original");
  await expect(reducedRow).toContainText("hypothetical");
  await expect(reducedRow).toContainText(`${Math.round(reducedRun.facts.indicators.stranded.live)} veh/h`);
  await expect(originalRow).toContainText("None");
  await expect(originalRow).toContainText(formatPercentChange(originalRun.facts.indicators.travelTime.changePercent));
  await expect(page.getByTestId("headline")).toContainText("with no route to their destination");
  await expect(page.getByTestId("explanation")).toContainText("just one road");
  await expect(page.getByTestId("stranded-caveat")).toBeVisible(); // travel time falls only because trips are cut off
});

test("F · free play: the same closure in both networks, with carry-over, removed roads and the weak-spot challenge", async ({ page }) => {
  await page.goto("/#free-play");
  await expect(page.getByTestId("design-controls")).toBeVisible();
  const rows = sweepSingleClosures(networks.reduced.input).stranding.map((row: { segmentId: string }) => row.segmentId);
  expect(rows.length).toBe(3);
  await road(page, "SEG-H-2-3").click(); await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("network-compare")).toBeVisible();
  await page.getByTestId("network-reduced").click();
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-network", "reduced");
  await expect(page.getByTestId("live-region")).toContainText("1 closed road was carried over");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-2-3");
  // A road that only exists in the original city is not carried over, and the page says so.
  await page.getByTestId("network-original").click();
  await page.getByTestId("reset").click();
  await road(page, "SEG-V-0-1").click(); await page.getByTestId("toggle-closure").click();
  await page.getByTestId("network-reduced").click();
  await expect(page.getByTestId("live-region")).toContainText("does not exist in this network");
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "");
  await expect(page.locator('[data-segment="SEG-V-0-1"]')).toHaveCount(0);
  // The challenge counts the roads whose closure cuts trips off.
  await expect(page.getByTestId("weak-spots")).toContainText("3 single closures cut trips off");
  await expect(page.getByTestId("weak-spots-found")).toHaveText("0");
  let found = 0;
  for (const id of rows) {
    await page.getByTestId("reset").click(); // reset returns to the original city: the visitor must go back to the thin one
    await page.getByTestId("network-reduced").click();
    await road(page, id).click(); await page.getByTestId("toggle-closure").click();
    found += 1;
    await expect(page.getByTestId("weak-spots-found")).toHaveText(String(found));
    await expect(page.getByTestId("indicator-stranded")).not.toContainText("None");
  }
  await expect(page.getByTestId("weak-spots")).toContainText("That is all of them");
});

test("G · traffic level changes the baseline and results exactly as the engine says", async ({ page }) => {
  await page.goto("/#free-play");
  await page.getByTestId("traffic-2").click();
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-traffic", "2");
  const doubled = g.runSetup(scenarioInput, { network: "original", demand: 2, closed: ["SEG-V-0-5"] });
  const base = g.runSetup(scenarioInput, { network: "original", demand: 2, closed: [] });
  await expect(page.getByTestId("indicator-overloaded")).toHaveAttribute("data-live", String(base.facts.indicators.overloaded.live.length));
  await road(page, "SEG-V-0-5").click(); await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("indicator-time")).toHaveAttribute("data-change", doubled.facts.indicators.travelTime.changePercent.toFixed(4));
  await page.getByTestId("traffic-1").click();
  const normal = g.runSetup(scenarioInput, { network: "original", demand: 1, closed: ["SEG-V-0-5"] });
  await expect(page.getByTestId("indicator-time")).toHaveAttribute("data-change", normal.facts.indicators.travelTime.changePercent.toFixed(4));
});

test("H · before/after switch redraws the baseline without changing the experiment", async ({ page }) => {
  await page.goto("/#free-play");
  await expect(page.getByTestId("view-before")).toHaveCount(0); // nothing to compare until a road closes
  await road(page, "SEG-H-2-3").click(); await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-view", "after");
  await expect(page.locator(".xp-closed-line")).toHaveCount(1);
  await page.getByTestId("view-before").click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-view", "before");
  await expect(page.locator(".xp-closed-line")).toHaveCount(0);
  await expect(page.locator(".xp-closing-line")).toHaveCount(1);
  await expect(page.getByTestId("view-before")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".xp-road[data-state='over']")).toHaveCount(2); // the baseline's two overloaded roads
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%"); // indicators describe the experiment, not the view
  await page.getByTestId("view-after").click();
  await expect(page.locator(".xp-closed-line")).toHaveCount(1);
  // Straight horizontal strokes have a zero-height box, so count the bands instead of asking Playwright if one is "visible".
  expect(await page.locator(".xp-change-band").count()).toBeGreaterThan(0);
});

test("I · keyboard: predict, run, reset and move to the next experiment without a mouse; focus is visible and follows the content", async ({ page }) => {
  await openGuided(page, "busiest-road");
  await page.getByTestId("predict-unchanged").focus();
  await page.keyboard.press("ArrowDown"); // radio groups move with the arrow keys
  await expect(page.getByTestId("predict-slower")).toBeChecked();
  const outline = await page.getByTestId("predict-slower").evaluate((el) => { (el as HTMLElement).focus(); return getComputedStyle(el).outlineWidth; });
  expect(parseFloat(outline)).toBeGreaterThanOrEqual(2);
  await page.getByTestId("guided-run").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("guided-reveal")).toBeVisible();
  await expect(page.locator("#xp-guided-title")).toBeFocused(); // focus moves to the new content
  await expect(page.getByTestId("live-region")).toContainText("City travel time");
  await page.getByTestId("guided-retry").focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toHaveAttribute("data-phase", "predict");
  await expect(page.locator("#xp-guided-title")).toBeFocused();
  const stepOutline = await page.getByTestId(`step-${IDS[1]}`).evaluate((el) => { (el as HTMLElement).focus(); return getComputedStyle(el).outlineWidth; });
  expect(parseFloat(stepOutline)).toBeGreaterThanOrEqual(2);
  await page.getByTestId(`step-${IDS[1]}`).press("Enter");
  await expect(panel(page)).toHaveAttribute("data-experiment", IDS[1]);
  // Map roads stay reachable and operable by keyboard.
  await road(page, "SEG-H-2-3").focus(); await page.keyboard.press("Enter");
  await expect(page.getByTestId("road-card")).toContainText("D3–E3");
});

test("J · the learn panel: seven ideas, three optional deeper notes, an interactive BPR curve that uses the model's formula, and the limits", async ({ page }) => {
  await openGuided(page);
  const learn = page.getByTestId("learn-panel");
  for (const term of ["Road capacity", "Congestion", "Bottleneck", "Traffic redistribution", "Redundancy", "Accessibility", "Network resilience"]) await expect(learn).toContainText(term);
  await expect(page.getByTestId("model-limits")).toContainText("invented");
  await expect(page.getByTestId("model-limits")).toContainText("gridlock");
  await page.getByTestId("deeper-bpr").locator("summary").click();
  for (const [load, label] of [[100, "1.15"], [150, bprMultiplier(1.5).toFixed(2)], [50, bprMultiplier(0.5).toFixed(2)]] as const) {
    await page.locator("#xp-bpr-range").fill(String(load));
    await expect(page.getByTestId("bpr-load")).toHaveText(`${load}%`);
    await expect(page.getByTestId("bpr-result")).toContainText(`${label}×`);
  }
  await page.getByTestId("deeper-dijkstra").locator("summary").click();
  await page.getByTestId("deeper-msa").locator("summary").click();
  await expect(page.getByTestId("deeper-msa")).toContainText("fixed 30 rounds");
  await expect(page.getByTestId("deeper-msa")).toContainText("does not test whether");
});

test("K · accessibility: no axe violations in the guided question, the reveal, the hypothetical comparison, free play and the open learn panel", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); // axe must not sample a colour mid-transition
  const scan = async (name: string) => {
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), name).toEqual([]);
  };
  await openGuided(page, "fewer-connections");
  await scan("question");
  await run(page, "stranded");
  await scan("reveal + comparison");
  await page.goto("/#free-play");
  await page.getByTestId("network-reduced").click();
  await road(page, "SEG-H-0-4").click(); await page.getByTestId("toggle-closure").click();
  await page.getByTestId("view-before").click();
  await scan("free play, hypothetical, before view");
  for (const note of ["bpr", "dijkstra", "msa"]) await page.getByTestId(`deeper-${note}`).locator("summary").click();
  await scan("learn panel open");
});

test("O · a new experiment is not ticked as done, and the result announcement says whether the prediction held", async ({ page }) => {
  await openGuided(page);
  await run(page, "unchanged");
  const verdict = (await page.getByTestId("guided-reveal").locator(".xp-verdict").textContent())!.replace(/^[✓↔]\s*/, "");
  await expect(page.getByTestId("live-region")).toContainText(verdict);
  await page.getByTestId("guided-next").click();
  await expect(panel(page)).toHaveAttribute("data-phase", "predict");
  await expect(page.getByTestId(`step-${IDS[0]}`)).toHaveText("✓");
  await expect(page.getByTestId(`step-${IDS[1]}`)).toHaveText("2");
});

test("P · narrow phones: no sideways scroll, the comparison is fully visible, and the disabled Run instruction is readable", async ({ browser }) => {
  for (const width of [320, 360, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await context.newPage();
    await openGuided(page, "fewer-connections");
    // The instruction must not be dimmed: full opacity, so its contrast is that of its own colours.
    await expect(page.getByTestId("guided-run")).toHaveCSS("opacity", "1");
    await expect(page.getByTestId("guided-run")).toHaveCSS("color", "rgb(182, 195, 199)");
    await run(page, "stranded");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(0);
    expect(await page.locator(".xp-table-wrap").evaluate((el) => el.scrollWidth - el.clientWidth), `${width}px table`).toBeLessThanOrEqual(0);
    await context.close();
  }
});

test("Q · if a lazy part of the app cannot be loaded, the page says so instead of going blank", async ({ page }) => {
  await page.route(/ClosureExplorer.*\.js/, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Something went wrong. Please refresh the page and try again.");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
});

test("L · mobile (390 px): no sideways scroll, 44 px road targets, 12 px map labels, 44 px controls, and the result can be brought into view", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const { errors } = watch(page);
  await openGuided(page, "push-past-capacity");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const hits = await page.locator(".xp-hit").evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { id: el.parentElement!.getAttribute("data-segment"), across: Math.min(b.width, b.height), along: Math.max(b.width, b.height) }; }));
  expect(hits.length).toBe(38);
  // Rotated rectangles have axis-aligned bounding boxes: for a horizontal or vertical road the long side is along the road.
  for (const hit of hits) expect(hit.across, `${hit.id} hit height`).toBeGreaterThanOrEqual(43.5);
  for (const hit of hits) expect(hit.along, `${hit.id} hit length`).toBeGreaterThanOrEqual(43.5);
  const label = await page.locator(".xp-node-label").first().boundingBox();
  expect(label!.height).toBeGreaterThanOrEqual(13); // a 12 px font renders about 14 px tall
  for (const selector of [".xp-tab", ".xp-steps button", ".xp-choices label", "[data-testid=guided-run]", ".xp-workshop-link"]) {
    for (const box of await page.locator(selector).evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return [b.width, b.height]; }))) expect(Math.min(...box), selector).toBeGreaterThanOrEqual(43.5);
  }
  await page.getByTestId("predict-overload").tap();
  await page.getByTestId("guided-run").tap();
  await expect(page.getByTestId("guided-reveal")).toBeVisible();
  await page.getByTestId("guided-showmap").tap();
  await expect(page.getByTestId("explorer-map")).toBeInViewport();
  // Tapping a road works with a finger.
  await road(page, "SEG-H-2-3").tap();
  await expect(road(page, "SEG-H-2-3")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test("M · reduced motion removes the transitions, and the information survives (before/after still works)", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/#free-play");
  await road(page, "SEG-H-2-3").click(); await page.getByTestId("toggle-closure").click();
  const durations = await page.locator(".xp-flow").first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(durations.split(",").every((value) => parseFloat(value) === 0)).toBe(true);
  await expect(page.getByTestId("indicator-time")).toContainText("+3.4%");
  await page.getByTestId("view-before").click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-view", "before");
  await context.close();
});

test("N · the original network overview and its power-outage workshop still work from the new entry", async ({ page }) => {
  await page.goto("/#workshop");
  await expect(page.locator(".scenario-heading h1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Real place (online)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "3D", exact: true })).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => v.id)).toEqual([]);
});
