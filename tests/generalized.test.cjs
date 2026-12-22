const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, cityFixture } = require("../dist/fixture.js");
const { simulate, compareScenarios, runSensitivitySweep } = require("../dist/engine.js");

const eastbank = cityFixture.scenarios.find((scenario) => scenario.id === "EASTBANK-OUTAGE");
const bridge = cityFixture.scenarios.find((scenario) => scenario.id === "SOUTH-CANAL-BRIDGE-CLOSURE");
const combined = cityFixture.scenarios.find((scenario) => scenario.id === "EASTBANK-PLUS-BRIDGE");

function permuteCity(input) {
  return {
    ...input,
    rootOutageComponentIds: [...input.rootOutageComponentIds].reverse(),
    nodes: [...input.nodes].reverse(),
    edges: [...input.edges].reverse(),
    components: [...input.components].reverse().map((item) => ({ ...item, dependsOn: [...item.dependsOn].reverse() })),
    demandPairs: [...input.demandPairs].reverse(),
    zones: [...input.zones].reverse(),
    facilities: [...input.facilities].reverse(),
    candidates: [...input.candidates].reverse().map((item) => ({ ...item, restoresComponentIds: item.restoresComponentIds ? [...item.restoresComponentIds].reverse() : undefined })),
    scenarios: [...input.scenarios].reverse().map((item) => ({ ...item, rootOutageComponentIds: [...item.rootOutageComponentIds].reverse(), closedEdgeIds: [...item.closedEdgeIds].reverse() }))
  };
}

test("expanded city fixture has real network complexity and valid stable references", () => {
  assert.equal(cityFixture.nodes.length, 24);
  assert.equal(new Set(cityFixture.edges.map((edge) => edge.segmentId)).size, 38);
  assert.equal(cityFixture.edges.length, 76);
  assert.equal(cityFixture.demandPairs.length, 4);
  assert.equal(cityFixture.zones.length, 4);
  assert.equal(cityFixture.facilities.length, 2);
  assert.equal(cityFixture.components.length, 11);
  assert.equal(cityFixture.candidates.length, 3);
  assert.ok(cityFixture.edges.every((edge) => cityFixture.nodes.some((node) => node.id === edge.from) && cityFixture.nodes.some((node) => node.id === edge.to)));
  assert.ok(cityFixture.edges.some((edge) => edge.capacityEffects?.length === 3));
  assert.ok(cityFixture.scenarios.length >= 2);
});

test("Eastbank remains numerically compatible with the locked Stage 1 fixture", () => {
  const result = simulate(fixture);
  assert.equal(result.baseline.zoneAccess[0].minutes, 4.010077695999992);
  assert.equal(result.disrupted.zoneAccess[0].minutes, 4.2002420208);
  assert.equal(result.disrupted.assignment.iterationDiagnostic, 0.023172413793098798);
  assert.deepEqual(result.disrupted.assignment.routeFlows.map((route) => route.edgeIds), [["E-ALT-1", "E-ALT-2"], ["E-DIRECT"]]);
  assert.ok(Math.abs(result.disrupted.assignment.routeFlows[0].vehiclesPerHour - 28) < 1e-12);
  assert.ok(Math.abs(result.disrupted.assignment.routeFlows[1].vehiclesPerHour - 32) < 1e-12);
});

test("generic dependency traversal requires the declared all-dependencies condition", () => {
  const oneSource = simulate(cityFixture, {}, eastbank);
  assert.ok(oneSource.disrupted.failedComponents.includes("SIG-E-CENTRAL"));
  assert.ok(!oneSource.disrupted.failedComponents.includes("RELAY-CROSSING"));
  const oneRule = oneSource.causalTrace.find((event) => event.kind === "dependency_evaluation" && event.subjectId === "RELAY-CROSSING");
  assert.equal(oneRule.evidence.dependencyMode, "all");
  assert.equal(oneRule.evidence.failureConditionMet, false);
  const bothSources = { id: "both", name: "Both power sources", description: "test", rootOutageComponentIds: ["P-WEST", "P-EAST"], closedEdgeIds: [] };
  const both = simulate(cityFixture, {}, bothSources);
  assert.ok(both.disrupted.failedComponents.includes("RELAY-CROSSING"));
  const edge = both.disrupted.capacityTrace.find((item) => item.edgeId === "SEG-H-1-2-F");
  assert.deepEqual(edge.dependencyComponentIds, ["RELAY-CROSSING", "SIG-E-CENTRAL", "SIG-W-CENTRAL"]);
  assert.ok(Math.abs(edge.dependencyMultiplier - (0.82 * 0.34 * 0.7)) < 1e-12);
  assert.equal(both.causalTrace.find((event) => event.kind === "dependency_evaluation" && event.subjectId === "RELAY-CROSSING").evidence.failureConditionMet, true);
});

test("Eastbank disruption creates a traceable functional cascade and computed access intervention", () => {
  const result = simulate(cityFixture, {}, eastbank);
  assert.equal(result.cascadeStatus, "functional_cascade");
  assert.deepEqual(result.newlyBreachedZones.map((zone) => zone.zoneId), ["ZONE-CENTRAL"]);
  assert.equal(result.baseline.zoneAccess.find((zone) => zone.zoneId === "ZONE-CENTRAL").breach, false);
  assert.equal(result.disrupted.zoneAccess.find((zone) => zone.zoneId === "ZONE-CENTRAL").breach, true);
  assert.ok(result.disrupted.assignment.iterationDiagnostic <= 0.05);
  assert.deepEqual(result.candidates.map((candidate) => candidate.candidateId), ["BACKUP-CENTRAL-CROSSING", "BACKUP-NORTH-EAST", "BACKUP-WEST-NORTH"]);
  assert.ok(result.candidates[0].feasible);
  assert.ok(result.candidates[0].run.accessPenalty < result.disrupted.accessPenalty);
  assert.equal(result.candidates[0].run.zoneAccess.find((zone) => zone.zoneId === "ZONE-CENTRAL").breach, false);
  assert.ok(result.candidates.some((candidate) => candidate.feasible && candidate.run.accessPenalty === result.disrupted.accessPenalty));
  assert.ok(result.candidates.some((candidate) => !candidate.feasible));
});

test("bridge closure is transport-only, sets both directed arcs to zero, and does not claim cascade", () => {
  const result = simulate(cityFixture, {}, bridge);
  assert.equal(result.cascadeStatus, "transport_only");
  assert.deepEqual(result.disrupted.closedEdgeIds, ["SEG-H-1-2-F", "SEG-H-1-2-R"]);
  assert.deepEqual(result.disrupted.failedComponents, []);
  assert.ok(result.disrupted.capacityTrace.filter((item) => item.closedByScenario).every((item) => item.effectiveCapacity === 0));
  assert.ok(result.disrupted.assignment.routeFlows.every((route) => !route.edgeIds.some((id) => bridge.closedEdgeIds.includes(id))));
  assert.ok(result.disrupted.zoneAccess.some((zone) => zone.minutes !== result.baseline.zoneAccess.find((before) => before.zoneId === zone.zoneId).minutes));
  assert.ok(result.candidates.every((candidate) => !candidate.feasible));
  assert.equal(result.selectedCandidateId, "");
  assert.equal(result.causalTrace[0].kind, "road_closure");
});

test("multi-OD assignment conserves served demand and reruns deterministically independent of array order", () => {
  const first = simulate(cityFixture, {}, eastbank);
  const replay = simulate(cityFixture, {}, eastbank);
  const permuted = simulate(permuteCity(cityFixture), {}, eastbank);
  assert.deepEqual(replay, first);
  assert.deepEqual(permuted, first);
  for (const pair of cityFixture.demandPairs) {
    const routed = first.disrupted.assignment.routeFlows.filter((route) => route.demandPairId === pair.id).reduce((sum, route) => sum + route.vehiclesPerHour, 0);
    const unserved = first.disrupted.assignment.unservedDemand.find((item) => item.demandPairId === pair.id)?.vehiclesPerHour ?? 0;
    assert.ok(Math.abs(routed + unserved - pair.vehiclesPerHour) < 1e-8, `${pair.id} flow does not balance`);
  }
  assert.equal(first.disrupted.assignment.iterations, 30);
  assert.ok(first.disrupted.assignment.iterationDiagnostic <= 0.05);
});

test("closed, disabled, zero-capacity, and disconnected assets never appear on a route", () => {
  const noCapacity = { ...cityFixture, edges: cityFixture.edges.map((edge) => edge.id === "SEG-H-0-0-F" ? { ...edge, capacityPerHour: 0 } : edge) };
  const zero = simulate(noCapacity, {}, eastbank);
  assert.equal(zero.disrupted.capacityTrace.find((item) => item.edgeId === "SEG-H-0-0-F").effectiveCapacity, 0);
  assert.ok(zero.disrupted.assignment.routeFlows.every((route) => !route.edgeIds.includes("SEG-H-0-0-F")));
  const disconnected = { ...cityFixture, edges: cityFixture.edges.map((edge) => ({ ...edge, enabled: false })) };
  const none = simulate(disconnected, {}, eastbank);
  assert.ok(none.disrupted.zoneAccess.every((zone) => zone.minutes === null && zone.breach));
  assert.equal(none.disrupted.assignment.unservedDemand.length, cityFixture.demandPairs.length);
  assert.equal(none.disrupted.unreachablePopulationShare, 1);
});

test("cycles, duplicate IDs, missing references, and conflicting root restorations fail explicitly", () => {
  assert.throws(() => simulate({ ...cityFixture, components: cityFixture.components.map((item) => item.id === "RELAY-CROSSING" ? { ...item, dependsOn: ["RELAY-CROSSING"] } : item) }), /dependency cycle/);
  assert.throws(() => simulate({ ...cityFixture, nodes: [...cityFixture.nodes, cityFixture.nodes[0]] }), /duplicate node ID/);
  assert.throws(() => simulate({ ...cityFixture, edges: cityFixture.edges.map((edge) => edge.id === "SEG-H-0-0-F" ? { ...edge, to: "MISSING" } : edge) }), /unknown node/);
  assert.throws(() => simulate({ ...cityFixture, components: cityFixture.components.map((item) => item.id === "RELAY-CROSSING" ? { ...item, dependsOn: ["MISSING"] } : item) }), /depends on unknown/);
  const conflicting = { ...cityFixture, candidates: [{ id: "BAD-ROOT-BACKUP", restoresComponentId: "P-EAST", cost: 10 }] };
  assert.throws(() => simulate(conflicting, {}, eastbank), /cannot restore a root outage component/);
});

test("candidate ranking is objective-based, stable on ties, and matches an independent rerun", () => {
  const tied = { ...cityFixture, candidates: [
    { id: "Z-TIE", restoresComponentIds: ["SIG-E-CENTRAL", "SIG-E-SOUTH"], cost: 10 },
    { id: "A-TIE", restoresComponentIds: ["SIG-E-CENTRAL", "SIG-E-SOUTH"], cost: 10 }
  ] };
  const result = simulate(tied, {}, eastbank);
  assert.deepEqual(result.candidates.map((candidate) => candidate.candidateId), ["A-TIE", "Z-TIE"]);
  assert.equal(result.selectedCandidateId, "A-TIE");
  assert.deepEqual(simulate({ ...tied, candidates: [...tied.candidates].reverse() }, {}, eastbank), result);
  const single = simulate({ ...cityFixture, candidates: [tied.candidates[0]] }, {}, eastbank);
  assert.deepEqual(result.candidates.find((candidate) => candidate.candidateId === "Z-TIE").run, single.candidates[0].run);
});

test("each candidate reports zone-level trade-offs, including a small local regression", () => {
  const result = simulate(cityFixture, {}, eastbank);
  const central = result.candidates.find((candidate) => candidate.candidateId === "BACKUP-CENTRAL-CROSSING");
  const eastAfter = central.run.zoneAccess.find((zone) => zone.zoneId === "ZONE-EAST").minutes;
  const eastDuring = result.disrupted.zoneAccess.find((zone) => zone.zoneId === "ZONE-EAST").minutes;
  assert.ok(eastAfter > eastDuring, "the selected candidate exposes a tiny East zone travel-time trade-off");
  assert.ok(central.run.zoneAccess.some((zone) => zone.minutes < result.disrupted.zoneAccess.find((item) => item.zoneId === zone.zoneId).minutes));
});

test("principal-scenario ±10% sensitivity preserves the locked diagnostic and candidate order", () => {
  for (const demandMultiplier of [0.9, 1, 1.1]) for (const capacityMultiplier of [0.9, 1, 1.1]) {
    const result = simulate(cityFixture, { demandMultiplier, capacityMultiplier }, eastbank);
    assert.ok(result.disrupted.assignment.iterationDiagnostic <= 0.05);
    assert.deepEqual(result.candidates.map((candidate) => candidate.candidateId), ["BACKUP-CENTRAL-CROSSING", "BACKUP-NORTH-EAST", "BACKUP-WEST-NORTH"]);
    assert.equal(result.selectedCandidateId, "BACKUP-CENTRAL-CROSSING");
    assert.ok(result.candidates[0].run.accessPenalty <= result.disrupted.accessPenalty);
  }
});

test("causal trace orders evidence and binds each change to actual before/after values", () => {
  const result = simulate(cityFixture, {}, eastbank);
  const trace = result.causalTrace;
  assert.deepEqual(trace.map((event) => event.sequence), trace.map((_, index) => index + 1));
  const index = (kind, id) => trace.findIndex((event) => event.kind === kind && (!id || event.subjectId === id));
  assert.equal(trace[0].kind, "root_failure");
  assert.ok(index("dependency_evaluation", "SIG-E-CENTRAL") > index("root_failure", "P-EAST"));
  assert.ok(index("capacity_change") > index("dependency_evaluation", "SIG-E-CENTRAL"));
  assert.ok(index("route_change") > index("capacity_change"));
  assert.ok(index("access_change", "ZONE-CENTRAL") > index("route_change"));
  assert.ok(index("target_evaluation", "ZONE-CENTRAL") > index("access_change", "ZONE-CENTRAL"));
  const effect = trace.find((event) => event.kind === "capacity_change" && event.subjectId === "SEG-H-1-2-F");
  assert.equal(effect.before, 360);
  assert.ok(effect.after < effect.before);
  assert.ok(effect.evidence.effectComponentIds.includes("SIG-E-CENTRAL"));
  assert.ok(effect.causeEventIds.some((id) => trace.find((event) => event.id === id)?.kind === "dependency_evaluation"));
  const route = trace.find((event) => event.kind === "route_change");
  assert.ok(route.before.length > 0 && route.after.length > 0);
  assert.ok(route.before.some((item) => item.edgeIds.join() !== route.after[0]?.edgeIds.join()));
  const target = trace.find((event) => event.kind === "target_evaluation" && event.subjectId === "ZONE-CENTRAL");
  assert.equal(target.before, "met");
  assert.equal(target.after, "missed");
  assert.equal(target.evidence.targetMinutes, 8.22);
  assert.ok(target.causeEventIds.length > 0);
});

test("bridge trace records route-only changes, no-op is explicit, and unknown scenario roots reject", () => {
  const bridgeRun = simulate(cityFixture, {}, bridge);
  assert.ok(bridgeRun.causalTrace.some((event) => event.kind === "capacity_change" && event.evidence.scenarioClosed));
  assert.ok(bridgeRun.causalTrace.some((event) => event.kind === "route_change"));
  assert.ok(!bridgeRun.causalTrace.some((event) => event.kind === "target_evaluation" && event.evidence.newlyBreached));
  const noOp = simulate(cityFixture, {}, { id: "NO-OP", name: "No-op", description: "empty test", rootOutageComponentIds: [], closedEdgeIds: [] });
  assert.equal(noOp.cascadeStatus, "no_disruption");
  assert.deepEqual(noOp.causalTrace, []);
  assert.throws(() => simulate(cityFixture, {}, { ...eastbank, rootOutageComponentIds: ["UNKNOWN"] }), /unknown root component/);
});

test("mitigation traces restore targets only when computed, and no-benefit candidates are not selected", () => {
  const result = simulate(cityFixture, {}, eastbank);
  const central = result.candidates.find((candidate) => candidate.candidateId === "BACKUP-CENTRAL-CROSSING");
  const noOp = result.candidates.find((candidate) => candidate.candidateId === "BACKUP-NORTH-EAST");
  assert.equal(central.resolutionStatus, "all_targets_met");
  assert.equal(central.causalTrace[0].kind, "intervention");
  assert.ok(central.causalTrace.some((event) => event.kind === "target_evaluation" && event.before === "missed" && event.after === "met"));
  assert.equal(noOp.improvesOutcome, false);
  assert.equal(noOp.resolutionStatus, "no_improvement");
  assert.ok(noOp.run.zoneAccess.find((zone) => zone.zoneId === "ZONE-CENTRAL").breach, "a feasible action can fail to restore the breached target");
  const onlyNoBenefit = simulate({ ...cityFixture, candidates: [cityFixture.candidates[1]] }, {}, eastbank);
  assert.equal(onlyNoBenefit.candidates[0].feasible, true);
  assert.equal(onlyNoBenefit.selectedCandidateId, "");
});

test("target-first ranking reports partial resolution and never overstates a remaining breach", () => {
  const partiallyResolve = { ...cityFixture, zones: cityFixture.zones.map((zone) => zone.id === "ZONE-EAST" ? { ...zone, targetMinutes: 3 } : zone) };
  const result = simulate(partiallyResolve, {}, eastbank);
  assert.equal(result.selectedCandidateId, "BACKUP-CENTRAL-CROSSING");
  const selected = result.candidates.find((candidate) => candidate.candidateId === result.selectedCandidateId);
  assert.ok(selected.targetCountMet < selected.targetCount);
  assert.equal(selected.resolutionStatus, "partial_improvement");
  assert.ok(selected.run.zoneAccess.some((zone) => zone.breach));
});

test("comparison and robustness recompute independently and remain order deterministic", () => {
  const first = compareScenarios(cityFixture);
  const replay = compareScenarios(cityFixture);
  const permuted = compareScenarios(permuteCity(cityFixture));
  assert.deepEqual(replay, first);
  assert.deepEqual(permuted, first);
  assert.deepEqual(permuted.scenarios[0].causalTrace, first.scenarios[0].causalTrace);
  assert.equal(first.scenarios.length, 3);
  assert.deepEqual(first.scenarios.map((result) => result.activeScenario.id), ["EASTBANK-OUTAGE", "EASTBANK-PLUS-BRIDGE", "SOUTH-CANAL-BRIDGE-CLOSURE"]);
  assert.deepEqual(first.scenarios[0].baseline, first.scenarios[1].baseline);
  assert.notDeepEqual(first.scenarios[0].disrupted.closedEdgeIds, first.scenarios[1].disrupted.closedEdgeIds);
  const grid = runSensitivitySweep(cityFixture, "EASTBANK-OUTAGE");
  assert.equal(grid.length, 9);
  assert.deepEqual(grid.map((item) => [item.demandMultiplier, item.capacityMultiplier]), [
    [0.9, 0.9], [0.9, 1], [0.9, 1.1], [1, 0.9], [1, 1], [1, 1.1], [1.1, 0.9], [1.1, 1], [1.1, 1.1]
  ]);
  assert.equal(grid.filter((item) => item.result.newlyBreachedZones.some((zone) => zone.zoneId === "ZONE-CENTRAL")).length, 6);
  assert.deepEqual(grid.map((item) => item.result.selectedCandidateId), Array(9).fill("BACKUP-CENTRAL-CROSSING"));
});
