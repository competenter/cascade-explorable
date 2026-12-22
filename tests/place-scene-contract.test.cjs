const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("../public/place-fixtures/london-westminster.snapshot.json");
const { buildPlaceGraph } = require("../dist/place/ingestion.js");
const { createPlaceSceneContract } = require("../dist/place/sceneContract.js");
const { runScenario } = require("../dist/application/simulationAdapter.js");

test("Place scene contract carries snapshot metadata and field-level provenance with engine values", async () => {
  const graph = await buildPlaceGraph(fixture);
  const result = runScenario(graph.input, graph.input.scenarios[0].id);
  const contract = createPlaceSceneContract(graph, result.result.baseline, graph.features[0].id);
  assert.equal(contract.version, "cascade-place-scene/1");
  assert.equal(contract.place.snapshotSha256, fixture.sha256);
  assert.equal(contract.place.attribution, "© OpenStreetMap contributors");
  assert.ok(contract.powerLines.every((line) => line.provenance === "osm-mapped"));
  assert.equal(contract.features.find((feature) => feature.kind === "road").provenance.geometry, "osm-mapped");
  assert.equal(contract.features.find((feature) => feature.kind === "zone").provenance.geometry, "modeled-assumption");
  assert.ok(contract.roads.every((road) => road.provenance.geometry === "osm-mapped"));
  assert.ok(contract.roads.every((road) => road.engine.provenance === "engine-derived" && typeof road.engine.onCurrentRoute === "boolean"));
  assert.ok(contract.roads.some((road) => typeof road.engine.travelTimeMinutes === "number" && typeof road.engine.delayMinutes === "number"));
  assert.ok(contract.roads.some((road) => typeof road.engine.travelTimeMinutes === "number" && typeof road.engine.delayMinutes === "number"));
  assert.ok(contract.routeFlows.every((route) => route.provenance === "engine-derived" && route.coordinates.length > 1));
});

test("Place scene contract rejects unknown selected IDs, roads, and engine edge references", async () => {
  const graph = await buildPlaceGraph(fixture);
  assert.throws(() => createPlaceSceneContract(graph, null, "unmapped-feature"), /Selected scene ID/);
  const invalidRoad = structuredClone(graph); invalidRoad.roads[0].id = "unknown-road";
  assert.throws(() => createPlaceSceneContract(invalidRoad, null, ""), /not a canonical engine edge/);
  const invalidPowerLine = { ...graph, powerLines: [{ id: "osm-power-line-way-1", coordinates: [[NaN, 0]] }] };
  assert.throws(() => createPlaceSceneContract(invalidPowerLine, null, ""), /invalid OSM geometry/);
  const output = runScenario(graph.input, graph.input.scenarios[0].id).result.baseline;
  output.closedEdgeIds.push("unknown-edge");
  assert.throws(() => createPlaceSceneContract(graph, output, ""), /unknown edge/);
});
