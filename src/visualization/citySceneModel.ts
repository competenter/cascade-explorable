import type { CausalTraceEvent, Component, RoadEdge, RunResult, ScenarioInput, SimulationResult, ZoneAccess } from "../types";

export interface DisplayPoint { x: number; y: number }
export interface ScenePoint { x: number; y: number; z: number }
export type SceneRoadState = "normal" | "reduced" | "partial" | "closed" | "unavailable";
export type SceneAssetState = "available" | "failed" | "restored" | "breached" | "within_target";

export interface SceneRoad {
  id: string;
  selectionId: string;
  arcIds: string[];
  from: string;
  to: string;
  fromPoint: ScenePoint;
  toPoint: ScenePoint;
  roadClass: NonNullable<RoadEdge["roadClass"]>;
  state: SceneRoadState;
  effectiveCapacities: Array<{ edgeId: string; vehiclesPerHour: number | null }>;
  baselineCapacities: Array<{ edgeId: string; vehiclesPerHour: number }>;
  directionalFlows: Array<{ edgeId: string; from: string; to: string; vehiclesPerHour: number }>;
  baselineDirectionalFlows: Array<{ edgeId: string; from: string; to: string; vehiclesPerHour: number }>;
  flowVehiclesPerHour: number;
  baselineFlowVehiclesPerHour: number;
  routeFlows: RunResult["assignment"]["routeFlows"];
  baselineRouteFlows: RunResult["assignment"]["routeFlows"];
  routeChanged: boolean;
  traceEventIds: string[];
}

export interface SceneNode { id: string; position: ScenePoint; selected: boolean }
export interface SceneComponent { id: string; kind: Component["kind"]; position: ScenePoint | null; state: "available" | "failed" | "restored"; dependsOn: string[]; traceEventIds: string[] }
export interface SceneFacility { id: string; nodeId: string; position: ScenePoint; traceEventIds: string[] }
export interface SceneZone extends ZoneAccess {
  position: ScenePoint;
  state: "breached" | "within_target";
  baselineMinutes: number | null;
  baselineBreach: boolean;
  disruptedMinutes: number | null;
  disruptedBreach: boolean;
  comparison: "baseline → active scenario" | "disruption → selected mitigation";
  deltaMinutes: number | null;
  change: "newly_breached" | "worsened_existing_breach" | "worsened" | "improved" | "resolved" | "preexisting" | "residual_breach" | "unchanged";
  traceEventIds: string[];
}

export interface CitySceneModel {
  contractVersion: 1;
  coordinateNote: "Synthetic local render units · not geography or metres";
  nodes: SceneNode[];
  roads: SceneRoad[];
  components: SceneComponent[];
  facilities: SceneFacility[];
  zones: SceneZone[];
  routeEdgeIds: string[];
  changedRouteEdgeIds: string[];
  causalTrace: CausalTraceEvent[];
  scenarioId: string;
  selectedCandidateId: string;
  counts: { intersections: number; physicalRoads: number; directedArcs: number; components: number; facilities: number; zones: number };
}

/** Runtime guard for the renderer boundary: only canonical engine IDs and result values may cross it. */
export function validateCitySceneModel(input: ScenarioInput, simulation: SimulationResult, active: RunResult, view: "baseline" | "outage" | "mitigated", selectedCandidateId: string, model: CitySceneModel): CitySceneModel {
  const fail = (message: string): never => { throw new Error(`Invalid CASCADE city-scene contract: ${message}`); };
  const sameSet = (actual: string[], expected: string[]) => actual.length === expected.length && [...actual].sort().every((id, i) => id === [...expected].sort()[i]);
  if (model.contractVersion !== 1) fail("unsupported contract version");
  if (model.scenarioId !== simulation.activeScenario.id) fail("scenario ID does not match engine result");
  if (!sameSet(model.nodes.map((item) => item.id), input.nodes.map((item) => item.id))) fail("node IDs do not match canonical input");
  if (!sameSet(model.components.map((item) => item.id), input.components.map((item) => item.id))) fail("component IDs do not match canonical input");
  if (!sameSet(model.roads.flatMap((road) => road.arcIds), input.edges.map((item) => item.id))) fail("directed road arc IDs do not match canonical input");
  if (!sameSet(model.facilities.map((item) => item.id), input.facilities.map((item) => item.id))) fail("facility IDs do not match canonical input");
  if (!sameSet(model.zones.map((item) => item.zoneId), active.zoneAccess.map((item) => item.zoneId))) fail("zones do not match engine access result");
  const expectedRoutes = [...new Set(active.assignment.routeFlows.flatMap((route) => route.edgeIds))].sort();
  if (!sameSet(model.routeEdgeIds, expectedRoutes)) fail("route edges do not match engine assignments");
  for (const zone of model.zones) {
    const source = active.zoneAccess.find((item) => item.zoneId === zone.zoneId);
    if (!source || source.minutes !== zone.minutes || source.breach !== zone.breach || source.population !== zone.population || source.facilityId !== zone.facilityId) fail(`zone ${zone.zoneId} contains non-engine values`);
  }
  for (const road of model.roads) for (const flow of road.directionalFlows) {
    const source = active.assignment.edgeFlows.find((item) => item.edgeId === flow.edgeId);
    if (flow.vehiclesPerHour !== (source?.vehiclesPerHour ?? 0)) fail(`edge flow ${flow.edgeId} differs from engine assignment`);
    const capacitySource = active.capacityTrace.find((item) => item.edgeId === flow.edgeId);
    const mappedCapacity = road.effectiveCapacities.find((item) => item.edgeId === flow.edgeId);
    if ((mappedCapacity?.vehiclesPerHour ?? null) !== (capacitySource?.effectiveCapacity ?? null)) fail(`effective capacity ${flow.edgeId} differs from engine trace`);
  }
  const expectedTrace = view === "mitigated" ? simulation.candidates.find((candidate) => candidate.candidateId === selectedCandidateId)?.causalTrace ?? [] : simulation.causalTrace;
  if (JSON.stringify(model.causalTrace) !== JSON.stringify(expectedTrace)) fail("causal trace differs from engine trace");
  return model;
}

export const displayToScene = (point: DisplayPoint): ScenePoint => ({
  x: (point.x - 410) * 0.055,
  y: 0,
  z: (point.y - 280) * 0.055
});

const sumFlow = (run: RunResult, edgeIds: Set<string>) => run.assignment.edgeFlows
  .filter((item) => edgeIds.has(item.edgeId))
  .reduce((sum, item) => sum + item.vehiclesPerHour, 0);

const routeSignature = (routes: RunResult["assignment"]["routeFlows"], demandPairId: string) => JSON.stringify(
  routes.filter((route) => route.demandPairId === demandPairId)
    .map((route) => ({ edgeIds: route.edgeIds, vehiclesPerHour: Math.round(route.vehiclesPerHour * 1e6) / 1e6 }))
    .sort((a, b) => a.edgeIds.join("|").localeCompare(b.edgeIds.join("|")))
);

function changedRouteEdges(baseline: RunResult, active: RunResult, input: ScenarioInput): Set<string> {
  const changed = new Set<string>();
  for (const pair of input.demandPairs) {
    if (routeSignature(baseline.assignment.routeFlows, pair.id) === routeSignature(active.assignment.routeFlows, pair.id)) continue;
    for (const route of [...baseline.assignment.routeFlows, ...active.assignment.routeFlows]) {
      if (route.demandPairId === pair.id) route.edgeIds.forEach((id) => changed.add(id));
    }
  }
  return changed;
}

function capacity(run: RunResult, edgeId: string) {
  return run.capacityTrace.find((item) => item.edgeId === edgeId)?.effectiveCapacity;
}

function roadState(arcs: RoadEdge[], baseline: RunResult, active: RunResult): SceneRoadState {
  const values = arcs.map((arc) => capacity(active, arc.id));
  if (values.some((value) => value === undefined)) return "unavailable";
  const zeroCount = values.filter((value) => (value ?? 0) <= 0).length;
  if (zeroCount === values.length) return "closed";
  if (zeroCount > 0) return "partial";
  return arcs.some((arc) => (capacity(active, arc.id) ?? 0) < (capacity(baseline, arc.id) ?? arc.capacityPerHour) - 1e-9) ? "reduced" : "normal";
}

function featureTraceIds(trace: CausalTraceEvent[], subjectIds: Set<string>) {
  return trace.filter((event) => subjectIds.has(event.subjectId)).map((event) => event.id);
}

/** Pure renderer adapter. This projection cannot mutate inputs or calculate simulation outcomes. */
export function createCitySceneModel(
  input: ScenarioInput,
  positions: Record<string, DisplayPoint>,
  componentPositions: Record<string, DisplayPoint>,
  simulation: SimulationResult,
  active: RunResult,
  view: "baseline" | "outage" | "mitigated",
  selectedCandidateId = ""
): CitySceneModel {
  const nodePositions = new Map(input.nodes.flatMap((node) => {
    const position = positions[node.id];
    return position ? [[node.id, displayToScene(position)] as const] : [];
  }));
  const arcsByRoad = new Map<string, RoadEdge[]>();
  for (const edge of input.edges) {
    const roadId = edge.segmentId ?? edge.id;
    const group = arcsByRoad.get(roadId) ?? [];
    group.push(edge);
    arcsByRoad.set(roadId, group);
  }
  const changed = changedRouteEdges(simulation.baseline, active, input);
  const trace = view === "mitigated"
    ? (simulation.candidates.find((candidate) => candidate.candidateId === selectedCandidateId)?.causalTrace ?? [])
    : simulation.causalTrace;

  const roads: SceneRoad[] = [];
  for (const [id, group] of arcsByRoad) {
    const arcs = [...group].sort((a, b) => a.id.localeCompare(b.id));
    const representative = arcs[0];
    if (!representative) continue;
    const fromPoint = nodePositions.get(representative.from);
    const toPoint = nodePositions.get(representative.to);
    if (!fromPoint || !toPoint) continue;
    const arcIds = arcs.map((arc) => arc.id);
    const arcSet = new Set(arcIds);
    const routeFlows = active.assignment.routeFlows.filter((route) => route.edgeIds.some((edgeId) => arcSet.has(edgeId)));
    const baselineRouteFlows = simulation.baseline.assignment.routeFlows.filter((route) => route.edgeIds.some((edgeId) => arcSet.has(edgeId)));
    roads.push({
      id,
      selectionId: representative.id,
      arcIds,
      from: representative.from,
      to: representative.to,
      fromPoint,
      toPoint,
      roadClass: representative.roadClass ?? "local",
      state: roadState(arcs, simulation.baseline, active),
      effectiveCapacities: arcs.map((arc) => ({ edgeId: arc.id, vehiclesPerHour: capacity(active, arc.id) ?? null })),
      baselineCapacities: arcs.map((arc) => ({ edgeId: arc.id, vehiclesPerHour: capacity(simulation.baseline, arc.id) ?? arc.capacityPerHour })),
      directionalFlows: arcs.map((arc) => ({ edgeId: arc.id, from: arc.from, to: arc.to, vehiclesPerHour: active.assignment.edgeFlows.find((item) => item.edgeId === arc.id)?.vehiclesPerHour ?? 0 })),
      baselineDirectionalFlows: arcs.map((arc) => ({ edgeId: arc.id, from: arc.from, to: arc.to, vehiclesPerHour: simulation.baseline.assignment.edgeFlows.find((item) => item.edgeId === arc.id)?.vehiclesPerHour ?? 0 })),
      flowVehiclesPerHour: sumFlow(active, arcSet),
      baselineFlowVehiclesPerHour: sumFlow(simulation.baseline, arcSet),
      routeFlows,
      baselineRouteFlows,
      routeChanged: arcIds.some((edgeId) => changed.has(edgeId)),
      traceEventIds: featureTraceIds(trace, arcSet)
    });
  }

  const components: SceneComponent[] = input.components.map((component) => {
    const failed = active.failedComponents.includes(component.id);
    const restored = !failed && simulation.disrupted.failedComponents.includes(component.id) && view === "mitigated";
    const point = componentPositions[component.id];
    return {
      id: component.id,
      kind: component.kind,
      position: point ? displayToScene(point) : null,
      state: failed ? "failed" : restored ? "restored" : "available",
      dependsOn: [...component.dependsOn],
      traceEventIds: featureTraceIds(trace, new Set([component.id]))
    };
  });
  const facilities: SceneFacility[] = input.facilities.flatMap((facility) => {
    const position = nodePositions.get(facility.nodeId);
    return position ? [{ id: facility.id, nodeId: facility.nodeId, position, traceEventIds: [] }] : [];
  });
  const zones: SceneZone[] = active.zoneAccess.flatMap((zone) => {
    const inputZone = input.zones.find((item) => item.id === zone.zoneId);
    const position = inputZone ? nodePositions.get(inputZone.nodeId) : undefined;
    const before = simulation.baseline.zoneAccess.find((item) => item.zoneId === zone.zoneId);
    const disrupted = simulation.disrupted.zoneAccess.find((item) => item.zoneId === zone.zoneId);
    const beforeMinutes = before?.minutes ?? null;
    const reference = view === "mitigated" ? disrupted : before;
    const referenceMinutes = reference?.minutes ?? null;
    const deltaMinutes = referenceMinutes === null || zone.minutes === null ? null : zone.minutes - referenceMinutes;
    const change: SceneZone["change"] = view === "mitigated"
      ? reference?.breach && !zone.breach ? "resolved"
        : reference?.breach && zone.breach ? "residual_breach"
          : !reference?.breach && zone.breach ? "newly_breached"
            : deltaMinutes !== null && deltaMinutes > 1e-9 ? "worsened"
              : deltaMinutes !== null && deltaMinutes < -1e-9 ? "improved" : "unchanged"
      : !before?.breach && zone.breach ? "newly_breached"
        : before?.breach && zone.breach ? deltaMinutes !== null && deltaMinutes > 1e-9 ? "worsened_existing_breach" : "preexisting"
          : before?.breach && !zone.breach ? "resolved"
            : deltaMinutes !== null && deltaMinutes > 1e-9 ? "worsened"
              : deltaMinutes !== null && deltaMinutes < -1e-9 ? "improved" : "unchanged";
    return position ? [{ ...zone, position, state: zone.breach ? "breached" : "within_target", baselineMinutes: beforeMinutes, baselineBreach: before?.breach ?? false, disruptedMinutes: disrupted?.minutes ?? null, disruptedBreach: disrupted?.breach ?? false, comparison: view === "mitigated" ? "disruption → selected mitigation" : "baseline → active scenario", deltaMinutes, change, traceEventIds: featureTraceIds(trace, new Set([zone.zoneId])) }] : [];
  });
  return validateCitySceneModel(input, simulation, active, view, selectedCandidateId, {
    contractVersion: 1,
    coordinateNote: "Synthetic local render units · not geography or metres",
    nodes: input.nodes.flatMap((node) => { const position = nodePositions.get(node.id); return position ? [{ id: node.id, position, selected: false }] : []; }),
    roads: roads.sort((a, b) => a.id.localeCompare(b.id)),
    components,
    facilities,
    zones,
    routeEdgeIds: [...new Set(active.assignment.routeFlows.flatMap((route) => route.edgeIds))].sort(),
    changedRouteEdgeIds: [...changed].sort(),
    causalTrace: trace,
    scenarioId: simulation.activeScenario.id,
    selectedCandidateId: view === "mitigated" ? selectedCandidateId : "",
    counts: { intersections: input.nodes.length, physicalRoads: roads.length, directedArcs: input.edges.length, components: input.components.length, facilities: input.facilities.length, zones: input.zones.length }
  });
}
