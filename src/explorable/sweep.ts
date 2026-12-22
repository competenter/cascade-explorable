import type { ScenarioInput } from "../types";
import { listSegments, type Segment } from "./closures";
import { explain, type ExplanationKind } from "./explain";
import { extractFacts } from "./facts";
import { roadLoads } from "./indicators";
import { roadLabel } from "./names";
import { classifyOutcome, type Outcome } from "./outcome";
import { runClosureExperiment } from "./runClosure";

/** What a single closure did, summarised from the real engine run. Nothing here is typed in by hand. */
export interface SweepRow {
  segmentId: string;
  label: string;
  roadClass: Segment["roadClass"];
  /** Baseline vehicles per hour on the road (both directions). */
  baseFlow: number;
  /** Baseline busier-direction load (1 = capacity). */
  baseLoad: number;
  changePercent: number;
  overloadedBefore: number;
  overloadedAfter: number;
  newlyOverloaded: string[];
  /** Highest load reached by a road that was newly pushed over capacity (0 if none). */
  worstNewLoad: number;
  stranded: number;
  strandedShare: number;
  kind: ExplanationKind;
  outcome: Outcome;
  /** 1 = the closure with the largest rise in city travel time among closures that strand nobody; 0 for closures that strand trips. */
  harmRank: number;
}

export interface Sweep {
  demand: number;
  rows: SweepRow[];
  byId: Map<string, SweepRow>;
  /** Rows that strand trips, in road-id order. */
  stranding: SweepRow[];
  /** Highest baseline traffic; ties broken by id. */
  busiest: SweepRow | undefined;
  /** Worst closure that strands nobody. */
  worstConnected: SweepRow | undefined;
}

const cache = new WeakMap<ScenarioInput, Map<number, Sweep>>();
const byIdAsc = (a: { segmentId: string }, b: { segmentId: string }) => (a.segmentId < b.segmentId ? -1 : a.segmentId > b.segmentId ? 1 : 0);

/**
 * Close every road once, alone, with the unchanged engine, and summarise the outcome.
 * Deterministic and memoised per network and traffic level. Cost: one engine run per road (a few ms each).
 */
export function sweepSingleClosures(input: ScenarioInput, demand = 1): Sweep {
  let perInput = cache.get(input);
  if (!perInput) { perInput = new Map(); cache.set(input, perInput); }
  const hit = perInput.get(demand);
  if (hit) return hit;
  const rows: SweepRow[] = [];
  for (const segment of listSegments(input)) {
    const result = runClosureExperiment(input, [segment.id], demand);
    const facts = extractFacts(input, result.baseline, result.live, result.closed, demand);
    const { travelTime, overloaded, stranded } = facts.indicators;
    const base = roadLoads(input, result.baseline).get(segment.id)!;
    rows.push({
      segmentId: segment.id, label: roadLabel(segment.from, segment.to), roadClass: segment.roadClass,
      baseFlow: base.flow, baseLoad: base.load, changePercent: travelTime.changePercent,
      overloadedBefore: overloaded.baseline.length, overloadedAfter: overloaded.live.length,
      newlyOverloaded: facts.newlyOverloaded.map((item) => item.segmentId), worstNewLoad: facts.newlyOverloaded.reduce((m, item) => Math.max(m, item.loadAfter), 0),
      stranded: stranded.live, strandedShare: stranded.share, kind: explain(facts).kind, outcome: classifyOutcome(facts), harmRank: 0
    });
  }
  rows.sort(byIdAsc);
  const connected = rows.filter((row) => row.stranded === 0).sort((a, b) => b.changePercent - a.changePercent || byIdAsc(a, b));
  connected.forEach((row, index) => { row.harmRank = index + 1; });
  const busiest = [...rows].sort((a, b) => b.baseFlow - a.baseFlow || byIdAsc(a, b))[0];
  const sweep: Sweep = { demand, rows, byId: new Map(rows.map((row) => [row.segmentId, row])), stranding: rows.filter((row) => row.stranded > 0), busiest, worstConnected: connected[0] };
  perInput.set(demand, sweep);
  return sweep;
}

/** Counts per outcome kind, for the report and the tests. */
export function countKinds(sweep: Sweep): Record<ExplanationKind, number> {
  const counts: Record<ExplanationKind, number> = { none: 0, unused: 0, stranded: 0, overload: 0, absorbed: 0, rerouted: 0 };
  for (const row of sweep.rows) counts[row.kind] += 1;
  return counts;
}
