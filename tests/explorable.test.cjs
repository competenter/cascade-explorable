const test = require("node:test");
const assert = require("node:assert/strict");
const { simulate } = require("../dist/engine.js");
const { fixture } = require("../dist/fixture.js");
const { scenarioInput: city } = require("../dist/data/scenario.js");
const { listSegments, arcsForClosed, canonicalClosed } = require("../dist/explorable/closures.js");
const { runClosureExperiment, closureStats } = require("../dist/explorable/runClosure.js");
const ind = require("../dist/explorable/indicators.js");
const { extractFacts } = require("../dist/explorable/facts.js");
const { explain } = require("../dist/explorable/explain.js");
const { joinBase } = require("../dist/application/joinBase.js");
const { roadLabel, intersectionLabel } = require("../dist/explorable/names.js");

const segments = listSegments(city);
const bpr = (edge, flow, capacity) => edge.freeFlowMinutes * (1 + 0.15 * (flow / capacity) ** 4);
const flowOf = (run, id) => run.assignment.edgeFlows.find((e) => e.edgeId === id).vehiclesPerHour;
const experiment = (ids) => runClosureExperiment(city, ids);
const facts = (ids) => { const r = experiment(ids); return extractFacts(city, r.baseline, r.live, ids); };
const base = experiment([]);

test("city exposes 38 closable roads, each made of exactly two real arcs", () => {
  assert.equal(segments.length, 38);
  assert.equal(city.nodes.length, 24);
  const edgeIds = new Set(city.edges.map((e) => e.id));
  for (const s of segments) { assert.equal(s.arcIds.length, 2); for (const id of s.arcIds) assert.ok(edgeIds.has(id)); }
  assert.deepEqual(canonicalClosed(["b", "a", "b"]), ["a", "b"]);
  assert.throws(() => arcsForClosed(city, ["SEG-NOPE"]), /Unknown road segment/);
});

test("baseline reproduces the audited Stage 1 figures from the engine's own run", () => {
  const t = ind.cityTravelTime(base.baseline);
  assert.ok(Math.abs(t - 9450.05) < 0.01, `baseline travel time ${t}`);
  assert.deepEqual(ind.overloadedRoads(city, base.baseline), ["SEG-H-2-2", "SEG-H-3-1"]);
  assert.equal(ind.strandedTrips(base.baseline), 0);
  assert.equal(ind.totalDemand(city), 680);
  // The closure-free live run is the baseline: this is the reset state.
  assert.deepEqual(base.live, base.baseline);
});

test("baseline inside every closure run is identical to the plain engine baseline (same settings)", () => {
  const plain = simulate(city).baseline;
  for (const s of segments) assert.deepEqual(experiment([s.id]).baseline, base.baseline);
  assert.deepEqual(plain.assignment.edgeFlows, base.baseline.assignment.edgeFlows);
  assert.deepEqual(plain.assignment.travelTimes, base.baseline.assignment.travelTimes);
});

test("closing a road removes both of its arcs from the network and carries no flow", () => {
  for (const s of segments) {
    const r = experiment([s.id]);
    assert.deepEqual(r.closedEdgeIds, [...s.arcIds].sort());
    assert.deepEqual(r.live.closedEdgeIds, [...s.arcIds].sort());
    for (const arc of s.arcIds) {
      assert.equal(flowOf(r.live, arc), 0, `${arc} must carry nothing`);
      assert.ok(!r.live.assignment.travelTimes.some((t) => t.edgeId === arc), `${arc} must not be routable`);
    }
    for (const route of r.live.assignment.routeFlows) for (const arc of s.arcIds) assert.ok(!route.edgeIds.includes(arc));
  }
});

test("congestion times on every open road equal the BPR formula at the reported flow and capacity", () => {
  for (const ids of [[], ["SEG-H-2-3"], ["SEG-H-2-2"], ["SEG-H-2-3", "SEG-H-1-3"]]) {
    const run = experiment(ids).live;
    const caps = new Map(run.effectiveCapacities.map((c) => [c.edgeId, c.vehiclesPerHour]));
    for (const t of run.assignment.travelTimes) {
      const edge = city.edges.find((e) => e.id === t.edgeId);
      const expected = bpr(edge, flowOf(run, t.edgeId), caps.get(t.edgeId));
      assert.ok(Math.abs(expected - t.minutes) < 1e-9, `${t.edgeId}: ${expected} vs ${t.minutes}`);
    }
  }
});

test("travel-time indicator equals an independent sum of flow x BPR time", () => {
  for (const ids of [[], ["SEG-H-2-3"], ["SEG-H-2-2", "SEG-V-1-2"]]) {
    const run = experiment(ids).live;
    const caps = new Map(run.effectiveCapacities.map((c) => [c.edgeId, c.vehiclesPerHour]));
    let sum = 0;
    for (const e of city.edges) { const x = flowOf(run, e.id); const c = caps.get(e.id); if (x > 0 && c > 0) sum += x * bpr(e, x, c); }
    assert.ok(Math.abs(sum - ind.cityTravelTime(run)) < 1e-6);
  }
});

test("routes are connected paths from origin to destination over open arcs, and carry the full served demand", () => {
  for (const ids of [[], ["SEG-H-2-3"], ["SEG-H-2-2", "SEG-H-2-3", "SEG-V-1-2"]]) {
    const run = experiment(ids).live;
    const closed = new Set(run.closedEdgeIds);
    for (const pair of city.demandPairs) {
      const routes = run.assignment.routeFlows.filter((r) => r.demandPairId === pair.id);
      let served = 0;
      for (const route of routes) {
        served += route.vehiclesPerHour;
        let at = pair.origin;
        for (const id of route.edgeIds) { assert.ok(!closed.has(id)); const e = city.edges.find((x) => x.id === id); assert.equal(e.from, at); at = e.to; }
        assert.equal(at, pair.destination);
      }
      const unserved = run.assignment.unservedDemand.filter((u) => u.demandPairId === pair.id).reduce((s, u) => s + u.vehiclesPerHour, 0);
      assert.ok(Math.abs(served + unserved - pair.vehiclesPerHour) < 1e-6, `${pair.id} conserves demand`);
    }
  }
});

test("flow conservation: edge flows equal the sum of the route flows that use them", () => {
  const run = experiment(["SEG-H-2-3"]).live;
  const fromRoutes = new Map();
  for (const route of run.assignment.routeFlows) for (const id of route.edgeIds) fromRoutes.set(id, (fromRoutes.get(id) ?? 0) + route.vehiclesPerHour);
  for (const e of run.assignment.edgeFlows) assert.ok(Math.abs((fromRoutes.get(e.edgeId) ?? 0) - e.vehiclesPerHour) < 1e-6);
});

test("unaffected roads are untouched: closing a road no trip used changes no flow at all", () => {
  const idle = segments.filter((s) => facts([s.id]).closed[0].flowBefore < 1);
  assert.equal(idle.length, 16, "16 of 38 roads carry no baseline traffic");
  for (const s of idle) {
    const r = experiment([s.id]);
    assert.deepEqual(r.live.assignment.edgeFlows.filter((e) => !s.arcIds.includes(e.edgeId)), base.baseline.assignment.edgeFlows.filter((e) => !s.arcIds.includes(e.edgeId)));
    assert.equal(ind.cityTravelTime(r.live), ind.cityTravelTime(base.baseline));
  }
});

test("traffic is redistributed, not created: the closed road's traffic reappears on other roads", () => {
  const r = experiment(["SEG-H-2-3"]);
  const before = ind.roadLoads(city, r.baseline); const after = ind.roadLoads(city, r.live);
  assert.ok(before.get("SEG-H-2-3").flow > 300);
  assert.equal(after.get("SEG-H-2-3").flow, 0);
  const gained = [...after].filter(([id]) => id !== "SEG-H-2-3").map(([id, a]) => a.flow - before.get(id).flow).filter((d) => d > 0).reduce((s, d) => s + d, 0);
  assert.ok(gained > before.get("SEG-H-2-3").flow * 0.9, `gained ${gained}`);
  assert.equal(ind.strandedTrips(r.live), 0, "total served demand unchanged");
});

test("the 38-closure sweep reproduces the Stage 1 finding: every closure absorbed, worst +3.4%, none strands a trip", () => {
  let worst = 0; let worstId = "";
  for (const s of segments) {
    const f = facts([s.id]);
    assert.equal(f.indicators.stranded.live, 0);
    if (f.indicators.travelTime.changePercent > worst) { worst = f.indicators.travelTime.changePercent; worstId = s.id; }
  }
  assert.equal(worstId, "SEG-H-2-3");
  assert.ok(Math.abs(worst - 3.39) < 0.02, `worst ${worst}`);
});

test("closing the busiest road lowers the overloaded count while city travel time still rises", () => {
  const f = facts(["SEG-H-2-2"]);
  assert.equal(f.indicators.overloaded.baseline.length, 2);
  assert.equal(f.indicators.overloaded.live.length, 0);
  assert.ok(f.indicators.travelTime.changePercent > 3 && f.indicators.travelTime.changePercent < 3.4);
  const e = explain(f);
  assert.ok(e.details.some((d) => /Fewer roads are over capacity \(2 → 0\), yet city travel time rose/.test(d)), e.details.join(" | "));
  assert.ok(e.details.some((d) => /was over capacity before and no longer counts because it is closed/.test(d)));
});

test("stranded trips are identified exactly when a demand origin is cut off", () => {
  // Cut every road at J-3-0: the origin of OD-WEST-HOSPITAL (230 veh/h) and the destination of OD-EAST-WEST (120 veh/h).
  const cut = segments.filter((s) => s.from === "J-3-0" || s.to === "J-3-0").map((s) => s.id);
  assert.equal(cut.length, 2);
  const f = facts(cut);
  assert.equal(f.indicators.stranded.live, 350);
  assert.ok(Math.abs(f.indicators.stranded.share - 350 / 680) < 1e-12);
  assert.deepEqual(f.strandedPairs, ["OD-EAST-WEST", "OD-WEST-HOSPITAL"]);
  const e = explain(f);
  assert.equal(e.kind, "stranded");
  assert.match(e.headline, /350 vehicles per hour with no route/);
  assert.equal(ind.strandedTrips(experiment(cut).baseline), 0, "baseline unaffected");
});

test("results are deterministic, order-independent, and reset restores the exact baseline", () => {
  const a = runClosureExperiment(city, ["SEG-H-2-3", "SEG-V-1-2"]);
  const b = runClosureExperiment(city, ["SEG-V-1-2", "SEG-H-2-3", "SEG-V-1-2"]);
  assert.deepEqual(a, b);
  const fresh = JSON.parse(JSON.stringify(simulate({ ...city, candidates: [] }, {}, { id: "x", name: "x", description: "x", rootOutageComponentIds: [], closedEdgeIds: arcsForClosed(city, ["SEG-H-2-3", "SEG-V-1-2"]) }).disrupted));
  assert.deepEqual(JSON.parse(JSON.stringify(a.live)), fresh, "cache returns exactly what a fresh engine run returns");
  for (let i = 0; i < 5; i += 1) { experiment(["SEG-H-2-3"]); experiment(["SEG-H-1-1", "SEG-V-2-2"]); }
  const reset = experiment([]);
  assert.deepEqual(reset.baseline, base.baseline);
  assert.deepEqual(reset.live, base.baseline);
  assert.ok(closureStats.cacheHits > 0);
});

test("indicator formatting handles zero, negative and tiny changes", () => {
  assert.equal(ind.formatPercentChange(0), "no change");
  assert.equal(ind.formatPercentChange(0.04), "no change");
  assert.equal(ind.formatPercentChange(-0.04), "no change");
  assert.equal(ind.formatPercentChange(3.386), "+3.4%");
  assert.equal(ind.formatPercentChange(-0.79), "−0.8%");
  assert.equal(ind.percentChange(0, 0), 0);
  assert.equal(ind.formatPercentChange(ind.percentChange(0, 5)), "new traffic");
  assert.equal(ind.percentChange(100, 90), -10);
});

test("indicators are correct on the small hand-checkable fixture", () => {
  const out = simulate({ ...fixture, candidates: [] }, {}, { id: "x", name: "x", description: "x", rootOutageComponentIds: [], closedEdgeIds: [] });
  const t = ind.cityTravelTime(out.baseline);
  let hand = 0; const caps = new Map(out.baseline.effectiveCapacities.map((c) => [c.edgeId, c.vehiclesPerHour]));
  for (const e of fixture.edges) { const x = flowOf(out.baseline, e.id); if (x > 0) hand += x * bpr(e, x, caps.get(e.id)); }
  assert.ok(Math.abs(t - hand) < 1e-9);
  assert.equal(ind.strandedTrips(out.baseline), 0);
});

test("explanations: one kind per closure, deterministic, every number traceable, no alarmist wording", () => {
  const kinds = {};
  const banned = /catastroph|collaps|gridlock|paraly|\bfails?\b|\bfailure\b|disaster|chaos/i;
  for (const s of segments) {
    const f = facts([s.id]); const e = explain(f);
    assert.deepEqual(e, explain(f));
    kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    const text = [e.headline, ...e.details].join(" ");
    assert.doesNotMatch(text, banned);
    assert.match(e.caveat, /not a forecast/);
    const allowed = new Set([5, 1, f.closed.length, f.openRoadCount, f.openRoadCount - f.changedRoadCount, Math.round(f.displaced),
      f.indicators.overloaded.baseline.length, f.indicators.overloaded.live.length, Math.round(f.indicators.stranded.live), Math.round(f.indicators.stranded.share * 100)]);
    for (const x of [...f.gainers, ...f.losers, ...f.newlyOverloaded, ...f.relieved]) { allowed.add(Math.round(Math.abs(x.delta))); allowed.add(Math.round(x.loadBefore * 100)); allowed.add(Math.round(x.loadAfter * 100)); }
    const c = Math.round(Math.abs(f.indicators.travelTime.changePercent) * 10) / 10; allowed.add(Number(c.toFixed(1)));
    const numbers = (text.replace(/\b[A-F][1-4]\b/g, "").match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
    for (const n of numbers) assert.ok(allowed.has(n), `${s.id}: number ${n} in "${text}" is not derived from facts`);
  }
  assert.equal(kinds.unused, 16);
  assert.equal(Object.values(kinds).reduce((a, b) => a + b, 0), 38);
  assert.equal(kinds.stranded ?? 0, 0, "the full grid never strands a trip with one closure");
  assert.equal(explain(facts([])).kind, "none");
});

test("explanation names the right cause for the Stage 2 teaching cases", () => {
  const f = facts(["SEG-H-2-3"]); const e = explain(f);
  assert.equal(e.kind, "overload");
  assert.match(e.headline, /D3–E3 pushed road D2–E2 over its capacity \(66% → 124%\); city travel time rose 3\.4%/);
  const idle = explain(facts(["SEG-H-0-0"]));
  assert.equal(idle.kind, "unused");
  assert.match(idle.headline, /changes nothing/);
  assert.equal(explain(facts(["SEG-H-1-2"])).kind, "absorbed", "the bridge carries almost nothing");
});

test("road labels are readable and static base paths resolve correctly", () => {
  assert.equal(intersectionLabel("J-0-0"), "A1");
  assert.equal(intersectionLabel("J-3-5"), "F4");
  assert.equal(roadLabel("J-2-3", "J-2-2"), "C3–D3");
  assert.equal(joinBase("/", "cesium/Cesium.js"), "/cesium/Cesium.js");
  assert.equal(joinBase("/Cascade/", "cesium/Cesium.js"), "/Cascade/cesium/Cesium.js");
  assert.equal(joinBase("/Cascade", "/place-fixtures/a.json"), "/Cascade/place-fixtures/a.json");
  assert.equal(joinBase(undefined, "x"), "/x");
  assert.equal(joinBase("./", "x"), "./x");
});

test("one closure recompute is fast enough to run synchronously on a click", () => {
  const samples = [];
  for (let i = 0; i < 25; i += 1) { const ids = [segments[i % 38].id, segments[(i * 7 + 3) % 38].id]; const t0 = performance.now(); runClosureExperiment({ ...city }, ids); samples.push(performance.now() - t0); }
  samples.sort((a, b) => a - b);
  const median = samples[12];
  assert.ok(median < 50, `median ${median} ms`);
});
