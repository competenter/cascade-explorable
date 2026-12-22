import { formatPercentChange } from "./indicators";
import type { ClosureFacts } from "./facts";

export type ExplanationKind = "none" | "unused" | "stranded" | "overload" | "absorbed" | "rerouted";

export interface Explanation { kind: ExplanationKind; headline: string; details: string[]; caveat: string }

export const CAVEAT = "A fictional city and a simplified traffic model: an illustration, not a forecast.";
const MINUS = "−";
const whole = (value: number) => Math.round(value).toLocaleString("en");
const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;
const rounded = (value: number) => Math.round(value * 10) / 10;

function trend(changePercent: number): string {
  const r = rounded(changePercent);
  if (!Number.isFinite(changePercent)) return "rose from zero";
  if (r === 0) return "did not change";
  return `${r > 0 ? "rose" : "fell"} ${Math.abs(r).toFixed(1)}%`;
}
const roadsPhrase = (roads: Array<{ label: string }>) => {
  const names = roads.map((road) => road.label);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};
const closedPhrase = (facts: ClosureFacts) => facts.closed.length === 1 ? `road ${facts.closed[0]!.label}` : `${facts.closed.length} roads (${facts.closed.map((item) => item.label).join(", ")})`;

/**
 * Deterministic, rule-based explanation. First matching rule wins; every number is read from `facts`
 * (itself computed from engine output). No randomness, no network.
 */
export function explain(facts: ClosureFacts): Explanation {
  const { indicators } = facts;
  const change = indicators.travelTime.changePercent;
  const details: string[] = [];
  const subject = facts.closed.length ? closedPhrase(facts) : "";
  const idle = facts.closed.length > 0 && facts.closed.every((item) => item.flowBefore < 1);
  const fewer = indicators.overloaded.live.length < indicators.overloaded.baseline.length;

  if (facts.closed.length === 0) {
    return { kind: "none", headline: "No road is closed. Select a road and close it to see where its traffic goes.", details: [], caveat: CAVEAT };
  }
  if (idle) {
    details.push("In this model, drivers already prefer cheaper routes, so a road like this sits idle. That unused capacity is a reserve that the network can fall back on.");
    return { kind: "unused", headline: facts.closed.length === 1 ? `No modelled trip used ${subject}, so closing it changes nothing.` : `None of the ${facts.closed.length} closed roads carried modelled traffic, so closing them changes nothing.`, details, caveat: CAVEAT };
  }
  const cutOff = indicators.stranded.live > 0;
  details.push(cutOff
    ? `${whole(facts.displaced)} vehicles per hour used ${facts.closed.length === 1 ? "this road" : "these roads"} before. Trips with no other way to their destination were cut off, not rerouted.`
    : `${whole(facts.displaced)} vehicles per hour used ${facts.closed.length === 1 ? "this road" : "these roads"} before and had to choose other routes.`);
  if (facts.closed.length > 1) details.push(`The closures overlap, so the results are for all ${facts.closed.length} closed roads together.`);

  let kind: ExplanationKind; let headline: string;
  if (indicators.stranded.live > 0) {
    kind = "stranded";
    headline = `Closing ${subject} left ${whole(indicators.stranded.live)} vehicles per hour with no route to their destination.`;
    details.push(`That is ${pct(indicators.stranded.share)} of all modelled trips. When every alternative is also cut, redundancy has run out.`);
    if (change < 0) details.push(`City travel time ${trend(change)} only because the stranded trips no longer travel at all. That is not an improvement: those vehicles are not being served.`);
    for (const node of facts.isolated) details.push(node.roads === 1
      ? `Intersection ${node.label} was joined to the rest of the city by just one road. With that road closed, nothing can reach it: a single point of failure.`
      : `All ${node.roads} roads at intersection ${node.label} are closed, so nothing can reach it.`);
  } else if (facts.newlyOverloaded.length > 0) {
    kind = "overload";
    const top = facts.newlyOverloaded[0]!;
    headline = `Closing ${subject} pushed road ${top.label} over its capacity (${pct(top.loadBefore)} → ${pct(top.loadAfter)}); city travel time ${trend(change)}.`;
    if (facts.newlyOverloaded.length > 1) details.push(`${facts.newlyOverloaded.length} roads are newly over capacity: ${roadsPhrase(facts.newlyOverloaded)}.`);
  } else if (Math.abs(change) < 0.5) {
    kind = "absorbed";
    headline = `Traffic found other routes. City travel time ${trend(change)}.`;
  } else {
    kind = "rerouted";
    headline = facts.gainers.length ? `Traffic from ${subject} moved mainly onto ${roadsPhrase(facts.gainers)}; city travel time ${trend(change)}.` : `City travel time ${trend(change)}.`;
  }

  details.push("Drivers switch to the cheapest remaining route. As a road fills, each extra vehicle adds more delay, so the busiest alternatives slow down most.");
  if (facts.gainers.length) details.push(`Roads gaining the most traffic: ${facts.gainers.map((item) => `${item.label} (+${whole(item.delta)} vehicles per hour, ${pct(item.loadBefore)} → ${pct(item.loadAfter)} of capacity)`).join("; ")}.`);
  if (facts.losers.length) details.push(`Roads losing the most traffic: ${facts.losers.map((item) => `${item.label} (${MINUS}${whole(Math.abs(item.delta))} vehicles per hour)`).join("; ")}.`);
  const steady = facts.openRoadCount - facts.changedRoadCount;
  details.push(`${steady} of the ${facts.openRoadCount} remaining roads kept almost the same traffic (within 5 vehicles per hour of before).`);
  if (fewer) {
    const parts: string[] = [];
    if (facts.closedWereOverloaded.length) parts.push(`${roadsPhrase(facts.closedWereOverloaded)} ${facts.closedWereOverloaded.length === 1 ? "was" : "were"} over capacity before and no longer count${facts.closedWereOverloaded.length === 1 ? "s" : ""} because ${facts.closedWereOverloaded.length === 1 ? "it is" : "they are"} closed`);
    if (facts.relieved.length) parts.push(`${roadsPhrase(facts.relieved)} dropped below capacity as traffic moved away`);
    const lead = `Fewer roads are over capacity (${indicators.overloaded.baseline.length} → ${indicators.overloaded.live.length})${change > 0.05 ? `, yet city travel time rose ${Math.abs(rounded(change)).toFixed(1)}%` : ""}.`;
    details.push(`${lead} ${parts.length ? `${parts.join("; ")}. ` : ""}${cutOff ? "The cut-off trips no longer travel at all; the rest of the traffic moved to other routes." : "Traffic did not disappear; it moved to other routes."}`);
  }
  if (change < -0.05 && !cutOff) details.push("City travel time fell. In this model, closing one road can spread traffic more evenly across the network; that is a property of the model, not advice to close roads.");
  if (kind === "absorbed") details.push("The network absorbed this closure because comfortable alternative routes were available. That is what redundancy means.");
  return { kind, headline, details, caveat: CAVEAT };
}
