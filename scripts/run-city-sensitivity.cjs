#!/usr/bin/env node
const { cityFixture } = require("../dist/fixture.js");
const { simulate } = require("../dist/engine.js");
const principal = cityFixture.scenarios.find((scenario) => scenario.id === "EASTBANK-OUTAGE");

const rows = [];
for (const demandMultiplier of [0.9, 1, 1.1]) {
  for (const capacityMultiplier of [0.9, 1, 1.1]) {
    const result = simulate(cityFixture, { demandMultiplier, capacityMultiplier }, principal);
    rows.push({
      demandMultiplier,
      capacityMultiplier,
      cascadeStatus: result.cascadeStatus,
      newlyBreachedZones: result.newlyBreachedZones.map((zone) => zone.zoneId),
      baselineAccessMinutes: result.baseline.zoneAccess.map((zone) => ({ zoneId: zone.zoneId, minutes: zone.minutes })),
      disruptedAccessMinutes: result.disrupted.zoneAccess.map((zone) => ({ zoneId: zone.zoneId, minutes: zone.minutes })),
      diagnostic: result.disrupted.assignment.iterationDiagnostic,
      ranking: result.candidates.map((candidate) => ({ id: candidate.candidateId, feasible: candidate.feasible, unreachableShare: candidate.run.unreachablePopulationShare, accessPenalty: candidate.run.accessPenalty })),
      selectedCandidateId: result.selectedCandidateId
    });
  }
}
process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
