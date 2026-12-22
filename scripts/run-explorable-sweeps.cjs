// Reproduces every number the explorable's guided experiments and network comparison rely on.
// Usage: npm run build && node scripts/run-explorable-sweeps.cjs
// Prints the single-closure sweeps for both networks at three traffic levels, then the guided catalogue.
const { scenarioInput: city } = require("../dist/data/scenario.js");
const guided = require("../dist/explorable/guided.js");
const { buildNetworks } = require("../dist/explorable/networks.js");
const { sweepSingleClosures, countKinds } = require("../dist/explorable/sweep.js");

const networks = buildNetworks(city);
const signed = (value) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}%`;

console.log("# Single-closure sweeps (every road closed once, alone)\n");
for (const [name, network] of [["original city", networks.original], ["hypothetical: fewer connections", networks.reduced]]) {
  for (const level of [1, 1.5, 2]) {
    const sweep = sweepSingleClosures(network.input, level);
    const kinds = countKinds(sweep);
    const stranding = sweep.stranding.map((row) => `${row.segmentId} (${Math.round(row.stranded)} veh/h)`).join(", ") || "none";
    console.log(`${name} · traffic x${level}: ${sweep.rows.length} roads; closures that cut trips off: ${sweep.stranding.length} [${stranding}]`);
    console.log(`  worst closure that leaves every trip a route: ${sweep.worstConnected.segmentId} ${signed(sweep.worstConnected.changePercent)}; closures that push a road over capacity: ${sweep.rows.filter((row) => row.newlyOverloaded.length > 0).length}`);
    console.log(`  outcome kinds: ${JSON.stringify(kinds)}`);
  }
}

console.log("\n# Guided experiments (each chosen from the sweeps above)\n");
for (const id of guided.GUIDED_IDS) {
  const experiment = guided.buildGuidedExperiment(city, id);
  if (!experiment) { console.log(`${id}: no suitable road`); continue; }
  const run = guided.runSetup(city, experiment.setup);
  const { indicators } = run.facts;
  console.log(`${id}: ${experiment.setup.network} network, traffic x${experiment.setup.demand}, close ${experiment.setup.closed.join(", ")}`);
  console.log(`  outcome: ${run.outcome}; city travel time ${signed(indicators.travelTime.changePercent)}; roads over capacity ${indicators.overloaded.baseline.length} -> ${indicators.overloaded.live.length}; trips cut off ${Math.round(indicators.stranded.live)} veh/h`);
  if (experiment.reference) {
    const reference = guided.runSetup(city, experiment.reference);
    console.log(`  reference (${experiment.reference.label}): ${reference.outcome}; city travel time ${signed(reference.facts.indicators.travelTime.changePercent)}`);
  }
}
