import type { ScenarioInput } from "../types";
import { listSegments, type Segment } from "./closures";

/**
 * Two networks that share the same intersections, trips, capacities and engine:
 *  - "original": Harbor Loop exactly as authored (24 intersections, 38 roads).
 *  - "reduced":  a hypothetical teaching variant with some north-south roads removed.
 * The reduced network is derived from the verified Stage 1 sensitivity variant
 * ("keep vertical roads in columns 0, 2 and 4 only"). It is never presented as the real city.
 */
export type NetworkId = "original" | "reduced";

/** Columns (0 = leftmost) whose north-south roads are kept in the hypothetical network. */
export const KEPT_VERTICAL_COLUMNS: readonly number[] = [0, 2, 4];

export interface Network {
  id: NetworkId;
  label: string;
  /** True for any network that is not the authored city. The UI must label these. */
  hypothetical: boolean;
  input: ScenarioInput;
  segments: Segment[];
  /** Roads present in the original city but missing here (empty for the original). */
  removed: Segment[];
}

const VERTICAL = /^SEG-V-(\d+)-(\d+)$/;

/** Is this road kept in the hypothetical network? Horizontal roads and kept-column verticals stay. */
export function keptInReduced(segmentId: string): boolean {
  const match = VERTICAL.exec(segmentId);
  return !match || KEPT_VERTICAL_COLUMNS.includes(Number(match[2]));
}

const cache = new WeakMap<ScenarioInput, Record<NetworkId, Network>>();

/** Pure and memoised per city object, so each network keeps one stable `input` (and one result cache). */
export function buildNetworks(city: ScenarioInput): Record<NetworkId, Network> {
  const hit = cache.get(city);
  if (hit) return hit;
  const all = listSegments(city);
  const reducedInput: ScenarioInput = { ...city, id: `${city.id}-reduced-redundancy`, edges: city.edges.filter((edge) => keptInReduced(edge.segmentId ?? edge.id)) };
  const built: Record<NetworkId, Network> = {
    original: { id: "original", label: "Original city", hypothetical: false, input: city, segments: all, removed: [] },
    reduced: { id: "reduced", label: "Hypothetical: fewer connections", hypothetical: true, input: reducedInput, segments: listSegments(reducedInput), removed: all.filter((segment) => !keptInReduced(segment.id)) }
  };
  cache.set(city, built);
  return built;
}

export const networkIds: readonly NetworkId[] = ["original", "reduced"];

/** Which of these road ids exist in the network? Closures only transfer between networks for roads that exist in both. */
export function splitByExistence(network: Network, segmentIds: readonly string[]): { present: string[]; absent: string[] } {
  const ids = new Set(network.segments.map((segment) => segment.id));
  return { present: segmentIds.filter((id) => ids.has(id)), absent: segmentIds.filter((id) => !ids.has(id)) };
}
