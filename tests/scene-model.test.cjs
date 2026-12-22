const test = require("node:test");
const assert = require("node:assert/strict");
const { scenarioDocument, scenarioInput } = require("../dist/data/scenario.js");
const { runScenario } = require("../dist/application/simulationAdapter.js");
const { createCitySceneModel, validateCitySceneModel } = require("../dist/visualization/citySceneModel.js");
const { createSyntheticBuildings, syntheticBuildingSignature } = require("../dist/visualization/syntheticCity.js");

test("architectural city lots have stable identifiers and deterministic geometry", () => {
  const buildings = createSyntheticBuildings(scenarioDocument.display.positions);
  const again = createSyntheticBuildings(scenarioDocument.display.positions);
  assert.equal(buildings.length, 60);
  assert.equal(new Set(buildings.map((building) => building.id)).size, 60);
  assert.equal(syntheticBuildingSignature(buildings), syntheticBuildingSignature(again));
  assert.deepEqual(buildings.map((building) => [building.id, building.family, building.position, building.height]), again.map((building) => [building.id, building.family, building.position, building.height]));
  assert.deepEqual([...new Set(buildings.map((building) => building.family))].sort(), ["courtyard", "sawtooth", "slab", "stepped", "tower"]);
});

function result(scenarioId) {
  const outcome = runScenario(scenarioInput, scenarioId);
  assert.equal(outcome.ok, true);
  return outcome.result;
}

test("scene adapter maps canonical topology and engine state without changing inputs", () => {
  const before = JSON.stringify({ scenarioInput, scenarioDocument });
  const simulation = result("EASTBANK-OUTAGE");
  const scene = createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, simulation, simulation.disrupted, "outage");
  assert.deepEqual(scene.counts, { intersections: 24, physicalRoads: 38, directedArcs: 76, components: 11, facilities: 2, zones: 4 });
  assert.equal(scene.roads.reduce((sum, road) => sum + road.arcIds.length, 0), 76);
  const mappedArcIds = scene.roads.flatMap((road) => road.arcIds);
  assert.equal(new Set(mappedArcIds).size, scenarioInput.edges.length);
  assert.deepEqual([...mappedArcIds].sort(), scenarioInput.edges.map((edge) => edge.id).sort());
  for (const road of scene.roads) for (const capacity of road.effectiveCapacities) {
    assert.equal(capacity.vehiclesPerHour, simulation.disrupted.capacityTrace.find((item) => item.edgeId === capacity.edgeId).effectiveCapacity);
  }
  for (const road of scene.roads) for (const flow of road.directionalFlows) {
    assert.equal(flow.vehiclesPerHour, simulation.disrupted.assignment.edgeFlows.find((item) => item.edgeId === flow.edgeId)?.vehiclesPerHour ?? 0);
  }
  assert.ok(scene.zones.every((zone) => ["newly_breached", "worsened_existing_breach", "worsened", "improved", "resolved", "preexisting", "unchanged"].includes(zone.change)));
  const centralOutage = scene.zones.find((zone) => zone.zoneId === "ZONE-CENTRAL");
  assert.equal(centralOutage.comparison, "baseline → active scenario");
  assert.equal(centralOutage.change, "newly_breached");
  assert.deepEqual(scene.routeEdgeIds, [...new Set(simulation.disrupted.assignment.routeFlows.flatMap((route) => route.edgeIds))].sort());
  assert.deepEqual(scene.zones.map((zone) => [zone.zoneId, zone.minutes, zone.breach]), simulation.disrupted.zoneAccess.map((zone) => [zone.zoneId, zone.minutes, zone.breach]));
  assert.equal(JSON.stringify({ scenarioInput, scenarioDocument }), before);
  assert.deepEqual(createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, simulation, simulation.disrupted, "outage"), scene);
  assert.equal(scene.contractVersion, 1);
  assert.equal(validateCitySceneModel(scenarioInput, simulation, simulation.disrupted, "outage", "", scene), scene);
  assert.throws(() => validateCitySceneModel(scenarioInput, simulation, simulation.disrupted, "outage", "", { ...scene, routeEdgeIds: [] }), /route edges do not match engine assignments/);
});

test("bridge closure and intervention states are projections of the corresponding fresh engine runs", () => {
  const bridgeSimulation = result("SOUTH-CANAL-BRIDGE-CLOSURE");
  const bridgeScene = createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, bridgeSimulation, bridgeSimulation.disrupted, "outage");
  const bridge = bridgeScene.roads.find((road) => road.id === "SEG-H-1-2");
  assert.ok(bridge);
  assert.equal(bridge.state, "closed");
  assert.ok(bridge.effectiveCapacities.every((item) => item.vehiclesPerHour === 0));

  const simulation = result("EASTBANK-OUTAGE");
  const candidate = simulation.candidates.find((item) => item.candidateId === "BACKUP-CENTRAL-CROSSING");
  assert.ok(candidate);
  const mitigated = createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, simulation, candidate.run, "mitigated", candidate.candidateId);
  assert.equal(mitigated.selectedCandidateId, candidate.candidateId);
  for (const componentId of candidate.restoresComponentIds) {
    assert.equal(mitigated.components.find((item) => item.id === componentId).state, "restored");
  }
  assert.deepEqual(mitigated.causalTrace, candidate.causalTrace);
  assert.ok(mitigated.zones.some((zone) => zone.change === "resolved"));
  const partialRun = { ...candidate.run, zoneAccess: candidate.run.zoneAccess.map((zone) => zone.zoneId === "ZONE-CENTRAL" ? simulation.disrupted.zoneAccess.find((item) => item.zoneId === zone.zoneId) : zone) };
  const partialScene = createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, simulation, partialRun, "mitigated", candidate.candidateId);
  assert.equal(partialScene.zones.find((zone) => zone.zoneId === "ZONE-CENTRAL").change, "residual_breach");
});

test("scene projection keeps missing engine capacities explicitly unavailable", () => {
  const simulation = result("EASTBANK-OUTAGE");
  const sparseRun = { ...simulation.disrupted, capacityTrace: simulation.disrupted.capacityTrace.slice(1) };
  const scene = createCitySceneModel(scenarioInput, scenarioDocument.display.positions, scenarioDocument.display.componentPositions, simulation, sparseRun, "outage");
  const absent = scene.roads.flatMap((road) => road.effectiveCapacities).find((capacity) => capacity.vehiclesPerHour === null);
  assert.ok(absent);
  assert.equal(scene.roads.find((road) => road.arcIds.includes(absent.edgeId)).state, "unavailable");
});
