const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { simulate } = require("../dist/engine.js");
const { scenarioInput: city } = require("../dist/data/scenario.js");
const { listSegments } = require("../dist/explorable/closures.js");
const { runClosureExperiment } = require("../dist/explorable/runClosure.js");
const ind = require("../dist/explorable/indicators.js");
const { extractFacts } = require("../dist/explorable/facts.js");
const { explain } = require("../dist/explorable/explain.js");
const nets = require("../dist/explorable/networks.js");
const { sweepSingleClosures, countKinds } = require("../dist/explorable/sweep.js");
const g = require("../dist/explorable/guided.js");
const outcomeMod = require("../dist/explorable/outcome.js");
const routing = require("../dist/explorable/routing.js");
const concepts = require("../dist/explorable/concepts.js");

const networks = nets.buildNetworks(city);
const original = sweepSingleClosures(networks.original.input);
const reduced = sweepSingleClosures(networks.reduced.input);
const round2 = (value) => Math.round(value * 100) / 100;

test("the original city is untouched and the reduced network is a labelled, derived variant", () => {
  assert.equal(networks.original.input, city);
  assert.equal(city.edges.length, 76);
  assert.equal(networks.original.segments.length, 38);
  assert.equal(networks.original.hypothetical, false);
  assert.equal(networks.reduced.hypothetical, true);
  assert.match(networks.reduced.label, /Hypothetical/);
  assert.equal(networks.reduced.segments.length, 29);
  assert.equal(networks.reduced.removed.length, 9);
  for (const road of networks.reduced.removed) {
    const match = /^SEG-V-(\d+)-(\d+)$/.exec(road.id);
    assert.ok(match, `${road.id} is a north-south road`);
    assert.ok([1, 3, 5].includes(Number(match[2])), `${road.id} is outside the kept columns 0, 2, 4`);
  }
  assert.equal(networks.reduced.input.nodes.length, 24);
  assert.deepEqual(networks.reduced.input.demandPairs, city.demandPairs);
  const original76 = new Map(city.edges.map((edge) => [edge.id, edge]));
  for (const edge of networks.reduced.input.edges) assert.deepEqual(edge, original76.get(edge.id), "kept roads are identical to the original's");
  assert.equal(nets.buildNetworks(city), networks, "memoised: one stable object per city");
  assert.deepEqual(nets.splitByExistence(networks.reduced, ["SEG-V-0-1", "SEG-V-0-0"]), { present: ["SEG-V-0-0"], absent: ["SEG-V-0-1"] });
});

test("Stage 1 sweep on the original city is reproduced from the engine", () => {
  assert.equal(original.rows.length, 38);
  assert.deepEqual(countKinds(original), { none: 0, unused: 16, stranded: 0, overload: 12, absorbed: 6, rerouted: 4 });
  assert.equal(original.stranding.length, 0);
  assert.equal(original.busiest.segmentId, "SEG-H-2-2");
  assert.equal(Math.round(original.busiest.baseFlow), 672);
  assert.equal(original.worstConnected.segmentId, "SEG-H-2-3");
  assert.equal(round2(original.worstConnected.changePercent), 3.39);
  assert.equal(original.rows.filter((row) => row.newlyOverloaded.length > 0).length, 12);
});

test("Stage 1 thin-grid finding is reproduced: 3 of 29 closures cut trips off, worst connected closure +9.4% (+13.2% at double traffic)", () => {
  assert.equal(reduced.rows.length, 29);
  assert.deepEqual(reduced.stranding.map((row) => [row.segmentId, Math.round(row.stranded)]), [["SEG-H-0-4", 230], ["SEG-H-1-4", 120], ["SEG-H-2-4", 150]]);
  assert.equal(reduced.worstConnected.segmentId, "SEG-H-1-1");
  assert.equal(round2(reduced.worstConnected.changePercent), 9.43);
  const heavyReduced = sweepSingleClosures(networks.reduced.input, 2);
  assert.equal(heavyReduced.stranding.length, 3);
  assert.equal(round2(heavyReduced.worstConnected.changePercent), 13.19);
  const heavyOriginal = sweepSingleClosures(networks.original.input, 2);
  assert.equal(heavyOriginal.stranding.length, 0, "traffic alone never cuts trips off; only the network's shape can");
  assert.equal(heavyOriginal.worstConnected.segmentId, "SEG-V-0-5");
  assert.equal(round2(heavyOriginal.worstConnected.changePercent), 9.63);
  assert.equal(heavyOriginal.rows.filter((row) => row.newlyOverloaded.length > 0).length, 25);
});

test("sweep numbers equal independent direct engine calls", () => {
  for (const [input, id] of [[networks.reduced.input, "SEG-H-1-1"], [city, "SEG-H-2-3"], [networks.reduced.input, "SEG-H-0-4"]]) {
    const segment = listSegments(input).find((item) => item.id === id);
    const direct = simulate({ ...input, candidates: [] }, {}, { id: "X", name: "x", description: "", rootOutageComponentIds: [], closedEdgeIds: segment.arcIds });
    const row = sweepSingleClosures(input).byId.get(id);
    const expected = ind.percentChange(ind.cityTravelTime(direct.baseline), ind.cityTravelTime(direct.disrupted));
    assert.ok(Math.abs(row.changePercent - expected) < 1e-9);
    assert.equal(row.stranded, ind.strandedTrips(direct.disrupted));
  }
});

test("sweeps and guided experiments do not depend on edge order and do not contaminate each other", () => {
  const shuffled = { ...city, edges: [...city.edges].reverse() };
  const a = sweepSingleClosures(shuffled);
  assert.deepEqual(a.rows.map((row) => [row.segmentId, row.kind, row.outcome, Math.round(row.stranded)]), original.rows.map((row) => [row.segmentId, row.kind, row.outcome, Math.round(row.stranded)]));
  for (let i = 0; i < a.rows.length; i++) assert.ok(Math.abs(a.rows[i].changePercent - original.rows[i].changePercent) < 1e-6);
  const forward = g.GUIDED_IDS.map((id) => g.buildGuidedExperiment(city, id));
  const backward = [...g.GUIDED_IDS].reverse().map((id) => g.buildGuidedExperiment(city, id)).reverse();
  assert.deepEqual(forward, backward);
  const runsA = forward.map((e) => g.runSetup(city, e.setup).facts.indicators);
  const runsB = [...forward].reverse().map((e) => g.runSetup(city, e.setup).facts.indicators).reverse();
  assert.deepEqual(runsA, runsB);
});

test("traffic level is the engine's demand multiplier, and shares are of the demand simulated", () => {
  const heavy = runClosureExperiment(networks.reduced.input, ["SEG-H-0-4"], 2);
  const direct = simulate({ ...networks.reduced.input, candidates: [] }, { demandMultiplier: 2 }, { id: "X", name: "x", description: "", rootOutageComponentIds: [], closedEdgeIds: ["SEG-H-0-4-F", "SEG-H-0-4-R"] });
  assert.deepEqual(heavy.live.assignment.edgeFlows, direct.disrupted.assignment.edgeFlows);
  const facts = extractFacts(networks.reduced.input, heavy.baseline, heavy.live, heavy.closed, 2);
  assert.equal(Math.round(facts.indicators.stranded.live), 460);
  assert.ok(Math.abs(facts.indicators.stranded.share - 230 / 680) < 1e-9, "460 of 1,360 is the same share as 230 of 680");
  assert.notDeepEqual(runClosureExperiment(city, [], 2).baseline.assignment.edgeFlows, runClosureExperiment(city, [], 1).baseline.assignment.edgeFlows);
  for (const bad of [0, -1, NaN]) assert.throws(() => runClosureExperiment(city, [], bad), /Traffic level/);
});

test("outcome classification follows the documented precedence on real runs", () => {
  const outcome = (input, ids, demand = 1) => { const r = runClosureExperiment(input, ids, demand); return outcomeMod.classifyOutcome(extractFacts(input, r.baseline, r.live, r.closed, demand)); };
  assert.equal(outcome(networks.reduced.input, ["SEG-H-0-4"]), "stranded");
  assert.equal(outcome(city, ["SEG-H-2-3"]), "overload");
  assert.equal(outcome(city, ["SEG-H-2-2"]), "slower");
  assert.equal(outcome(city, ["SEG-V-2-3"]), "faster");
  assert.equal(outcome(city, ["SEG-V-0-1"]), "unchanged");
  assert.equal(outcome(city, []), "unchanged");
  assert.deepEqual(outcomeMod.OUTCOME_CHOICES.map((choice) => choice.id).sort(), ["faster", "overload", "slower", "stranded", "unchanged"]);
});

test("every guided experiment is built from sweeps: roads, numbers and references are recomputed here independently", () => {
  const experiments = g.GUIDED_IDS.map((id) => g.buildGuidedExperiment(city, id));
  assert.ok(experiments.every(Boolean), "all six experiments exist in the shipped city");
  const [busiest, alt, bridge, push, contrast, rush] = experiments;
  const flows = original.rows.map((row) => [row.segmentId, row.baseFlow]);
  const max = Math.max(...flows.map(([, f]) => f));
  assert.deepEqual(busiest.setup.closed, flows.filter(([, f]) => f === max).map(([id]) => id).sort().slice(0, 1));
  assert.ok(busiest.question.includes(`${Math.round(max)} vehicles per hour`));
  assert.equal(original.byId.get(alt.setup.closed[0]).kind, "absorbed");
  assert.equal(original.byId.get(bridge.setup.closed[0]).roadClass, "bridge");
  assert.ok(original.byId.get(push.setup.closed[0]).newlyOverloaded.length > 0);
  const onlyOne = (e) => { assert.equal(e.setup.closed.length, 1); return e.setup.closed[0]; };
  assert.equal(contrast.setup.network, "reduced");
  assert.equal(contrast.reference.network, "original");
  assert.equal(onlyOne(contrast), contrast.reference.closed[0]);
  assert.ok(reduced.byId.get(onlyOne(contrast)).stranded > 0);
  assert.equal(original.byId.get(onlyOne(contrast)).stranded, 0);
  assert.equal(rush.setup.demand, 2);
  assert.equal(rush.reference.demand, 1);
  assert.equal(onlyOne(rush), sweepSingleClosures(city, 2).worstConnected.segmentId);
  for (const e of experiments) for (const id of [...e.setup.closed, ...(e.reference?.closed ?? [])]) assert.ok(networks[e.setup.network].segments.some((s) => s.id === id) || networks[e.reference.network].segments.some((s) => s.id === id));
});

test("the reveal compares every prediction with the engine outcome, and its numbers come from computed facts", () => {
  const leaves = (value, out = new Set()) => {
    if (typeof value === "number" && Number.isFinite(value)) { out.add(String(Math.round(value))); out.add(value.toFixed(1)); out.add(String(Math.round(value * 100))); out.add(Math.abs(value).toFixed(1)); out.add(String(Math.round(Math.abs(value)))); out.add(Math.round(value).toLocaleString("en")); }
    else if (Array.isArray(value)) value.forEach((item) => leaves(item, out));
    else if (value && typeof value === "object") Object.values(value).forEach((item) => leaves(item, out));
    return out;
  };
  const sweepNumbers = new Set();
  for (const sweep of [original, reduced, sweepSingleClosures(city, 2)]) { leaves(sweep.rows, sweepNumbers); sweepNumbers.add(String(sweep.rows.length)); }
  for (const id of g.GUIDED_IDS) {
    const experiment = g.buildGuidedExperiment(city, id);
    const run = g.runSetup(city, experiment.setup);
    const reference = experiment.reference ? g.runSetup(city, experiment.reference) : undefined;
    const allowed = new Set([...sweepNumbers, ...leaves(run.facts), ...(reference ? leaves(reference.facts) : []), String(networks.reduced.removed.length), String(networks.original.segments.length), "30", "5", "50"]);
    for (const choice of outcomeMod.OUTCOME_CHOICES) {
      const reveal = g.buildReveal(experiment, choice.id, run, reference);
      assert.equal(reveal.actual, run.outcome);
      assert.equal(reveal.verdict, choice.id === run.outcome ? "match" : "differs");
      assert.ok(reveal.lines.length >= 3);
      const text = [reveal.headline, ...reveal.lines].join(" ").replace(/[A-F][1-4]–[A-F][1-4]/g, "").replace(/\b[A-F][1-4]\b/g, "");
      for (const token of text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) assert.ok(allowed.has(token.replace(/,$/, "")), `${id}/${choice.id}: number ${token} is not traceable to engine output in: ${text}`);
      assert.deepEqual(g.buildReveal(experiment, choice.id, run, reference), reveal, "deterministic");
      assert.doesNotMatch(text + experiment.question + experiment.context.join(" "), /catastroph|disaster|collapse|chaos|doom|crisis|devastat|panic/i);
    }
  }
});

test("a stranded closure explains the single point of failure and does not present the fall in travel time as good news", () => {
  const input = networks.reduced.input;
  const r = runClosureExperiment(input, ["SEG-H-0-4"]);
  const facts = extractFacts(input, r.baseline, r.live, r.closed);
  assert.deepEqual(facts.isolated, [{ nodeId: "J-0-5", label: "F1", roads: 1 }]);
  assert.ok(facts.indicators.travelTime.changePercent < 0, "trips that cannot travel stop contributing travel time");
  const text = explain(facts);
  assert.equal(text.kind, "stranded");
  assert.ok(text.details.some((line) => /just one road/.test(line)));
  assert.ok(text.details.some((line) => /not an improvement/.test(line)));
  // Stranded trips do not "move to other routes" and travel time did not "spread more evenly": neither sentence may appear.
  const joined = text.details.join(" ");
  assert.ok(!/did not disappear/.test(joined), "cut-off trips do disappear from the network");
  assert.ok(!/spread traffic more evenly/.test(joined), "a fall caused by cut-off trips is not a load-balancing effect");
  assert.ok(!/had to choose other routes/.test(joined), "cut-off trips were not rerouted");
  assert.match(joined, /cut off, not rerouted/);
  assert.match(joined, /cut-off trips no longer travel at all/);
  const both = runClosureExperiment(city, ["SEG-H-3-0", "SEG-V-2-0"]);
  const f2 = extractFacts(city, both.baseline, both.live, both.closed);
  assert.deepEqual(f2.isolated.map((n) => [n.label, n.roads]), [["A4", 2]]);
  assert.ok(explain(f2).details.some((line) => /All 2 roads at intersection A4/.test(line)));
  const calm = extractFacts(city, ...(([x]) => [x.baseline, x.live])([runClosureExperiment(city, ["SEG-H-2-3"])]), ["SEG-H-2-3"]);
  assert.ok(!explain(calm).details.some((line) => /not an improvement/.test(line)));
});

test("hash routes round-trip, the default is the explorable, and bad hashes fall back safely", () => {
  assert.deepEqual(routing.parseHash(""), routing.DEFAULT_ROUTE);
  assert.deepEqual(routing.parseHash("#"), routing.DEFAULT_ROUTE);
  assert.deepEqual(routing.parseHash("#close-a-road"), routing.DEFAULT_ROUTE);
  assert.deepEqual(routing.parseHash("#workshop"), { view: "workshop" });
  assert.deepEqual(routing.parseHash("#/Overview "), { view: "workshop" });
  assert.deepEqual(routing.parseHash("#free-play"), { view: "explorer", mode: "free" });
  for (const id of g.GUIDED_IDS) {
    const route = { view: "explorer", mode: "guided", experiment: id };
    assert.deepEqual(routing.parseHash(routing.formatHash(route)), route);
  }
  assert.deepEqual(routing.parseHash("#experiment/not-real"), { view: "explorer", mode: "guided", experiment: null });
  for (const hostile of ["#experiment/../../x", "#<script>", "#experiment/", "#" + "a".repeat(5000), "#experiment/busiest-road/extra"]) assert.equal(routing.parseHash(hostile).view, "explorer");
  assert.equal(routing.formatHash(routing.DEFAULT_ROUTE), "");
  assert.equal(routing.formatHash({ view: "workshop" }), "#workshop");
});

test("the BPR constants shown to visitors equal the engine's behaviour, and the MSA round count equals the engine setting", () => {
  assert.equal(concepts.BPR.alpha, 0.15);
  assert.equal(concepts.BPR.beta, 4);
  assert.equal(concepts.MSA_ROUNDS, city.iterations);
  for (const input of [city, networks.reduced.input]) {
    const run = runClosureExperiment(input, [], 1.5).baseline;
    const caps = new Map(run.effectiveCapacities.map((item) => [item.edgeId, item.vehiclesPerHour]));
    const flows = new Map(run.assignment.edgeFlows.map((item) => [item.edgeId, item.vehiclesPerHour]));
    for (const time of run.assignment.travelTimes) {
      const edge = input.edges.find((e) => e.id === time.edgeId);
      assert.ok(Math.abs(time.minutes - edge.freeFlowMinutes * concepts.bprMultiplier(flows.get(edge.id) / caps.get(edge.id))) < 1e-9);
    }
  }
  assert.equal(concepts.bprMultiplier(0), 1);
  assert.ok(Math.abs(concepts.bprMultiplier(1) - 1.15) < 1e-12);
});

test("the educational copy defines the seven required ideas and the three algorithms, and states no result numbers", () => {
  const terms = concepts.CONCEPTS.map((c) => c.term.toLowerCase()).join(" | ");
  for (const word of ["redundancy", "bottleneck", "redistribution", "congestion", "capacity", "accessibility", "resilience"]) assert.ok(terms.includes(word), word);
  assert.deepEqual(concepts.DEEPER_NOTES.map((n) => n.id), ["bpr", "dijkstra", "msa"]);
  assert.ok(concepts.MODEL_LIMITS.length >= 4);
  assert.ok(concepts.MODEL_LIMITS.some((line) => /invented/.test(line)) && concepts.MODEL_LIMITS.some((line) => /gridlock/.test(line)));
  const copy = JSON.stringify([concepts.CONCEPTS, concepts.DEEPER_NOTES.map((n) => n.body), concepts.MODEL_LIMITS]);
  assert.doesNotMatch(copy, /\b(?:672|354|230|3\.4|9\.4|13\.2|9,450)\b/);
});

test("no source file hard-codes a road id or a result number from the Stage 1 sweeps", () => {
  const root = path.join(__dirname, "..", "src");
  const files = ["explorable/guided.ts", "explorable/concepts.ts", "explorable/explain.ts", "ui/ClosureExplorer.tsx", "ui/GuidedPanel.tsx", "ui/NetworkCompare.tsx", "ui/LearnPanel.tsx"];
  const banned = [/SEG-[HV]-\d-\d/, /\b672\b/, /\b354\b/, /\b3\.39\b/, /\b9\.43\b/, /\b13\.19\b/, /\b9,?450\b/, /\b3 of 29\b/, /\b29 closures\b/];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8").split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
    for (const pattern of banned) assert.doesNotMatch(source, pattern, `${file} contains ${pattern}`);
  }
});

test("README.md is exactly the two required lines", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  assert.equal(text, "# CASCADE\nAn interactive city-network simulator for exploring traffic disruption and network resilience.\n");
});
