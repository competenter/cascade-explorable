import type { ScenarioInput } from "../types";
import { explain, type Explanation } from "./explain";
import { extractFacts, type ClosureFacts } from "./facts";
import { formatPercentChange } from "./indicators";
import { buildNetworks, type NetworkId } from "./networks";
import { runClosureExperiment, type ClosureResult } from "./runClosure";
import { GUIDED_TITLES, type GuidedId } from "./guidedIds";
import { classifyOutcome, outcomeLabel, type Outcome } from "./outcome";
import { sweepSingleClosures, type SweepRow } from "./sweep";

export { OUTCOME_CHOICES, OUTCOME_THRESHOLD_PERCENT, classifyOutcome, outcomeLabel, type Outcome, type OutcomeChoice } from "./outcome";

/** Everything needed to reproduce one run: network, traffic level and closed roads. Pure data. */
export interface Setup { network: NetworkId; demand: number; closed: string[] }

export interface GuidedExperiment {
  id: GuidedId;
  title: string;
  /** The idea this experiment teaches, stated as a definition or rule (never as a result). */
  concept: string;
  question: string;
  setup: Setup;
  /** A second run shown as the reference in the reveal (another network or traffic level). */
  reference?: Setup & { label: string };
  /** Facts about the choice itself, computed from sweeps, shown after the run. */
  context: string[];
}

const whole = (value: number) => Math.round(value).toLocaleString("en");
const pct1 = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

export { GUIDED_IDS, GUIDED_TITLES, type GuidedId } from "./guidedIds";

const rankPhrase = (row: SweepRow, connected: number, total: number) => row.harmRank > 0
  ? `Closing it ranks ${row.harmRank} of ${connected} for slowing the city down (1 = the largest rise in city travel time${connected < total ? `; the other ${total - connected} closures cut trips off and are not ranked` : ""}).`
  : "Closing it cuts trips off, so it cannot be ranked with closures that leave every trip a route.";

/**
 * The guided path, chosen by deterministic sweeps of the real engine. Which road each experiment uses
 * is looked up, never typed in. Returns null when the sweep finds no suitable road. Only the sweeps an
 * experiment needs are run, and they are memoised, so building one experiment is cheap after the first.
 */
export function buildGuidedExperiment(city: ScenarioInput, id: GuidedId): GuidedExperiment | null {
  const networks = buildNetworks(city);
  const title = GUIDED_TITLES[id];
  const originalSweep = () => sweepSingleClosures(networks.original.input);
  switch (id) {
    case "busiest-road": {
      const original = originalSweep(); const busiest = original.busiest;
      if (!busiest || busiest.baseFlow < 1) return null;
      const connected = original.rows.filter((row) => row.stranded === 0).length;
      return { id, title, concept: "A bottleneck is a road that a lot of trips depend on.",
        question: `Road ${busiest.label} is the busiest in the city: ${whole(busiest.baseFlow)} vehicles per hour use it. If it closes, what happens?`,
        setup: { network: "original", demand: 1, closed: [busiest.segmentId] },
        context: [`It carries more traffic than any other road. ${rankPhrase(busiest, connected, original.rows.length)}`] };
    }
    case "road-with-alternative": {
      const original = originalSweep();
      const pick = original.rows.filter((row) => row.kind === "absorbed").sort((a, b) => b.baseFlow - a.baseFlow || (a.segmentId < b.segmentId ? -1 : 1))[0];
      if (!pick) return null;
      return { id, title, concept: "Redundancy means there is more than one route, so losing one road does not cut anyone off.",
        question: `${whole(pick.baseFlow)} vehicles per hour use road ${pick.label}. If it closes, what happens?`,
        setup: { network: "original", demand: 1, closed: [pick.segmentId] },
        context: [`Of the ${original.rows.length} roads, ${original.rows.filter((row) => row.kind === "absorbed" || row.kind === "unused").length} can be closed with almost no change to city travel time.`] };
    }
    case "the-bridge": {
      const original = originalSweep(); const bridge = original.rows.find((row) => row.roadClass === "bridge");
      if (!bridge) return null;
      const connected = original.rows.filter((row) => row.stranded === 0).length;
      return { id, title, concept: "A connector can look important because of what it crosses. Its real importance depends on how much traffic uses it and on the alternatives.",
        question: `Road ${bridge.label} is the city's bridge. If it closes, what happens?`,
        setup: { network: "original", demand: 1, closed: [bridge.segmentId] },
        context: [`${whole(bridge.baseFlow)} vehicles per hour use the bridge today, against ${whole(original.busiest?.baseFlow ?? 0)} on the busiest road. ${rankPhrase(bridge, connected, original.rows.length)}`] };
    }
    case "push-past-capacity": {
      const original = originalSweep();
      const pick = original.rows.filter((row) => row.newlyOverloaded.length > 0).sort((a, b) => b.worstNewLoad - a.worstNewLoad || (a.segmentId < b.segmentId ? -1 : 1))[0];
      if (!pick) return null;
      return { id, title, concept: "Capacity is how many vehicles a road can carry per hour before delays grow quickly.",
        question: `${whole(pick.baseFlow)} vehicles per hour use road ${pick.label}. If it closes, what happens to the roads around it?`,
        setup: { network: "original", demand: 1, closed: [pick.segmentId] },
        context: [`${original.rows.filter((row) => row.newlyOverloaded.length > 0).length} of the ${original.rows.length} single closures push at least one road over capacity.`] };
    }
    case "fewer-connections": {
      const original = originalSweep(); const reduced = sweepSingleClosures(networks.reduced.input);
      const pick = original.rows.filter((row) => row.stranded === 0)
        .map((row) => ({ row, other: reduced.byId.get(row.segmentId) }))
        .filter((pair): pair is { row: SweepRow; other: SweepRow } => !!pair.other && pair.other.stranded > 0)
        .sort((a, b) => b.other.stranded - a.other.stranded || (a.row.segmentId < b.row.segmentId ? -1 : 1))[0];
      if (!pick) return null;
      return { id, title, concept: "Resilience is how well a network keeps working when part of it fails. It depends on the design of the network, not only on its roads.",
        question: `In the original city, closing road ${pick.row.label} leaves every trip a route (${outcomeLabel(pick.row.outcome).toLowerCase()}). Now the same road closes in a hypothetical city with fewer north-south roads. What happens?`,
        setup: { network: "reduced", demand: 1, closed: [pick.row.segmentId] },
        reference: { network: "original", demand: 1, closed: [pick.row.segmentId], label: "Original city" },
        context: [`The hypothetical network drops ${networks.reduced.removed.length} of the city's ${networks.original.segments.length} roads. ${reduced.stranding.length} of its ${reduced.rows.length} single closures cut trips off; in the original city, ${original.stranding.length} of ${original.rows.length} do.`] };
    }
    case "rush-hour": {
      const original = originalSweep(); const heavy = sweepSingleClosures(networks.original.input, 2);
      const rush = heavy.worstConnected; if (!rush) return null;
      return { id, title, concept: "Congestion grows faster than traffic: a road near capacity slows sharply when a little more traffic arrives.",
        question: `Traffic is now twice its normal level. Road ${rush.label} closes. What happens?`,
        setup: { network: "original", demand: 2, closed: [rush.segmentId] },
        reference: { network: "original", demand: 1, closed: [rush.segmentId], label: "Normal traffic" },
        context: [`With double traffic, ${heavy.rows.filter((row) => row.newlyOverloaded.length > 0).length} of the ${heavy.rows.length} single closures push a road over capacity, against ${original.rows.filter((row) => row.newlyOverloaded.length > 0).length} at normal traffic.`] };
    }
  }
}

/** A completed run with everything the UI and the reveal read. */
export interface ExperimentRun { setup: Setup; result: ClosureResult; facts: ClosureFacts; explanation: Explanation; outcome: Outcome }

export function runSetup(city: ScenarioInput, setup: Setup): ExperimentRun {
  const input = buildNetworks(city)[setup.network].input;
  const result = runClosureExperiment(input, setup.closed, setup.demand);
  const facts = extractFacts(input, result.baseline, result.live, result.closed, setup.demand);
  return { setup, result, facts, explanation: explain(facts), outcome: classifyOutcome(facts) };
}

export interface Reveal { verdict: "match" | "differs"; predicted: Outcome; actual: Outcome; headline: string; lines: string[] }

const worse = (outcome: Outcome) => outcome === "slower" || outcome === "overload" || outcome === "stranded";

/** Why the prediction and the model can disagree, from the numbers of this run only. */
function gap(predicted: Outcome, run: ExperimentRun): string[] {
  const { facts } = run; const { indicators } = facts;
  const change = pct1(Math.abs(indicators.travelTime.changePercent));
  const top = facts.gainers[0];
  const lines: string[] = [];
  switch (run.outcome) {
    case "unchanged":
      if (worse(predicted)) lines.push(`You expected harm, but the ${whole(facts.displaced)} vehicles per hour that lost this road found routes with spare room${top ? `: road ${top.label} took the most extra traffic and still sits at ${Math.round(top.loadAfter * 100)}% of capacity` : ""}. Spare capacity on other routes is what absorbs a closure.`);
      else if (predicted === "faster") lines.push("City travel time did not improve. A closure rarely helps unless the closed road was itself overloaded.");
      else lines.push(facts.displaced < 1 ? "No modelled trip used this road, so nothing had to move." : `${whole(facts.displaced)} vehicles per hour did have to move. The change was tiny because other routes had room for them.`);
      break;
    case "slower":
      if (predicted === "unchanged" || predicted === "faster") lines.push(`The traffic did not disappear: ${whole(facts.displaced)} vehicles per hour moved to longer or busier routes, and city travel time rose ${change}%. Each extra vehicle slows the roads it joins.`);
      else lines.push(`No road crossed its capacity and nobody lost every route. The cost was spread across the network as a ${change}% rise in city travel time.`);
      break;
    case "faster":
      lines.push(`City travel time fell ${change}%. ${facts.closedWereOverloaded.length ? `The closed road was over capacity before, so closing it moved traffic onto roads with more room.` : facts.relieved.length ? `An overloaded road dropped below capacity as traffic spread out.` : "Traffic spread more evenly over the network."} In this model that can happen; it is not a recommendation to close roads.`);
      break;
    case "overload": {
      const road = facts.newlyOverloaded[0]!;
      lines.push(`Road ${road.label} went from ${Math.round(road.loadBefore * 100)}% to ${Math.round(road.loadAfter * 100)}% of its capacity. Once a road is past capacity, each extra vehicle adds much more delay.`);
      if (predicted === "stranded") lines.push("Nobody lost every route: alternatives existed, but they were pushed past what they were built for.");
      break;
    }
    case "stranded":
      lines.push(`${whole(indicators.stranded.live)} vehicles per hour (${Math.round(indicators.stranded.share * 100)}% of all trips) have no route left.`);
      for (const node of facts.isolated.slice(0, 2)) lines.push(node.roads === 1 ? `Intersection ${node.label} had only one road. That is a single point of failure.` : `Every road at intersection ${node.label} is closed.`);
      break;
  }
  return lines;
}

export function buildReveal(experiment: GuidedExperiment, prediction: Outcome, run: ExperimentRun, reference?: ExperimentRun): Reveal {
  const verdict = prediction === run.outcome ? "match" : "differs";
  const lines: string[] = [run.explanation.headline];
  if (verdict === "differs") lines.push(...gap(prediction, run));
  else lines.push("The model agrees with you. " + (gap(prediction, run)[0] ?? ""));
  lines.push(...experiment.context);
  if (reference && experiment.reference) {
    const a = reference.facts.indicators; const b = run.facts.indicators;
    lines.push(`${experiment.reference.label}: ${outcomeLabel(reference.outcome).toLowerCase()}, city travel time ${formatPercentChange(a.travelTime.changePercent)}, roads over capacity ${a.overloaded.baseline.length} → ${a.overloaded.live.length}, trips cut off ${a.stranded.live > 0 ? `${whole(a.stranded.live)} vehicles per hour` : "none"}. This run: ${outcomeLabel(run.outcome).toLowerCase()}, city travel time ${formatPercentChange(b.travelTime.changePercent)}, roads over capacity ${b.overloaded.baseline.length} → ${b.overloaded.live.length}, trips cut off ${b.stranded.live > 0 ? `${whole(b.stranded.live)} vehicles per hour` : "none"}.`);
  }
  const headline = verdict === "match" ? `You predicted "${outcomeLabel(prediction)}". That is what the model shows.` : `You predicted "${outcomeLabel(prediction)}". The model shows "${outcomeLabel(run.outcome)}".`;
  return { verdict, predicted: prediction, actual: run.outcome, headline, lines };
}

