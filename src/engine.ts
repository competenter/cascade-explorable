import type {
  AccessZone, AssignmentResult, Candidate, CandidateResult, CausalTraceEvent, DemandPair,
  Perturbation, RoadEdge, RunResult, ScenarioComparison, ScenarioInput, ScenarioDefinition, ScenarioOverrides, SensitivityCase, SimulationResult,
  ZoneAccess
} from "./types";

const ALPHA = 0.15 as const;
const BETA = 4 as const;
const DIAGNOSTIC_THRESHOLD = 0.05 as const;
const EPSILON = 1e-9;

interface Path {
  nodes: string[];
  edgeIds: string[];
  minutes: number;
}

interface QueueEntry extends Path {
  nodeId: string;
}

function fail(message: string): never {
  throw new Error(`Invalid scenario: ${message}`);
}

function assertUnique(values: string[], label: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) fail(`duplicate ${label} ID '${value}'`);
    seen.add(value);
  }
}

function validate(input: ScenarioInput): void {
  if (!input.id.trim()) fail("scenario id must not be empty");
  if (!Number.isInteger(input.iterations) || input.iterations < 1) fail("iterations must be a positive integer");
  assertUnique(input.nodes.map((item) => item.id), "node");
  assertUnique(input.edges.map((item) => item.id), "edge");
  assertUnique(input.components.map((item) => item.id), "component");
  assertUnique(input.demandPairs.map((item) => item.id), "demand pair");
  assertUnique(input.zones.map((item) => item.id), "zone");
  assertUnique(input.facilities.map((item) => item.id), "facility");
  assertUnique(input.candidates.map((item) => item.id), "candidate");
  const nodes = new Set(input.nodes.map((item) => item.id));
  const components = new Map(input.components.map((item) => [item.id, item]));
  const edges = new Set(input.edges.map((item) => item.id));
  if (input.rootOutageComponentIds.length === 0) fail("at least one root outage component is required");
  assertUnique(input.rootOutageComponentIds, "root outage component");
  for (const rootId of input.rootOutageComponentIds) {
    const root = components.get(rootId);
    if (!root) fail(`unknown root outage component '${rootId}'`);
  }
  for (const component of input.components) {
    assertUnique(component.dependsOn, `dependency on component '${component.id}'`);
    for (const dependencyId of component.dependsOn) {
      if (!components.has(dependencyId)) fail(`component '${component.id}' depends on unknown '${dependencyId}'`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) fail(`dependency cycle includes '${id}'`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of components.get(id)?.dependsOn ?? []) visit(next);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of [...components.keys()].sort()) visit(id);
  for (const component of input.components) {
    if (component.dependencyMode !== undefined && component.dependencyMode !== "any" && component.dependencyMode !== "all") fail(`component '${component.id}' dependencyMode must be 'any' or 'all'`);
    if (component.capacityMultiplier !== undefined && (!Number.isFinite(component.capacityMultiplier) || component.capacityMultiplier <= 0 || component.capacityMultiplier > 1)) fail(`component '${component.id}' capacityMultiplier must be in (0, 1]`);
    if (component.capacityMultiplier !== undefined && component.dependsOn.length === 0) fail(`signal group '${component.id}' must depend on exactly one substation`);
  }
  for (const edge of input.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) fail(`edge '${edge.id}' references an unknown node`);
    if (edge.from === edge.to) fail(`edge '${edge.id}' must not be a self-loop`);
    if (!Number.isFinite(edge.freeFlowMinutes) || edge.freeFlowMinutes <= 0) fail(`edge '${edge.id}' freeFlowMinutes must be positive`);
    if (!Number.isFinite(edge.capacityPerHour) || edge.capacityPerHour < 0) fail(`edge '${edge.id}' capacityPerHour must be positive or zero for an unavailable road`);
    if (edge.signalGroupId && components.get(edge.signalGroupId)?.kind !== "signal_group") {
      fail(`edge '${edge.id}' references unknown signal group '${edge.signalGroupId}'`);
    }
    for (const effect of edge.capacityEffects ?? []) {
      if (!components.has(effect.componentId)) fail(`edge '${edge.id}' capacity effect references unknown component '${effect.componentId}'`);
      if (!Number.isFinite(effect.multiplierWhenFailed) || effect.multiplierWhenFailed <= 0 || effect.multiplierWhenFailed > 1) fail(`edge '${edge.id}' capacity effect for '${effect.componentId}' must be in (0, 1]`);
    }
  }
  for (const pair of input.demandPairs) {
    if (!nodes.has(pair.origin) || !nodes.has(pair.destination)) fail(`demand pair '${pair.id}' references an unknown node`);
    if (pair.origin === pair.destination) fail(`demand pair '${pair.id}' must have distinct endpoints`);
    if (!Number.isFinite(pair.vehiclesPerHour) || pair.vehiclesPerHour < 0) fail(`demand pair '${pair.id}' demand must be non-negative`);
  }
  if (input.zones.length === 0) fail("at least one access zone is required");
  if (input.facilities.length === 0) fail("at least one facility is required");
  for (const zone of input.zones) {
    if (!nodes.has(zone.nodeId)) fail(`zone '${zone.id}' references an unknown node`);
    if (!Number.isFinite(zone.population) || zone.population < 0) fail(`zone '${zone.id}' population must be non-negative`);
    if (!Number.isFinite(zone.targetMinutes) || zone.targetMinutes <= 0) fail(`zone '${zone.id}' targetMinutes must be positive`);
  }
  if (input.zones.reduce((total, zone) => total + zone.population, 0) <= 0) fail("total zone population must be positive");
  for (const facility of input.facilities) if (!nodes.has(facility.nodeId)) fail(`facility '${facility.id}' references an unknown node`);
  for (const candidate of input.candidates) {
    const restoredIds = candidate.restoresComponentIds ?? (candidate.restoresComponentId ? [candidate.restoresComponentId] : []);
    if (restoredIds.length === 0) fail(`candidate '${candidate.id}' must restore at least one component`);
    assertUnique(restoredIds, `restored component on candidate '${candidate.id}'`);
    for (const restoredId of restoredIds) {
      if (!components.has(restoredId)) fail(`candidate '${candidate.id}' restores unknown component '${restoredId}'`);
      if (input.rootOutageComponentIds.includes(restoredId)) fail(`candidate '${candidate.id}' cannot restore a root outage component '${restoredId}'`);
    }
    if (!Number.isFinite(candidate.cost) || candidate.cost < 0) fail(`candidate '${candidate.id}' cost must be non-negative`);
  }
  if (input.candidates.some((candidate) => candidate.cost !== input.candidates[0]?.cost)) fail("all candidate costs must be equal");
  if (edges.size !== input.edges.length) fail("edge IDs are inconsistent");
  const scenarioIds = new Set<string>();
  for (const scenario of input.scenarios ?? []) {
    if (!scenario.id.trim() || !scenario.name.trim()) fail("scenario IDs and names must not be empty");
    if (scenarioIds.has(scenario.id)) fail(`duplicate scenario ID '${scenario.id}'`);
    scenarioIds.add(scenario.id);
    assertUnique(scenario.rootOutageComponentIds, `root outage in scenario '${scenario.id}'`);
    assertUnique(scenario.closedEdgeIds, `closed edge in scenario '${scenario.id}'`);
    for (const rootId of scenario.rootOutageComponentIds) if (!components.has(rootId)) fail(`scenario '${scenario.id}' references unknown root component '${rootId}'`);
    for (const edgeId of scenario.closedEdgeIds) if (!edges.has(edgeId)) fail(`scenario '${scenario.id}' references unknown closed edge '${edgeId}'`);
  }
}

function compareStringArrays(left: string[], right: string[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? "";
    const b = right[index] ?? "";
    if (a !== b) return a < b ? -1 : 1;
  }
  return left.length - right.length;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function comparePaths(left: Path, right: Path): number {
  if (left.minutes !== right.minutes) return left.minutes - right.minutes;
  return compareStringArrays(left.nodes, right.nodes) || compareStringArrays(left.edgeIds, right.edgeIds);
}

function compareQueue(left: QueueEntry, right: QueueEntry): number {
  return comparePaths(left, right) || (left.nodeId < right.nodeId ? -1 : left.nodeId > right.nodeId ? 1 : 0);
}

class MinHeap {
  private readonly values: QueueEntry[] = [];
  get size(): number { return this.values.length; }
  push(value: QueueEntry): void {
    this.values.push(value);
    let index = this.values.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      const parentValue = this.values[parent];
      if (!parentValue || compareQueue(parentValue, value) <= 0) break;
      this.values[index] = parentValue;
      index = parent;
    }
    this.values[index] = value;
  }
  pop(): QueueEntry | undefined {
    const first = this.values[0];
    const last = this.values.pop();
    if (this.values.length > 0 && last) {
      let index = 0;
      while (true) {
        const left = 2 * index + 1;
        const right = left + 1;
        if (left >= this.values.length) break;
        let child = left;
        const rightValue = this.values[right];
        const leftValue = this.values[left];
        if (right < this.values.length && rightValue && leftValue && compareQueue(rightValue, leftValue) < 0) child = right;
        const childValue = this.values[child];
        if (!childValue || compareQueue(last, childValue) <= 0) break;
        this.values[index] = childValue;
        index = child;
      }
      this.values[index] = last;
    }
    return first;
  }
}

function shortestPath(
  nodes: string[],
  edges: RoadEdge[],
  costs: Map<string, number>,
  origin: string,
  destinations: Set<string>
): Path | null {
  const adjacency = new Map<string, RoadEdge[]>();
  for (const nodeId of nodes) adjacency.set(nodeId, []);
  for (const edge of [...edges].sort((a, b) => compareIds(a.id, b.id))) {
    const list = adjacency.get(edge.from);
    if (list) list.push(edge);
  }
  const heap = new MinHeap();
  const initial: QueueEntry = { nodeId: origin, nodes: [origin], edgeIds: [], minutes: 0 };
  heap.push(initial);
  const best = new Map<string, Path>([[origin, initial]]);
  while (heap.size > 0) {
    const current = heap.pop();
    if (!current) break;
    const known = best.get(current.nodeId);
    if (!known || comparePaths(current, known) !== 0) continue;
    if (destinations.has(current.nodeId)) return current;
    for (const edge of adjacency.get(current.nodeId) ?? []) {
      const cost = costs.get(edge.id);
      if (cost === undefined) continue;
      const next: QueueEntry = {
        nodeId: edge.to,
        nodes: [...current.nodes, edge.to],
        edgeIds: [...current.edgeIds, edge.id],
        minutes: current.minutes + cost
      };
      const old = best.get(edge.to);
      if (!old || comparePaths(next, old) < 0) {
        best.set(edge.to, next);
        heap.push(next);
      }
    }
  }
  return null;
}

function failureResolution(input: ScenarioInput, restoredComponentIds: Set<string>, rootIds: Set<string>): RunResult["failureTrace"] {
  const components = new Map(input.components.map((component) => [component.id, component]));
  const failed = new Map<string, RunResult["failureTrace"][number]>();
  const propagate = (id: string): boolean => {
    if (restoredComponentIds.has(id)) return false;
    if (failed.has(id)) return true;
    const component = components.get(id);
    if (!component) return false;
    if (rootIds.has(id)) {
      failed.set(id, { componentId: id, reason: "root_outage", dependsOnFailedComponentIds: [] });
      return true;
    }
    const failedDependencies = component.dependsOn.filter(propagate).sort(compareIds);
    const dependencyFailure = component.dependencyMode === "all"
      ? component.dependsOn.length > 0 && failedDependencies.length === component.dependsOn.length
      : failedDependencies.length > 0;
    if (dependencyFailure) {
      failed.set(id, { componentId: id, reason: "dependency", dependsOnFailedComponentIds: failedDependencies });
      return true;
    }
    return false;
  };
  for (const id of [...components.keys()].sort()) propagate(id);
  return [...failed.values()].sort((a, b) => compareIds(a.componentId, b.componentId));
}

function bprTime(edge: RoadEdge, flow: number, capacity: number): number {
  return edge.freeFlowMinutes * (1 + ALPHA * (flow / capacity) ** BETA);
}

function runAssignment(
  input: ScenarioInput,
  capacities: Map<string, number>,
  demandMultiplier: number
): AssignmentResult {
  const edges = [...input.edges].sort((a, b) => compareIds(a.id, b.id));
  const usableEdges = edges.filter((edge) => edge.enabled !== false && (capacities.get(edge.id) ?? 0) > 0);
  const pairs = [...input.demandPairs].sort((a, b) => compareIds(a.id, b.id));
  const nodes = input.nodes.map((node) => node.id).sort();
  let flows = new Map(edges.map((edge) => [edge.id, 0]));
  let routeFlows = new Map<string, number>();
  let lastDelta = new Map(flows);
  let latestUnserved = new Map<string, number>();

  for (let iteration = 1; iteration <= input.iterations; iteration += 1) {
    const costs = new Map<string, number>();
    for (const edge of usableEdges) costs.set(edge.id, bprTime(edge, flows.get(edge.id) ?? 0, capacities.get(edge.id) ?? edge.capacityPerHour));
    const auxiliary = new Map(edges.map((edge) => [edge.id, 0]));
    const auxiliaryRoutes = new Map<string, number>();
    latestUnserved = new Map();
    for (const pair of pairs) {
      const demand = pair.vehiclesPerHour * demandMultiplier;
      const path = shortestPath(nodes, usableEdges, costs, pair.origin, new Set([pair.destination]));
      if (!path) {
        latestUnserved.set(pair.id, demand);
        continue;
      }
      for (const edgeId of path.edgeIds) auxiliary.set(edgeId, (auxiliary.get(edgeId) ?? 0) + demand);
      const routeKey = `${pair.id}\u0000${path.edgeIds.join("\u0001")}`;
      auxiliaryRoutes.set(routeKey, (auxiliaryRoutes.get(routeKey) ?? 0) + demand);
    }
    const step = 1 / iteration;
    const updated = new Map<string, number>();
    for (const edge of usableEdges) {
      const previous = flows.get(edge.id) ?? 0;
      const next = previous + step * ((auxiliary.get(edge.id) ?? 0) - previous);
      updated.set(edge.id, next);
    }
    const routeKeys = new Set([...routeFlows.keys(), ...auxiliaryRoutes.keys()]);
    const updatedRoutes = new Map<string, number>();
    for (const key of routeKeys) {
      const next = (routeFlows.get(key) ?? 0) + step * ((auxiliaryRoutes.get(key) ?? 0) - (routeFlows.get(key) ?? 0));
      if (next > 1e-12) updatedRoutes.set(key, next);
    }
    lastDelta = new Map([...updated].map(([id, value]) => [id, Math.abs(value - (flows.get(id) ?? 0))]));
    flows = updated;
    routeFlows = updatedRoutes;
  }

  const iterationDiagnosticDetails = usableEdges.map((edge) => {
    const flowChange = lastDelta.get(edge.id) ?? 0;
    const denominatorCapacity = Math.max(capacities.get(edge.id) ?? edge.capacityPerHour, EPSILON);
    return { edgeId: edge.id, flowChange, denominatorCapacity, normalizedChange: flowChange / denominatorCapacity };
  });
  const diagnostic = iterationDiagnosticDetails.reduce((maximum, item) => Math.max(maximum, item.normalizedChange), 0);
  const travelTimes = usableEdges.map((edge) => ({
    edgeId: edge.id,
    minutes: bprTime(edge, flows.get(edge.id) ?? 0, capacities.get(edge.id) ?? edge.capacityPerHour)
  }));
  const routeOutput = [...routeFlows.entries()].map(([key, vehiclesPerHour]) => {
    const [demandPairId = "", edgePart = ""] = key.split("\u0000");
    return { demandPairId, edgeIds: edgePart ? edgePart.split("\u0001") : [], vehiclesPerHour };
  }).sort((a, b) => compareIds(a.demandPairId, b.demandPairId) || compareStringArrays(a.edgeIds, b.edgeIds));
  return {
    edgeFlows: edges.map((edge) => ({ edgeId: edge.id, vehiclesPerHour: flows.get(edge.id) ?? 0 })),
    routeFlows: routeOutput,
    unservedDemand: [...latestUnserved.entries()].sort(([a], [b]) => compareIds(a, b)).map(([demandPairId, vehiclesPerHour]) => ({ demandPairId, vehiclesPerHour, reason: "disconnected" as const })),
    travelTimes,
    iterationDiagnostic: diagnostic,
    iterationDiagnosticDetails,
    iterations: input.iterations
  };
}

function run(input: ScenarioInput, restored: Set<string>, perturbation: Perturbation, rootIds: Set<string>, closedEdgeIds: Set<string>): RunResult {
  const demandMultiplier = perturbation.demandMultiplier ?? 1;
  const capacityMultiplier = perturbation.capacityMultiplier ?? 1;
  if (!Number.isFinite(demandMultiplier) || demandMultiplier < 0) fail("demand multiplier must be non-negative");
  if (!Number.isFinite(capacityMultiplier) || capacityMultiplier <= 0) fail("capacity multiplier must be positive");
  const failureTrace = failureResolution(input, restored, rootIds);
  const failed = failureTrace.map((item) => item.componentId);
  const failedSet = new Set(failed);
  const componentMap = new Map(input.components.map((component) => [component.id, component]));
  const capacities = new Map<string, number>();
  const capacityTrace: RunResult["capacityTrace"] = [];
  for (const edge of input.edges) {
    const effects = [
      ...(edge.signalGroupId ? [{ componentId: edge.signalGroupId, multiplierWhenFailed: componentMap.get(edge.signalGroupId)?.capacityMultiplier ?? 1 }] : []),
      ...(edge.capacityEffects ?? [])
    ].sort((a, b) => compareIds(a.componentId, b.componentId));
    assertUnique(effects.map((effect) => effect.componentId), `capacity effect on edge '${edge.id}'`);
    const failedEffects = effects.filter((effect) => failedSet.has(effect.componentId));
    const outageMultiplier = failedEffects.reduce((multiplier, effect) => multiplier * effect.multiplierWhenFailed, 1);
    const closedByScenario = closedEdgeIds.has(edge.id);
    const disabled = edge.enabled === false || edge.capacityPerHour === 0 || closedByScenario;
    const capacity = disabled ? 0 : edge.capacityPerHour * capacityMultiplier * outageMultiplier;
    if (!Number.isFinite(capacity) || (!disabled && capacity <= 0)) fail(`effective capacity for edge '${edge.id}' is not positive`);
    capacities.set(edge.id, capacity);
    capacityTrace.push({
      edgeId: edge.id,
      baseCapacity: edge.capacityPerHour,
      scenarioMultiplier: capacityMultiplier,
      dependencyMultiplier: outageMultiplier,
      dependencyComponentId: failedEffects[0]?.componentId ?? null,
      dependencyComponentIds: failedEffects.map((effect) => effect.componentId),
      closedByScenario,
      disabled,
      effectiveCapacity: capacity
    });
  }
  const assignment = runAssignment(input, capacities, demandMultiplier);
  const timeMap = new Map(assignment.travelTimes.map((item) => [item.edgeId, item.minutes]));
  const facilities = [...input.facilities].sort((a, b) => compareIds(a.id, b.id));
  const accessZones: ZoneAccess[] = [...input.zones].sort((a, b) => compareIds(a.id, b.id)).map((zone) => {
    const path = shortestPath(input.nodes.map((node) => node.id).sort(), input.edges.filter((edge) => edge.enabled !== false && !closedEdgeIds.has(edge.id)), timeMap, zone.nodeId, new Set(input.facilities.map((facility) => facility.nodeId)));
    const facilityId = path ? facilities.find((facility) => facility.nodeId === path.nodes[path.nodes.length - 1])?.id ?? null : null;
    return {
      zoneId: zone.id,
      population: zone.population,
      targetMinutes: zone.targetMinutes,
      minutes: path?.minutes ?? null,
      facilityId,
      pathEdgeIds: path?.edgeIds ?? [],
      breach: path === null || path.minutes > zone.targetMinutes
    };
  });
  const totalPopulation = input.zones.reduce((sum, zone) => sum + zone.population, 0);
  const unreachablePopulation = accessZones.filter((zone) => zone.minutes === null).reduce((sum, zone) => sum + zone.population, 0);
  const accessPenalty = accessZones.filter((zone) => zone.minutes !== null).reduce((sum, zone) => sum + zone.population * Math.max(0, (zone.minutes ?? 0) - zone.targetMinutes), 0);
  return {
    failedComponents: failed,
    failureTrace,
    closedEdgeIds: [...closedEdgeIds].sort(compareIds),
    effectiveCapacities: [...capacities.entries()].sort(([a], [b]) => compareIds(a, b)).map(([edgeId, vehiclesPerHour]) => ({ edgeId, vehiclesPerHour })),
    capacityTrace: capacityTrace.sort((a, b) => compareIds(a.edgeId, b.edgeId)),
    assignment,
    zoneAccess: accessZones,
    unreachablePopulation,
    unreachablePopulationShare: unreachablePopulation / totalPopulation,
    accessPenalty
  };
}

function targetCountMet(run: RunResult): number {
  return run.zoneAccess.filter((zone) => !zone.breach).length;
}

function outcomeImproves(candidate: RunResult, disrupted: RunResult): boolean {
  const candidateTargets = targetCountMet(candidate);
  const disruptedTargets = targetCountMet(disrupted);
  return candidateTargets > disruptedTargets
    || (candidateTargets === disruptedTargets && candidate.unreachablePopulationShare < disrupted.unreachablePopulationShare)
    || (candidateTargets === disruptedTargets && candidate.unreachablePopulationShare === disrupted.unreachablePopulationShare && candidate.accessPenalty < disrupted.accessPenalty);
}

function scoreCompare(left: CandidateResult, right: CandidateResult): number {
  return Number(right.feasible) - Number(left.feasible)
    || right.targetCountMet - left.targetCountMet
    || left.run.unreachablePopulationShare - right.run.unreachablePopulationShare
    || left.run.accessPenalty - right.run.accessPenalty
    || compareIds(left.candidateId, right.candidateId);
}

function topologicalComponents(input: ScenarioInput): string[] {
  const components = new Map(input.components.map((component) => [component.id, component]));
  const visited = new Set<string>();
  const ordered: string[] = [];
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    for (const dependencyId of [...(components.get(id)?.dependsOn ?? [])].sort(compareIds)) visit(dependencyId);
    ordered.push(id);
  };
  for (const id of [...components.keys()].sort(compareIds)) visit(id);
  return ordered;
}

function causalTrace(
  input: ScenarioInput,
  scenarioId: string,
  before: RunResult,
  after: RunResult,
  rootIds: string[],
  intervention?: { candidateId: string; restoresComponentIds: string[]; feasible: boolean; prerequisitesSatisfied: boolean; reason: string }
): CausalTraceEvent[] {
  if (!intervention && rootIds.length === 0 && after.closedEdgeIds.length === 0) return [];
  const events: CausalTraceEvent[] = [];
  const eventByComponent = new Map<string, string>();
  const eventByClosedEdge = new Map<string, string>();
  const capacityEventIds: string[] = [];
  const routeEventIds: string[] = [];
  const push = <T extends Omit<CausalTraceEvent, "id" | "sequence" | "scenarioId">>(event: T): T & { id: string; sequence: number; scenarioId: string } => {
    const id = `trace-${scenarioId}-${String(events.length + 1).padStart(3, "0")}`;
    const value = { ...event, id, sequence: events.length + 1, scenarioId } as T & { id: string; sequence: number; scenarioId: string };
    events.push(value as CausalTraceEvent);
    return value;
  };
  if (intervention) {
    push({
      kind: "intervention", subjectId: intervention.candidateId, before: "not applied", after: intervention.feasible ? "applied" : "not applicable", causeEventIds: [],
      evidence: { restoresComponentIds: [...intervention.restoresComponentIds].sort(compareIds), feasible: intervention.feasible, prerequisitesSatisfied: intervention.prerequisitesSatisfied, reason: intervention.reason }
    });
  } else {
    for (const componentId of [...rootIds].sort(compareIds)) {
      const event = push({ kind: "root_failure", subjectId: componentId, before: "available", after: "failed", causeEventIds: [], evidence: { reason: "scenario_root" } });
      eventByComponent.set(componentId, event.id);
    }
    for (const edgeId of [...after.closedEdgeIds].sort(compareIds)) {
      const event = push({ kind: "road_closure", subjectId: edgeId, before: "open", after: "closed", causeEventIds: [], evidence: { reason: "scenario_closure" } });
      eventByClosedEdge.set(edgeId, event.id);
    }
  }

  const beforeFailed = new Set(before.failedComponents);
  const afterFailed = new Set(after.failedComponents);
  const componentsById = new Map(input.components.map((component) => [component.id, component]));
  for (const componentId of topologicalComponents(input)) {
    const component = componentsById.get(componentId);
    if (!component || component.dependsOn.length === 0 || (!intervention && rootIds.includes(componentId))) continue;
    const failedDependencies = component.dependsOn.filter((id) => afterFailed.has(id)).sort(compareIds);
    const rule = component.dependencyMode ?? "any";
    const activated = rule === "all" ? failedDependencies.length === component.dependsOn.length : failedDependencies.length > 0;
    const changed = beforeFailed.has(componentId) !== afterFailed.has(componentId);
    if (!intervention && rootIds.length === 0 && !changed) continue;
    const causeEventIds = failedDependencies.map((id) => eventByComponent.get(id)).filter((id): id is string => Boolean(id));
    if (intervention && changed) {
      const actionId = events[0]?.id;
      if (actionId) causeEventIds.push(actionId);
    }
    const event = push({
      kind: "dependency_evaluation", subjectId: componentId,
      before: beforeFailed.has(componentId) ? "failed" : "available", after: afterFailed.has(componentId) ? "failed" : "available",
      causeEventIds: [...new Set(causeEventIds)],
      evidence: { dependencyMode: rule, dependencyIds: [...component.dependsOn].sort(compareIds), failedDependencyIds: failedDependencies, failureConditionMet: activated, interventionOverride: intervention?.restoresComponentIds.includes(componentId) ?? false }
    });
    if (afterFailed.has(componentId)) eventByComponent.set(componentId, event.id);
  }

  const beforeCaps = new Map(before.capacityTrace.map((item) => [item.edgeId, item]));
  const afterCaps = new Map(after.capacityTrace.map((item) => [item.edgeId, item]));
  for (const edgeId of [...afterCaps.keys()].sort(compareIds)) {
    const old = beforeCaps.get(edgeId);
    const next = afterCaps.get(edgeId);
    if (!old || !next || old.effectiveCapacity === next.effectiveCapacity) continue;
    const causeEventIds = next.dependencyComponentIds.map((id) => eventByComponent.get(id)).filter((id): id is string => Boolean(id));
    const closureEventId = eventByClosedEdge.get(edgeId);
    if (closureEventId) causeEventIds.push(closureEventId);
    if (intervention && events[0]?.id) causeEventIds.push(events[0].id);
    const event = push({
      kind: "capacity_change", subjectId: edgeId, before: old.effectiveCapacity, after: next.effectiveCapacity,
      causeEventIds: [...new Set(causeEventIds)], evidence: { effectComponentIds: next.dependencyComponentIds, scenarioClosed: next.closedByScenario, unit: "vehicles/hour" }
    });
    capacityEventIds.push(event.id);
  }

  const groupRoutes = (run: RunResult) => {
    const grouped = new Map<string, RunResult["assignment"]["routeFlows"]>();
    for (const route of run.assignment.routeFlows) grouped.set(route.demandPairId, [...(grouped.get(route.demandPairId) ?? []), route]);
    return grouped;
  };
  const beforeRoutes = groupRoutes(before);
  const afterRoutes = groupRoutes(after);
  for (const demandPairId of [...new Set([...beforeRoutes.keys(), ...afterRoutes.keys()])].sort(compareIds)) {
    const old = beforeRoutes.get(demandPairId) ?? [];
    const next = afterRoutes.get(demandPairId) ?? [];
    if (JSON.stringify(old) === JSON.stringify(next)) continue;
    const event = push({ kind: "route_change", subjectId: demandPairId, before: old, after: next, causeEventIds: [...capacityEventIds], evidence: { unit: "vehicles/hour" } });
    routeEventIds.push(event.id);
  }

  const beforeZones = new Map(before.zoneAccess.map((zone) => [zone.zoneId, zone]));
  const afterZones = new Map(after.zoneAccess.map((zone) => [zone.zoneId, zone]));
  for (const zoneId of [...afterZones.keys()].sort(compareIds)) {
    const old = beforeZones.get(zoneId);
    const next = afterZones.get(zoneId);
    if (!old || !next) continue;
    const changed = old.minutes !== next.minutes || old.facilityId !== next.facilityId || JSON.stringify(old.pathEdgeIds) !== JSON.stringify(next.pathEdgeIds);
    const accessEventIds: string[] = [];
    if (changed) {
      const event = push({ kind: "access_change", subjectId: zoneId, before: old.minutes, after: next.minutes, causeEventIds: routeEventIds.length ? [...routeEventIds] : [...capacityEventIds], evidence: { targetMinutes: next.targetMinutes, beforePathEdgeIds: old.pathEdgeIds, afterPathEdgeIds: next.pathEdgeIds, beforeFacilityId: old.facilityId, afterFacilityId: next.facilityId, unit: "minutes" } });
      accessEventIds.push(event.id);
    }
    push({ kind: "target_evaluation", subjectId: zoneId, before: old.breach ? "missed" : "met", after: next.breach ? "missed" : "met", causeEventIds: accessEventIds.length ? accessEventIds : [...routeEventIds, ...capacityEventIds], evidence: { targetMinutes: next.targetMinutes, newlyBreached: !old.breach && next.breach, preexistingBreach: old.breach && next.breach, unit: "minutes" } });
  }
  return events;
}

export function simulate(input: ScenarioInput, perturbation: Perturbation = {}, scenarioOverride?: ScenarioOverrides): SimulationResult {
  validate(input);
  const selectedScenario: ScenarioDefinition = scenarioOverride ?? input.scenarios?.[0] ?? {
    id: input.id,
    name: input.id,
    description: "Configured root outage scenario",
    rootOutageComponentIds: input.rootOutageComponentIds,
    closedEdgeIds: []
  };
  const activeScenario: ScenarioDefinition = {
    ...selectedScenario,
    rootOutageComponentIds: [...selectedScenario.rootOutageComponentIds].sort(compareIds),
    closedEdgeIds: [...selectedScenario.closedEdgeIds].sort(compareIds)
  };
  assertUnique(activeScenario.rootOutageComponentIds, `root outage in scenario '${activeScenario.id}'`);
  assertUnique(activeScenario.closedEdgeIds, `closed edge in scenario '${activeScenario.id}'`);
  const knownComponents = new Set(input.components.map((component) => component.id));
  const knownEdges = new Set(input.edges.map((edge) => edge.id));
  for (const id of activeScenario.rootOutageComponentIds) if (!knownComponents.has(id)) fail(`scenario '${activeScenario.id}' references unknown root component '${id}'`);
  for (const id of activeScenario.closedEdgeIds) if (!knownEdges.has(id)) fail(`scenario '${activeScenario.id}' references unknown closed edge '${id}'`);
  const rootIds = new Set(activeScenario.rootOutageComponentIds);
  const closedEdgeIds = new Set(activeScenario.closedEdgeIds);
  for (const candidate of input.candidates) {
    const restores = candidate.restoresComponentIds ?? (candidate.restoresComponentId ? [candidate.restoresComponentId] : []);
    if (restores.some((id) => rootIds.has(id))) fail(`candidate '${candidate.id}' cannot restore a root outage component`);
  }
  const trueBaseline = run(input, new Set(), perturbation, new Set(), new Set());
  const trueDisrupted = run(input, new Set(), perturbation, rootIds, closedEdgeIds);
  const candidateResults = input.candidates.map((candidate) => {
    const restoresComponentIds = [...(candidate.restoresComponentIds ?? (candidate.restoresComponentId ? [candidate.restoresComponentId] : []))].sort(compareIds);
    const prerequisiteComponentIds: string[] = [];
    const prerequisitesSatisfied = true;
    const feasible = prerequisitesSatisfied && restoresComponentIds.some((id) => trueDisrupted.failedComponents.includes(id));
    const candidateRun = feasible
      ? run(input, new Set(restoresComponentIds), perturbation, rootIds, closedEdgeIds)
      : trueDisrupted;
    const improvesOutcome = feasible && outcomeImproves(candidateRun, trueDisrupted);
    const met = targetCountMet(candidateRun);
    const resolutionStatus: CandidateResult["resolutionStatus"] = met === candidateRun.zoneAccess.length
      ? "all_targets_met"
      : improvesOutcome ? "partial_improvement" : "no_improvement";
    const infeasibleReason = feasible ? null : !prerequisitesSatisfied
      ? "Declared prerequisites are not satisfied."
      : "Candidate does not restore an asset affected by this scenario.";
    return {
      candidateId: candidate.id,
      restoresComponentIds,
      cost: candidate.cost,
      prerequisiteComponentIds,
      prerequisitesSatisfied,
      feasible,
      infeasibleReason,
      targetCountMet: met,
      targetCount: candidateRun.zoneAccess.length,
      improvesOutcome,
      resolutionStatus,
      run: candidateRun,
      causalTrace: causalTrace(input, activeScenario.id, trueDisrupted, candidateRun, [], { candidateId: candidate.id, restoresComponentIds, feasible, prerequisitesSatisfied, reason: infeasibleReason ?? (improvesOutcome ? "Improves the target-first outcome objective." : "Applicable, but does not improve the target-first outcome objective.") })
    };
  }).sort(scoreCompare);
  const newlyBreachedZones = input.zones.flatMap((zone) => {
    const before = trueBaseline.zoneAccess.find((item) => item.zoneId === zone.id);
    const after = trueDisrupted.zoneAccess.find((item) => item.zoneId === zone.id);
    return before?.minutes !== null && before?.minutes !== undefined && before.minutes <= zone.targetMinutes
      && (after?.minutes === null || (after?.minutes !== undefined && after.minutes > zone.targetMinutes))
      ? [{ zoneId: zone.id, baselineMinutes: before.minutes, scenarioMinutes: after?.minutes ?? null, targetMinutes: zone.targetMinutes }]
      : [];
  }).sort((a, b) => compareIds(a.zoneId, b.zoneId));
  const dependencyTransition = trueDisrupted.failureTrace.some((item) => item.reason === "dependency");
  const dependencyCapacityEffect = trueDisrupted.capacityTrace.some((item) => item.dependencyComponentIds.length > 0 && item.dependencyMultiplier < 1);
  const cascadeStatus: SimulationResult["cascadeStatus"] = rootIds.size === 0 && closedEdgeIds.size === 0
    ? "no_disruption"
    : rootIds.size === 0 && closedEdgeIds.size > 0
    ? "transport_only"
    : rootIds.size > 0 && dependencyTransition && dependencyCapacityEffect && newlyBreachedZones.length > 0
      ? "functional_cascade"
      : rootIds.size > 0 && (dependencyTransition || dependencyCapacityEffect)
        ? "propagation_without_threshold"
        : "root_failure_only";
  // Keep serialization fully deterministic; deep copies avoid sharing mutable objects.
  return {
    scenarioId: input.id,
    activeScenario,
    model: { alpha: ALPHA, beta: BETA, iterations: input.iterations, diagnosticThreshold: DIAGNOSTIC_THRESHOLD, epsilon: EPSILON },
    baseline: trueBaseline,
    disrupted: trueDisrupted,
    newlyBreachedZones,
    cascadeStatus,
    causalTrace: causalTrace(input, activeScenario.id, trueBaseline, trueDisrupted, activeScenario.rootOutageComponentIds),
    candidates: candidateResults,
    selectedCandidateId: candidateResults.find((candidate) => candidate.feasible && candidate.improvesOutcome)?.candidateId ?? ""
  };
}

/** Run each declared scenario independently from the immutable input; array order cannot inherit prior state. */
export function compareScenarios(input: ScenarioInput, perturbation: Perturbation = {}): ScenarioComparison {
  validate(input);
  const definitions = [...(input.scenarios ?? [])].sort((a, b) => compareIds(a.id, b.id));
  if (definitions.length === 0) {
    const result = simulate(input, perturbation);
    return { baseline: result.baseline, scenarios: [result] };
  }
  const scenarios = definitions.map((scenario) => simulate(input, perturbation, scenario));
  return { baseline: scenarios[0]?.baseline ?? run(input, new Set(), perturbation, new Set(), new Set()), scenarios };
}

/** The nine fixed design points are named scenarios, not a probability distribution. */
export function runSensitivitySweep(input: ScenarioInput, scenarioId?: string): SensitivityCase[] {
  validate(input);
  const selected = scenarioId ? input.scenarios?.find((item) => item.id === scenarioId) : undefined;
  if (scenarioId && !selected) fail(`unknown sensitivity scenario '${scenarioId}'`);
  const scenario = selected ?? input.scenarios?.[0];
  return [0.9, 1, 1.1].flatMap((demandMultiplier) => [0.9, 1, 1.1].map((capacityMultiplier) => ({
    demandMultiplier,
    capacityMultiplier,
    result: simulate(input, { demandMultiplier, capacityMultiplier }, scenario)
  })));
}

export function summarize(input: ScenarioInput, result: SimulationResult): Record<string, unknown> {
  return {
    scenarioId: result.scenarioId,
    model: result.model,
    baseline: {
      routeFlows: result.baseline.assignment.routeFlows,
      edgeFlows: result.baseline.assignment.edgeFlows,
      zoneAccess: result.baseline.zoneAccess,
      unreachablePopulationShare: result.baseline.unreachablePopulationShare,
      accessPenalty: result.baseline.accessPenalty
    },
    disruption: {
      failedComponents: result.disrupted.failedComponents,
      failureTrace: result.disrupted.failureTrace,
      capacityTrace: result.disrupted.capacityTrace,
      routeFlows: result.disrupted.assignment.routeFlows,
      edgeFlows: result.disrupted.assignment.edgeFlows,
      unservedDemand: result.disrupted.assignment.unservedDemand,
      iterationDiagnostic: result.disrupted.assignment.iterationDiagnostic,
      iterationDiagnosticDetails: result.disrupted.assignment.iterationDiagnosticDetails,
      zoneAccess: result.disrupted.zoneAccess,
      unreachablePopulationShare: result.disrupted.unreachablePopulationShare,
      accessPenalty: result.disrupted.accessPenalty
    },
    newlyBreachedZones: result.newlyBreachedZones,
    candidates: result.candidates.map((candidate) => ({
      candidateId: candidate.candidateId,
      cost: candidate.cost,
      feasible: candidate.feasible,
      restoresComponentIds: candidate.restoresComponentIds,
      targetCountMet: candidate.targetCountMet,
      targetCount: candidate.targetCount,
      improvesOutcome: candidate.improvesOutcome,
      resolutionStatus: candidate.resolutionStatus,
      unreachablePopulationShare: candidate.run.unreachablePopulationShare,
      accessPenalty: candidate.run.accessPenalty,
      zoneAccess: candidate.run.zoneAccess,
      routeFlows: candidate.run.assignment.routeFlows,
      edgeFlows: candidate.run.assignment.edgeFlows
    })),
    selectedCandidateId: result.selectedCandidateId,
    activeScenario: result.activeScenario,
    cascadeStatus: result.cascadeStatus,
    causalTrace: result.causalTrace,
    gateStatus: {
      accessBreach: result.newlyBreachedZones.length > 0,
      candidateImprovement: result.candidates.some((item) => item.run.unreachablePopulationShare < result.disrupted.unreachablePopulationShare
        || (item.run.unreachablePopulationShare === result.disrupted.unreachablePopulationShare && item.run.accessPenalty < result.disrupted.accessPenalty)),
      iteration30Diagnostic: result.disrupted.assignment.iterationDiagnostic,
      diagnosticPass: result.disrupted.assignment.iterationDiagnostic <= DIAGNOSTIC_THRESHOLD,
      routeFlowChanged: JSON.stringify(result.baseline.assignment.routeFlows) !== JSON.stringify(result.disrupted.assignment.routeFlows)
    },
    inputCounts: { nodes: input.nodes.length, edges: input.edges.length, demandPairs: input.demandPairs.length, zones: input.zones.length, facilities: input.facilities.length, candidates: input.candidates.length }
  };
}
