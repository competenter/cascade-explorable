#!/usr/bin/env node
const { fixture } = require("../dist/fixture.js");
const { simulate } = require("../dist/engine.js");

const rows = [];
for (const demandMultiplier of [0.9, 1, 1.1]) {
  for (const capacityMultiplier of [0.9, 1, 1.1]) {
    const result = simulate(fixture, { demandMultiplier, capacityMultiplier });
    const routeNames = (run) => run.assignment.routeFlows.map((route) => `${route.edgeIds.join(" → ")} (${route.vehiclesPerHour.toFixed(3)} veh/h)`);
    rows.push({
      demandMultiplier,
      capacityMultiplier,
      baselineAccessMinutes: result.baseline.zoneAccess[0].minutes,
      disruptionAccessMinutes: result.disrupted.zoneAccess[0].minutes,
      newlyBreached: result.newlyBreachedZones.length > 0,
      routeFlows: routeNames(result.disrupted),
      rankedCandidates: result.candidates.map((candidate) => candidate.candidateId),
      selectedCandidateId: result.selectedCandidateId,
      bestCandidateAccessMinutes: result.candidates[0]?.run.zoneAccess[0].minutes ?? null,
      accessPenalty: result.disrupted.accessPenalty,
      iteration30Diagnostic: result.disrupted.assignment.iterationDiagnostic
    });
  }
}
process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
