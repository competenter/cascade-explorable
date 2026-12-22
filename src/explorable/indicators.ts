import type { RunResult, ScenarioInput } from "../types";
import { listSegments, segmentIdOf } from "./closures";

/** Strictly over capacity, with a hair of tolerance so floating-point noise at exactly 100% never counts. */
export const OVERLOAD_THRESHOLD = 1 + 1e-9;
/** Smaller changes than this (veh/h on a road) are treated as "unchanged" in lists and explanations. */
export const SIGNIFICANT_FLOW_CHANGE = 5;

const flowMap = (run: RunResult) => new Map(run.assignment.edgeFlows.map((item) => [item.edgeId, item.vehiclesPerHour]));
const capMap = (run: RunResult) => new Map(run.effectiveCapacities.map((item) => [item.edgeId, item.vehiclesPerHour]));
const timeMap = (run: RunResult) => new Map(run.assignment.travelTimes.map((item) => [item.edgeId, item.minutes]));

/** Indicator 1: total vehicle-minutes of travel per hour, summed over arcs: Σ x_a · t_a(x_a) from the engine's own BPR times. */
export function cityTravelTime(run: RunResult): number {
  const times = timeMap(run);
  let total = 0;
  for (const [edgeId, flow] of flowMap(run)) {
    if (flow <= 0) continue;
    const minutes = times.get(edgeId);
    if (minutes !== undefined && Number.isFinite(minutes)) total += flow * minutes;
  }
  return total;
}

export interface RoadLoad { segmentId: string; flow: number; capacity: number; load: number; flowByArc: Record<string, number> }

/** Per physical road: summed flow, the busier direction's flow/capacity, and per-arc flow. Closed arcs have no capacity and load 0. */
export function roadLoads(input: ScenarioInput, run: RunResult): Map<string, RoadLoad> {
  const flows = flowMap(run); const caps = capMap(run);
  const loads = new Map<string, RoadLoad>();
  for (const segment of listSegments(input)) {
    let flow = 0; let load = 0; let capacity = 0; const flowByArc: Record<string, number> = {};
    for (const arcId of segment.arcIds) {
      const arcFlow = flows.get(arcId) ?? 0; const arcCap = caps.get(arcId) ?? 0;
      flowByArc[arcId] = arcFlow; flow += arcFlow; capacity = Math.max(capacity, arcCap);
      if (arcCap > 0) load = Math.max(load, arcFlow / arcCap);
      else if (arcFlow > 0) load = Number.POSITIVE_INFINITY;
    }
    loads.set(segment.id, { segmentId: segment.id, flow, capacity, load, flowByArc });
  }
  return loads;
}

/** Indicator 2: ids of open roads where at least one direction carries more than its capacity. */
export function overloadedRoads(input: ScenarioInput, run: RunResult): string[] {
  const closed = new Set(run.closedEdgeIds.map((id) => id));
  const segmentOf = new Map(input.edges.map((edge) => [edge.id, segmentIdOf(edge)]));
  const result = new Set<string>();
  const flows = flowMap(run); const caps = capMap(run);
  for (const [edgeId, flow] of flows) {
    if (closed.has(edgeId)) continue;
    const cap = caps.get(edgeId) ?? 0;
    if (cap > 0 && flow / cap > OVERLOAD_THRESHOLD) result.add(segmentOf.get(edgeId) ?? edgeId);
  }
  return [...result].sort();
}

/** Indicator 3: vehicles per hour whose origin cannot reach their destination (the engine's `unservedDemand`). */
export function strandedTrips(run: RunResult): number {
  return run.assignment.unservedDemand.reduce((sum, item) => sum + item.vehiclesPerHour, 0);
}

export const totalDemand = (input: ScenarioInput): number => input.demandPairs.reduce((sum, pair) => sum + pair.vehiclesPerHour, 0);

/** Percentage change relative to a positive baseline; 0 when the baseline is 0 and the value is 0 (never NaN or Infinity). */
export function percentChange(before: number, after: number): number {
  if (before === 0) return after === 0 ? 0 : Number.POSITIVE_INFINITY;
  return ((after - before) / before) * 100;
}

export interface Indicators {
  travelTime: { baseline: number; live: number; changePercent: number };
  overloaded: { baseline: string[]; live: string[] };
  stranded: { baseline: number; live: number; share: number };
}

/** `trafficLevel` is the engine demandMultiplier used for both runs, so shares are of the demand actually simulated. */
export function computeIndicators(input: ScenarioInput, baseline: RunResult, live: RunResult, trafficLevel = 1): Indicators {
  const demand = totalDemand(input) * trafficLevel;
  const tBase = cityTravelTime(baseline); const tLive = cityTravelTime(live);
  const strandedLive = strandedTrips(live);
  return {
    travelTime: { baseline: tBase, live: tLive, changePercent: percentChange(tBase, tLive) },
    overloaded: { baseline: overloadedRoads(input, baseline), live: overloadedRoads(input, live) },
    stranded: { baseline: strandedTrips(baseline), live: strandedLive, share: demand > 0 ? strandedLive / demand : 0 }
  };
}

/** Signed one-decimal percentage with a true minus sign; changes that round to zero read "no change". */
export function formatPercentChange(value: number): string {
  if (!Number.isFinite(value)) return "new traffic";
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "no change";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(1)}%`;
}
