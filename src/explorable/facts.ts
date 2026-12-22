import type { RunResult, ScenarioInput } from "../types";
import { listSegments, type Segment } from "./closures";
import { computeIndicators, roadLoads, SIGNIFICANT_FLOW_CHANGE, type Indicators } from "./indicators";
import { intersectionLabel, roadLabel } from "./names";

export interface RoadChange {
  segmentId: string;
  label: string;
  flowBefore: number;
  flowAfter: number;
  delta: number;
  /** Busier direction's flow / capacity, as a fraction (1 = at capacity). */
  loadBefore: number;
  loadAfter: number;
}

export interface ClosedRoadFact { segmentId: string; label: string; roadClass: Segment["roadClass"]; flowBefore: number }

/** Everything the explanation may say, extracted once from engine output. The text layer reads nothing else. */
export interface ClosureFacts {
  closed: ClosedRoadFact[];
  indicators: Indicators;
  /** Baseline vehicles/hour that used the closed roads and must now choose other routes. */
  displaced: number;
  newlyOverloaded: RoadChange[];
  /** Closed roads that were over capacity in the baseline: they leave the overloaded count only by being closed. */
  closedWereOverloaded: ClosedRoadFact[];
  /** Open roads that were over capacity in the baseline and are not any more. */
  relieved: RoadChange[];
  gainers: RoadChange[];
  losers: RoadChange[];
  /** Open roads whose flow changed by at least SIGNIFICANT_FLOW_CHANGE veh/h. */
  changedRoadCount: number;
  openRoadCount: number;
  strandedPairs: string[];
  /** Intersections whose every road is closed. `roads` is how many roads they had. Topology only, so it never contradicts the engine. */
  isolated: Array<{ nodeId: string; label: string; roads: number }>;
}

const byDeltaDesc = (a: RoadChange, b: RoadChange) => b.delta - a.delta || (a.segmentId < b.segmentId ? -1 : 1);

export function extractFacts(input: ScenarioInput, baseline: RunResult, live: RunResult, closedSegmentIds: readonly string[], trafficLevel = 1): ClosureFacts {
  const segments = listSegments(input);
  const closedSet = new Set(closedSegmentIds);
  const before = roadLoads(input, baseline); const after = roadLoads(input, live);
  const indicators = computeIndicators(input, baseline, live, trafficLevel);
  const changes: RoadChange[] = [];
  const closed: ClosedRoadFact[] = [];
  for (const segment of segments) {
    const b = before.get(segment.id)!; const a = after.get(segment.id)!;
    const label = roadLabel(segment.from, segment.to);
    if (closedSet.has(segment.id)) { closed.push({ segmentId: segment.id, label, roadClass: segment.roadClass, flowBefore: b.flow }); continue; }
    changes.push({ segmentId: segment.id, label, flowBefore: b.flow, flowAfter: a.flow, delta: a.flow - b.flow, loadBefore: b.load, loadAfter: a.load });
  }
  const degree = new Map<string, number>(); const openDegree = new Map<string, number>();
  for (const segment of segments) for (const end of [segment.from, segment.to]) {
    degree.set(end, (degree.get(end) ?? 0) + 1);
    if (!closedSet.has(segment.id)) openDegree.set(end, (openDegree.get(end) ?? 0) + 1);
  }
  const isolated = [...degree.entries()].filter(([node, roads]) => roads > 0 && (openDegree.get(node) ?? 0) === 0)
    .map(([nodeId, roads]) => ({ nodeId, label: intersectionLabel(nodeId), roads })).sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1));
  const baseOverloaded = new Set(indicators.overloaded.baseline);
  const significant = changes.filter((item) => Math.abs(item.delta) >= SIGNIFICANT_FLOW_CHANGE);
  return {
    closed,
    indicators,
    displaced: closed.reduce((sum, item) => sum + item.flowBefore, 0),
    closedWereOverloaded: closed.filter((item) => baseOverloaded.has(item.segmentId)),
    relieved: changes.filter((item) => baseOverloaded.has(item.segmentId) && !indicators.overloaded.live.includes(item.segmentId)),
    newlyOverloaded: changes.filter((item) => indicators.overloaded.live.includes(item.segmentId) && !baseOverloaded.has(item.segmentId)).sort((x, y) => y.loadAfter - x.loadAfter),
    gainers: significant.filter((item) => item.delta > 0).sort(byDeltaDesc).slice(0, 3),
    losers: significant.filter((item) => item.delta < 0).sort((x, y) => byDeltaDesc(y, x)).slice(0, 3),
    changedRoadCount: significant.length,
    openRoadCount: changes.length,
    isolated,
    strandedPairs: live.assignment.unservedDemand.filter((item) => item.vehiclesPerHour > 0).map((item) => item.demandPairId).sort()
  };
}
