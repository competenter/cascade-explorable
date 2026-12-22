import type { RoadEdge, ScenarioInput } from "../types";

/** One physical road: the pair of directed arcs the engine routes over. Players close roads, the engine closes arcs. */
export interface Segment {
  id: string;
  arcIds: string[];
  from: string;
  to: string;
  roadClass: "local" | "arterial" | "bridge";
}

export const segmentIdOf = (edge: RoadEdge): string => edge.segmentId ?? edge.id;

/** Canonical closed set: unique ids in stable code-point order, so any click order yields the same experiment. */
export const canonicalClosed = (ids: readonly string[]): string[] => [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export function listSegments(input: ScenarioInput): Segment[] {
  const bySegment = new Map<string, RoadEdge[]>();
  for (const edge of input.edges) {
    const id = segmentIdOf(edge);
    const arcs = bySegment.get(id);
    if (arcs) arcs.push(edge); else bySegment.set(id, [edge]);
  }
  return [...bySegment.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, arcs]) => {
      const sorted = [...arcs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const first = sorted[0]!;
      return { id, arcIds: sorted.map((arc) => arc.id), from: first.from, to: first.to, roadClass: first.roadClass ?? "local" };
    });
}

/** Arc ids to close for a set of segment ids. Throws on an unknown segment so a typo can never pass as "no effect". */
export function arcsForClosed(input: ScenarioInput, closedSegmentIds: readonly string[]): string[] {
  const segments = new Map(listSegments(input).map((segment) => [segment.id, segment]));
  const arcs: string[] = [];
  for (const id of canonicalClosed(closedSegmentIds)) {
    const segment = segments.get(id);
    if (!segment) throw new Error(`Unknown road segment '${id}'.`);
    arcs.push(...segment.arcIds);
  }
  return arcs.sort();
}
