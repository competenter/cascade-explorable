const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, cityFixture } = require("../dist/fixture.js");
const { runScenario, runScenarioComparison, runScenarioSensitivity } = require("../dist/application/simulationAdapter.js");

test("application adapter validates inputs and returns the engine's computed result", () => {
  const outcome = runScenario(fixture);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.scenarioId, fixture.id);
  assert.equal(outcome.result.disrupted.zoneAccess[0].breach, true);
  assert.equal(outcome.result.selectedCandidateId, "BACKUP-DIRECT");
});

test("application adapter returns structured validation issues for invalid input", () => {
  const outcome = runScenario({ ...fixture, edges: [{ ...fixture.edges[0], capacityPerHour: -1 }] });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "INVALID_SCENARIO");
  assert.ok(outcome.error.issues.some((issue) => issue.includes("capacityPerHour")));
});

test("application adapter contains semantic engine errors without exposing stale success", () => {
  const outcome = runScenario({ ...fixture, components: fixture.components.map((component) => component.id === "SIG-DIRECT" ? { ...component, dependsOn: [] } : component) });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "SIMULATION_FAILED");
  assert.match(outcome.error.message, /must depend on exactly one substation/);
});

test("expanded bundled scenario is schema-validated and runs through the generic engine", () => {
  const outcome = runScenario(cityFixture, "EASTBANK-OUTAGE");
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.cascadeStatus, "functional_cascade");
  assert.equal(outcome.result.activeScenario.id, "EASTBANK-OUTAGE");
  assert.equal(outcome.result.newlyBreachedZones[0].zoneId, "ZONE-CENTRAL");
});

test("scenario selector rejects an unknown disruption instead of falling back", () => {
  const outcome = runScenario(cityFixture, "DOES-NOT-EXIST");
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "INVALID_SCENARIO");
});

test("comparison and sensitivity adapter return fresh engine computations and fixed test points", () => {
  const compared = runScenarioComparison(cityFixture);
  assert.equal(compared.ok, true);
  assert.deepEqual(compared.result.scenarios.map((item) => item.activeScenario.id), ["EASTBANK-OUTAGE", "EASTBANK-PLUS-BRIDGE", "SOUTH-CANAL-BRIDGE-CLOSURE"]);
  assert.deepEqual(compared.result.scenarios[0].baseline, compared.result.scenarios[1].baseline);
  const sensitivity = runScenarioSensitivity(cityFixture, "EASTBANK-OUTAGE");
  assert.equal(sensitivity.ok, true);
  assert.equal(sensitivity.result.length, 9);
  assert.equal(sensitivity.result.filter((item) => item.result.newlyBreachedZones.length > 0).length, 6);
  assert.equal(runScenarioSensitivity(cityFixture, "UNKNOWN").ok, false);
});
