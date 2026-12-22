export type ComponentKind = "substation" | "signal_group" | "infrastructure_asset";

export interface Component {
  id: string;
  kind: ComponentKind;
  dependsOn: string[];
  /** A dependent component fails when any required dependency (default) or all dependencies fail. */
  dependencyMode?: "any" | "all";
  /** Kept for the Stage 1 fixture; new data should use explicit capacityEffects on road arcs. */
  capacityMultiplier?: number;
}

export interface CapacityEffect {
  componentId: string;
  multiplierWhenFailed: number;
}

export interface RoadNode {
  id: string;
}

export interface RoadEdge {
  id: string;
  /** Stable ID shared by directed arcs representing the same fictional road segment. */
  segmentId?: string;
  roadClass?: "local" | "arterial" | "bridge";
  from: string;
  to: string;
  freeFlowMinutes: number;
  capacityPerHour: number;
  /** Legacy Stage 1 single-controller shorthand. */
  signalGroupId?: string;
  /** Multiple declared dependencies combine multiplicatively, in stable component-ID order. */
  capacityEffects?: CapacityEffect[];
  enabled?: boolean;
}

export interface DemandPair {
  id: string;
  origin: string;
  destination: string;
  vehiclesPerHour: number;
}

export interface AccessZone {
  id: string;
  nodeId: string;
  population: number;
  targetMinutes: number;
}

export interface Facility {
  id: string;
  nodeId: string;
}

export interface Candidate {
  id: string;
  restoresComponentId?: string;
  restoresComponentIds?: string[];
  cost: number;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  description: string;
  rootOutageComponentIds: string[];
  closedEdgeIds: string[];
}

export interface ScenarioInput {
  id: string;
  rootOutageComponentIds: string[];
  nodes: RoadNode[];
  edges: RoadEdge[];
  components: Component[];
  demandPairs: DemandPair[];
  zones: AccessZone[];
  facilities: Facility[];
  candidates: Candidate[];
  iterations: number;
  /** Optional named disruptions. The Stage 1 default remains rootOutageComponentIds. */
  scenarios?: ScenarioDefinition[];
}

export interface Perturbation {
  demandMultiplier?: number;
  capacityMultiplier?: number;
}

export interface RouteFlow {
  demandPairId: string;
  edgeIds: string[];
  vehiclesPerHour: number;
}

export interface ZoneAccess {
  zoneId: string;
  population: number;
  targetMinutes: number;
  minutes: number | null;
  facilityId: string | null;
  pathEdgeIds: string[];
  breach: boolean;
}

export interface AssignmentResult {
  edgeFlows: Array<{ edgeId: string; vehiclesPerHour: number }>;
  routeFlows: RouteFlow[];
  unservedDemand: Array<{ demandPairId: string; vehiclesPerHour: number; reason: "disconnected" }>;
  travelTimes: Array<{ edgeId: string; minutes: number }>;
  iterationDiagnostic: number;
  iterationDiagnosticDetails: Array<{ edgeId: string; flowChange: number; denominatorCapacity: number; normalizedChange: number }>;
  iterations: number;
}

export interface RunResult {
  failedComponents: string[];
  failureTrace: Array<{ componentId: string; reason: "root_outage" | "dependency"; dependsOnFailedComponentIds: string[] }>;
  closedEdgeIds: string[];
  effectiveCapacities: Array<{ edgeId: string; vehiclesPerHour: number }>;
  capacityTrace: Array<{ edgeId: string; baseCapacity: number; scenarioMultiplier: number; dependencyMultiplier: number; dependencyComponentId: string | null; dependencyComponentIds: string[]; closedByScenario: boolean; disabled: boolean; effectiveCapacity: number }>;
  assignment: AssignmentResult;
  zoneAccess: ZoneAccess[];
  unreachablePopulation: number;
  unreachablePopulationShare: number;
  accessPenalty: number;
}

export interface CandidateResult {
  candidateId: string;
  restoresComponentIds: string[];
  cost: number;
  prerequisiteComponentIds: string[];
  prerequisitesSatisfied: boolean;
  feasible: boolean;
  infeasibleReason: string | null;
  targetCountMet: number;
  targetCount: number;
  improvesOutcome: boolean;
  resolutionStatus: "all_targets_met" | "partial_improvement" | "no_improvement";
  run: RunResult;
  causalTrace: CausalTraceEvent[];
}

export type CausalTraceEvent =
  | { id: string; sequence: number; scenarioId: string; kind: "root_failure"; subjectId: string; before: "available"; after: "failed"; causeEventIds: string[]; evidence: { reason: "scenario_root" } }
  | { id: string; sequence: number; scenarioId: string; kind: "road_closure"; subjectId: string; before: "open"; after: "closed"; causeEventIds: string[]; evidence: { reason: "scenario_closure" } }
  | { id: string; sequence: number; scenarioId: string; kind: "dependency_evaluation"; subjectId: string; before: "available" | "failed"; after: "available" | "failed"; causeEventIds: string[]; evidence: { dependencyMode: "any" | "all"; dependencyIds: string[]; failedDependencyIds: string[]; failureConditionMet: boolean; interventionOverride: boolean } }
  | { id: string; sequence: number; scenarioId: string; kind: "capacity_change"; subjectId: string; before: number; after: number; causeEventIds: string[]; evidence: { effectComponentIds: string[]; scenarioClosed: boolean; unit: "vehicles/hour" } }
  | { id: string; sequence: number; scenarioId: string; kind: "route_change"; subjectId: string; before: RouteFlow[]; after: RouteFlow[]; causeEventIds: string[]; evidence: { unit: "vehicles/hour" } }
  | { id: string; sequence: number; scenarioId: string; kind: "access_change"; subjectId: string; before: number | null; after: number | null; causeEventIds: string[]; evidence: { targetMinutes: number; beforePathEdgeIds: string[]; afterPathEdgeIds: string[]; beforeFacilityId: string | null; afterFacilityId: string | null; unit: "minutes" } }
  | { id: string; sequence: number; scenarioId: string; kind: "target_evaluation"; subjectId: string; before: "met" | "missed"; after: "met" | "missed"; causeEventIds: string[]; evidence: { targetMinutes: number; newlyBreached: boolean; preexistingBreach: boolean; unit: "minutes" } }
  | { id: string; sequence: number; scenarioId: string; kind: "intervention"; subjectId: string; before: string; after: string; causeEventIds: string[]; evidence: { restoresComponentIds: string[]; feasible: boolean; prerequisitesSatisfied: boolean; reason: string } };

export interface SimulationResult {
  scenarioId: string;
  activeScenario: ScenarioDefinition;
  model: { alpha: 0.15; beta: 4; iterations: number; diagnosticThreshold: 0.05; epsilon: 1e-9 };
  baseline: RunResult;
  disrupted: RunResult;
  newlyBreachedZones: Array<{ zoneId: string; baselineMinutes: number; scenarioMinutes: number | null; targetMinutes: number }>;
  cascadeStatus: "functional_cascade" | "propagation_without_threshold" | "transport_only" | "root_failure_only" | "no_disruption";
  causalTrace: CausalTraceEvent[];
  candidates: CandidateResult[];
  selectedCandidateId: string;
}

export interface ScenarioComparison {
  baseline: RunResult;
  scenarios: SimulationResult[];
}

export interface SensitivityCase {
  demandMultiplier: number;
  capacityMultiplier: number;
  result: SimulationResult;
}

export interface ScenarioOverrides {
  id: string;
  name: string;
  description: string;
  rootOutageComponentIds: string[];
  closedEdgeIds: string[];
}
