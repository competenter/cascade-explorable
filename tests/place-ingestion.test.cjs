const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fixture = require("../public/place-fixtures/london-westminster.snapshot.json");
const { buildPlaceGraph, buildOverpassQuery, createPlaceSnapshot, validateBBox, validatePlaceSnapshot } = require("../dist/place/ingestion.js");
const { createPlaceSceneContract } = require("../dist/place/sceneContract.js");
const { runScenario } = require("../dist/application/simulationAdapter.js");

const bbox = { south: 0, west: 0, north: 0.01, east: 0.01 };
const miniElements = [
  { type: "way", id: 100, nodes: [1, 2, 3], geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 }, { lat: 0.001, lon: 0.001 }], tags: { highway: "residential", name: "Shape Road" } },
  { type: "way", id: 101, nodes: [3, 4, 1], geometry: [{ lat: 0.001, lon: 0.001 }, { lat: 0.0005, lon: 0.0005 }, { lat: 0, lon: 0 }], tags: { highway: "primary", oneway: "yes" } },
  { type: "way", id: 102, nodes: [30, 31], geometry: [{ lat: 0.002, lon: 0.001 }, { lat: 0.003, lon: 0.001 }], tags: { power: "line", name: "Mapped context line" } },
  { type: "way", id: 200, nodes: [10, 11], geometry: [{ lat: 0.01, lon: 0.01 }, { lat: 0.011, lon: 0.011 }], tags: { highway: "residential" } },
  { type: "way", id: 201, nodes: [11, 10], geometry: [{ lat: 0.011, lon: 0.011 }, { lat: 0.01, lon: 0.01 }], tags: { highway: "residential" } },
  { type: "node", id: 1, lat: 0, lon: 0, tags: { highway: "traffic_signals" } },
  { type: "node", id: 3, lat: 0.001, lon: 0.001, tags: { power: "substation" } },
  { type: "node", id: 5, lat: 0.0007, lon: 0.0008, tags: { power: "transformer", name: "Mapped transformer" } },
  { type: "node", id: 3_001, lat: 0.001, lon: 0.001, tags: { amenity: "fire_station" } }
];

async function miniSnapshot(elements = miniElements) {
  return createPlaceSnapshot({ elements, osm3s: { timestamp_osm_base: "2026-01-01T00:00:00Z" } }, { place: "Captured OSM fixture area", bbox, query: "test fixture query", fetchedAt: "2026-01-01T00:00:00Z" });
}

test("real OSM snapshot integrity, attribution, SHA-256 and truncation checks", async () => {
  const snapshot = await validatePlaceSnapshot(fixture);
  assert.equal(snapshot.attribution, "© OpenStreetMap contributors");
  assert.match(snapshot.sha256, /^[a-f0-9]{64}$/);
  assert.equal(snapshot.counts.bridges, 58);
  const corrupted = structuredClone(snapshot); corrupted.elements.pop();
  await assert.rejects(() => validatePlaceSnapshot(corrupted), /SHA-256/);
  await assert.rejects(() => validatePlaceSnapshot({ ...snapshot, attribution: "" }), /attribution/);
  const truncated = { ...snapshot, elements: [] };
  await assert.rejects(() => validatePlaceSnapshot(truncated), /malformed or truncated/);
});

test("bounded Overpass queries reject excessive radius and include only selected OSM feature families", () => {
  const query = buildOverpassQuery({ south: 51.5, west: -0.13, north: 51.51, east: -0.12 });
  assert.match(query, /highway/); assert.match(query, /traffic_signals/); assert.match(query, /amenity/); assert.match(query, /power/); assert.match(query, /minor_line/); assert.match(query, /out body geom/);
  assert.throws(() => validateBBox({ south: 10, west: 10, north: 10.1, east: 10.1 }), /1500 m/);
});

test("simplification preserves way geometry, oneway direction, stable IDs and largest strongly-connected component", async () => {
  const snapshot = await miniSnapshot(); const graph = await buildPlaceGraph(snapshot); const again = await buildPlaceGraph(snapshot);
  assert.ok(graph.input);
  assert.equal(graph.input.nodes.length, 2, "shape points and the smaller disconnected SCC are removed from the engine graph");
  assert.ok(graph.roads.some((road) => road.coordinates.length === 3), "the simplified arc retains the original intermediate geometry");
  assert.equal(graph.powerLines[0].id, "osm-power-line-way-102");
  assert.ok(graph.features.some((feature) => feature.id === graph.powerLines[0].id && feature.kind === "power_line"));
  assert.ok(graph.input.edges.some((edge) => edge.id === "osm-way-101-part-3-1-f"));
  assert.ok(!graph.input.edges.some((edge) => edge.id === "osm-way-101-part-3-1-r"), "oneway=yes has no reverse engine arc");
  assert.equal(graph.dropped.nodes, 4);
  assert.equal(graph.input.edges.map((edge) => edge.id).join("\n"), again.input.edges.map((edge) => edge.id).join("\n"));
  const networkHash = (value) => createHash("sha256").update(JSON.stringify({ nodes: value.input.nodes, edges: value.input.edges, components: value.input.components })).digest("hex");
  assert.equal(networkHash(graph), networkHash(again));
});

test("tagged OSM power lines remain selectable mapped context and are not invented engine components", async () => {
  const graph = await buildPlaceGraph(await miniSnapshot());
  const lineId = "osm-power-line-way-102";
  const line = graph.features.find((feature) => feature.id === lineId);
  assert.equal(line.kind, "power_line");
  assert.equal(line.label, "Mapped context line");
  assert.equal(graph.input.components.some((component) => component.id === lineId), false);
  const scene = createPlaceSceneContract(graph, null, lineId);
  assert.equal(scene.features.find((feature) => feature.id === lineId).selected, true);
  assert.equal(scene.powerLines[0].provenance, "osm-mapped");
});

test("tagged OSM transformers remain selectable mapped context and are not invented engine components", async () => {
  const graph = await buildPlaceGraph(await miniSnapshot());
  const transformer = graph.features.find((feature) => feature.id === "osm-transformer-node-5");
  assert.equal(transformer.kind, "transformer");
  assert.equal(transformer.label, "Mapped transformer");
  assert.equal(graph.input.components.some((component) => component.id === transformer.id), false);
  const scene = createPlaceSceneContract(graph, null, transformer.id);
  assert.equal(scene.features.find((feature) => feature.id === transformer.id).selected, true);
  assert.equal(scene.features.find((feature) => feature.id === transformer.id).provenance.geometry, "osm-mapped");
});

test("mapped OSM snapshot creates model assumptions deterministically and runs through the unchanged engine", async () => {
  const graph = await buildPlaceGraph(fixture); const duplicate = await buildPlaceGraph(fixture);
  assert.ok(graph.input, graph.unavailableReason);
  assert.deepEqual(graph.input, duplicate.input);
  assert.ok(graph.input.nodes.every((node) => node.id.startsWith("osm-node-")));
  assert.ok(graph.input.edges.every((edge) => edge.id.startsWith("osm-way-") && edge.segmentId?.startsWith("osm-way-")));
  assert.ok(graph.input.facilities.every((facility) => facility.id.startsWith("osm-facility-")));
  assert.ok(graph.assumptions.some((line) => /modeled vehicles\/hour/.test(line)));
  assert.ok(graph.assumptions.some((line) => /not utility data/.test(line)));
  const result = runScenario(graph.input, graph.input.scenarios[0].id);
  assert.equal(result.ok, true);
  const replay = runScenario(graph.input, graph.input.scenarios[0].id);
  assert.deepEqual(replay, result, "scenario results are replayable from a stable snapshot");
  assert.ok(result.result.causalTrace.every((event) => event.id.startsWith("trace-")));
});

test("missing OSM facilities disable access scenarios and never create fill-in assets", async () => {
  const elements = miniElements.filter((item) => item.id !== 3_001);
  const graph = await buildPlaceGraph(await miniSnapshot(elements));
  assert.equal(graph.input, null);
  assert.match(graph.unavailableReason, /No hospital\/fire-station facility/);
  assert.equal(graph.features.some((feature) => feature.kind === "facility"), false);
});

test("when no substations are mapped, power dependencies are absent and power outage scenarios are not fabricated", async () => {
  const elements = miniElements.filter((item) => item.id !== 3);
  const graph = await buildPlaceGraph(await miniSnapshot(elements));
  assert.ok(graph.input);
  assert.equal(graph.input.components.some((item) => item.kind === "substation"), false);
  assert.equal(graph.input.components.some((item) => item.kind === "signal_group" && item.dependsOn.length), false);
  assert.ok(graph.input.scenarios.every((scenario) => !/power outage/i.test(scenario.name)));
});

test("real London snapshot graph respects structural caps with measured ingestion and simulation stages", async () => {
  const start = performance.now(); const graph = await buildPlaceGraph(fixture); const graphMs = performance.now() - start;
  assert.ok(graph.input); assert.ok(graph.input.nodes.length <= 1000); assert.ok(graph.input.edges.length <= 4000);
  const engineStart = performance.now(); const output = runScenario(graph.input, graph.input.scenarios[0].id); const engineMs = performance.now() - engineStart;
  assert.equal(output.ok, true); assert.ok(graphMs < 5000, `graph ${graphMs.toFixed(1)}ms`); assert.ok(engineMs < 10000, `engine ${engineMs.toFixed(1)}ms`);
});
