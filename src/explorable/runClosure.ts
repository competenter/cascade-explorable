import { simulate } from "../engine";
import type { RunResult, ScenarioInput, ScenarioOverrides } from "../types";
import { arcsForClosed, canonicalClosed } from "./closures";

export interface ClosureResult {
  /** Closed segment ids, canonical order. */
  closed: string[];
  /** Traffic level: the engine's demandMultiplier (1 = the city's normal demand). */
  demand: number;
  /** Arc ids actually closed in the engine. */
  closedEdgeIds: string[];
  /** The engine's own undisturbed run from this same call: identical settings, no closures, no outage. */
  baseline: RunResult;
  /** The engine's run with the closures applied. */
  live: RunResult;
}

/** Cheap observable timing for the performance report. Not part of any result, so results stay deterministic. */
export const closureStats = { computes: 0, cacheHits: 0, lastComputeMs: 0, maxComputeMs: 0 };

const caches = new WeakMap<ScenarioInput, Map<string, ClosureResult>>();
const CACHE_LIMIT = 64;
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/**
 * Run the existing engine with road segments closed and no power outage.
 * Pure and deterministic: the closed set is canonicalised, the engine is called unchanged
 * (`simulate`; `demand` is its `demandMultiplier`), and `candidates: []` only skips the Eastbank repair options that this loop does not use.
 */
export function runClosureExperiment(input: ScenarioInput, closedSegmentIds: readonly string[], demand = 1): ClosureResult {
  if (!Number.isFinite(demand) || demand <= 0) throw new Error(`Traffic level must be a positive number, got ${demand}.`);
  const closed = canonicalClosed(closedSegmentIds);
  let cache = caches.get(input);
  if (!cache) { cache = new Map(); caches.set(input, cache); }
  const key = `${demand}#${closed.join("|")}`;
  const hit = cache.get(key);
  if (hit) { closureStats.cacheHits += 1; return hit; }
  const closedEdgeIds = arcsForClosed(input, closed);
  const scenario: ScenarioOverrides = {
    id: closed.length ? "ROAD-CLOSURE" : "NO-DISRUPTION",
    name: closed.length ? "Road closure" : "No disruption",
    description: "Player-selected road closure; no infrastructure outage.",
    rootOutageComponentIds: [],
    closedEdgeIds
  };
  const started = now();
  const result = simulate({ ...input, candidates: [] }, demand === 1 ? {} : { demandMultiplier: demand }, scenario);
  const elapsed = now() - started;
  closureStats.computes += 1; closureStats.lastComputeMs = elapsed; closureStats.maxComputeMs = Math.max(closureStats.maxComputeMs, elapsed);
  const value: ClosureResult = { closed, demand, closedEdgeIds, baseline: result.baseline, live: result.disrupted };
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, value);
  return value;
}
