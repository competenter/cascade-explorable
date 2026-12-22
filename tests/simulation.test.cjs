const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("../dist/fixture.js");
const { simulate, summarize } = require("../dist/engine.js");

const reverseEveryArray = (input) => ({
  ...input,
  rootOutageComponentIds: [...input.rootOutageComponentIds].reverse(),
  nodes: [...input.nodes].reverse(),
  edges: [...input.edges].reverse(),
  components: [...input.components].reverse().map((item) => ({ ...item, dependsOn: [...item.dependsOn].reverse() })),
  demandPairs: [...input.demandPairs].reverse(),
  zones: [...input.zones].reverse(),
  facilities: [...input.facilities].reverse(),
  candidates: [...input.candidates].reverse()
});

test("fixture creates a route/flow change and a newly breached target", () => {
  const result = simulate(fixture);
  assert.notDeepEqual(result.baseline.assignment.routeFlows, result.disrupted.assignment.routeFlows);
  assert.ok(result.disrupted.assignment.edgeFlows.find((edge) => edge.edgeId === "E-ALT-1").vehiclesPerHour > 0);
  assert.deepEqual(result.newlyBreachedZones.map((zone) => zone.zoneId), ["EAST-WARD"]);
  const breach = result.newlyBreachedZones[0];
  assert.ok(breach.baselineMinutes <= breach.targetMinutes);
  assert.ok(breach.scenarioMinutes > breach.targetMinutes);
  assert.equal(result.disrupted.zoneAccess[0].facilityId, "GENERAL-HOSPITAL");
  assert.deepEqual(result.disrupted.zoneAccess[0].pathEdgeIds, ["E-ALT-1", "E-ALT-2"]);
});

test("both equal-cost candidates use the same objective and select a real improvement", () => {
  const result = simulate(fixture);
  assert.equal(result.candidates.length, 2);
  assert.deepEqual(result.candidates.map((item) => item.candidateId), ["BACKUP-DIRECT", "BACKUP-SPUR"]);
  assert.ok(result.candidates[0].run.accessPenalty < result.disrupted.accessPenalty);
  assert.ok(result.candidates[0].run.zoneAccess[0].minutes < result.disrupted.zoneAccess[0].minutes);
  assert.equal(result.selectedCandidateId, "BACKUP-DIRECT");
});

test("the exact iteration-30 diagnostic meets the locked local threshold", () => {
  const result = simulate(fixture);
  assert.equal(result.disrupted.assignment.iterations, 30);
  assert.ok(result.disrupted.assignment.iterationDiagnostic <= 0.05, `diagnostic=${result.disrupted.assignment.iterationDiagnostic}`);
  assert.equal(Math.max(...result.disrupted.assignment.iterationDiagnosticDetails.map((item) => item.normalizedChange)), result.disrupted.assignment.iterationDiagnostic);
  assert.ok(result.disrupted.assignment.iterationDiagnosticDetails.every((item) => item.normalizedChange === item.flowChange / item.denominatorCapacity));
  assert.equal(result.model.alpha, 0.15);
  assert.equal(result.model.beta, 4);
});

test("replay and reset are deterministic; array order does not affect output", () => {
  const first = simulate(fixture);
  const second = simulate(fixture);
  const reordered = simulate(reverseEveryArray(fixture));
  assert.deepEqual(second, first);
  assert.deepEqual(reordered, first);
});

test("demand and capacity ±10% perturbations remain valid and reportable", () => {
  for (const demandMultiplier of [0.9, 1, 1.1]) {
    for (const capacityMultiplier of [0.9, 1, 1.1]) {
      const result = simulate(fixture, { demandMultiplier, capacityMultiplier });
      assert.ok(Number.isFinite(result.disrupted.assignment.iterationDiagnostic));
      assert.equal(result.disrupted.assignment.iterations, 30);
      assert.equal(result.candidates.length, 2);
    }
  }
});

test("unreachable zones and disconnected demand are explicit, not silently dropped", () => {
  const disconnected = {
    ...fixture,
    edges: fixture.edges.filter((edge) => !["E-DIRECT", "E-ALT-1", "E-ALT-2"].includes(edge.id)),
    candidates: []
  };
  const result = simulate(disconnected);
  assert.equal(result.baseline.zoneAccess[0].minutes, null);
  assert.equal(result.baseline.zoneAccess[0].facilityId, null);
  assert.equal(result.baseline.zoneAccess[0].breach, true);
  assert.equal(result.baseline.unreachablePopulation, 1000);
  assert.deepEqual(result.baseline.assignment.unservedDemand, [{ demandPairId: "COMMUTE-O-H", vehiclesPerHour: 60, reason: "disconnected" }]);
});

test("a facility at the zone node has zero-minute access", () => {
  const sameNode = { ...fixture, zones: [{ ...fixture.zones[0], nodeId: "H", targetMinutes: 1 }] };
  const result = simulate(sameNode);
  assert.equal(result.baseline.zoneAccess[0].minutes, 0);
  assert.equal(result.baseline.zoneAccess[0].facilityId, "GENERAL-HOSPITAL");
  assert.deepEqual(result.baseline.zoneAccess[0].pathEdgeIds, []);
});

test("disabled roads are excluded from routing and retain zero flow", () => {
  const closed = {
    ...fixture,
    edges: fixture.edges.map((edge) => edge.id === "E-DIRECT" ? { ...edge, enabled: false } : edge)
  };
  const result = simulate(closed);
  assert.ok(result.baseline.assignment.routeFlows.every((route) => !route.edgeIds.includes("E-DIRECT")));
  assert.equal(result.baseline.assignment.edgeFlows.find((edge) => edge.edgeId === "E-DIRECT").vehiclesPerHour, 0);
  assert.equal(result.baseline.effectiveCapacities.find((edge) => edge.edgeId === "E-DIRECT").vehiclesPerHour, 0);
});

test("invalid capacities and dependency cycles fail with actionable errors", () => {
  assert.throws(() => simulate({ ...fixture, edges: fixture.edges.map((edge) => edge.id === "E-DIRECT" ? { ...edge, capacityPerHour: -1 } : edge) }), /capacityPerHour must be positive/);
  assert.throws(() => simulate({ ...fixture, components: fixture.components.map((component) => component.id === "SUBSTATION-EAST" ? { ...component, dependsOn: ["SIG-DIRECT"] } : component) }), /dependency cycle/);
  assert.throws(() => simulate({ ...fixture, components: fixture.components.map((component) => component.id === "SIG-DIRECT" ? { ...component, dependsOn: [] } : component) }), /must depend on exactly one substation/);
  assert.throws(() => simulate({ ...fixture, candidates: fixture.candidates.map((candidate) => candidate.id === "BACKUP-SPUR" ? { ...candidate, cost: 11 } : candidate) }), /all candidate costs must be equal/);
});

test("a zone exactly at its target is compliant", () => {
  const target = 4.010077695999992;
  const exact = { ...fixture, zones: [{ ...fixture.zones[0], targetMinutes: target }] };
  const result = simulate(exact);
  assert.equal(result.baseline.zoneAccess[0].minutes, target);
  assert.equal(result.baseline.zoneAccess[0].breach, false);
});

test("one outage can terminate after propagating to multiple dependent failures", () => {
  const result = simulate(fixture);
  assert.deepEqual(result.disrupted.failedComponents, ["SIG-DIRECT", "SIG-SPUR", "SUBSTATION-EAST"]);
  assert.deepEqual(result.disrupted.failureTrace.find((item) => item.componentId === "SIG-DIRECT"), {
    componentId: "SIG-DIRECT", reason: "dependency", dependsOnFailedComponentIds: ["SUBSTATION-EAST"]
  });
  assert.ok(result.disrupted.effectiveCapacities.every((edge) => edge.vehiclesPerHour >= 0));
});

test("multiple root disruptions terminate and are independent of root input order", () => {
  const multi = {
    ...fixture,
    rootOutageComponentIds: ["SUBSTATION-WEST", "SUBSTATION-EAST"],
    components: [...fixture.components, { id: "SUBSTATION-WEST", kind: "substation", dependsOn: [] }]
  };
  const first = simulate(multi);
  const second = simulate({ ...multi, rootOutageComponentIds: [...multi.rootOutageComponentIds].reverse() });
  assert.deepEqual(first, second);
  assert.ok(first.disrupted.failureTrace.some((item) => item.componentId === "SUBSTATION-WEST" && item.reason === "root_outage"));
  assert.ok(first.disrupted.effectiveCapacities.every((edge) => edge.vehiclesPerHour >= 0));
});

test("candidate intervention leaves unrelated OD routes and capacities unchanged", () => {
  const result = simulate(fixture);
  const disrupted = result.disrupted;
  const spurBackup = result.candidates.find((candidate) => candidate.candidateId === "BACKUP-SPUR").run;
  const cap = (run, id) => run.effectiveCapacities.find((edge) => edge.edgeId === id).vehiclesPerHour;
  const flow = (run, id) => run.assignment.edgeFlows.find((edge) => edge.edgeId === id).vehiclesPerHour;
  assert.equal(cap(spurBackup, "E-DIRECT"), cap(disrupted, "E-DIRECT"));
  assert.equal(flow(spurBackup, "E-DIRECT"), flow(disrupted, "E-DIRECT"));
  assert.equal(flow(spurBackup, "E-SPUR"), flow(disrupted, "E-SPUR"));
});

test("machine-readable summary exposes gate checks", () => {
  const result = simulate(fixture);
  const summary = summarize(fixture, result);
  assert.equal(summary.gateStatus.accessBreach, true);
  assert.equal(summary.gateStatus.diagnosticPass, true);
  assert.equal(summary.inputCounts.candidates, 2);
});
