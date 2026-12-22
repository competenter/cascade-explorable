#!/usr/bin/env node
const { performance } = require("node:perf_hooks");
const { cityFixture } = require("../dist/fixture.js");
const { simulate } = require("../dist/engine.js");
const principal = cityFixture.scenarios.find((scenario) => scenario.id === "EASTBANK-OUTAGE");
const warmRuns = 5;
const measuredRuns = 30;
for (let index = 0; index < warmRuns; index += 1) simulate(cityFixture, {}, principal);
if (global.gc) global.gc();
const heapBefore = process.memoryUsage().heapUsed;
const samples = [];
let peakHeap = heapBefore;
for (let index = 0; index < measuredRuns; index += 1) {
  const start = performance.now();
  simulate(cityFixture, {}, principal);
  samples.push(performance.now() - start);
  peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
}
if (global.gc) global.gc();
const heapAfter = process.memoryUsage().heapUsed;
samples.sort((left, right) => left - right);
const percentile = (p) => samples[Math.ceil(p * samples.length) - 1];
process.stdout.write(`${JSON.stringify({
  runtime: process.version,
  platform: `${process.platform}-${process.arch}`,
  fixture: { nodes: cityFixture.nodes.length, directedArcs: cityFixture.edges.length, odPairs: cityFixture.demandPairs.length, zones: cityFixture.zones.length, facilities: cityFixture.facilities.length, components: cityFixture.components.length, candidates: cityFixture.candidates.length },
  warmRuns,
  measuredRuns,
  milliseconds: { min: samples[0], median: percentile(0.5), p95: percentile(0.95), max: samples[samples.length - 1] },
  heapBytes: { before: heapBefore, peakObservedDuringSamples: peakHeap, afterOptionalGc: heapAfter, observedDeltaToPeak: peakHeap - heapBefore, gcAvailable: Boolean(global.gc) }
}, null, 2)}\n`);
