import { z } from "zod";
import { cityFixture } from "../fixture";
import type { ScenarioInput } from "../types";

const componentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["substation", "signal_group", "infrastructure_asset"]),
  dependsOn: z.array(z.string()),
  dependencyMode: z.enum(["any", "all"]).optional(),
  capacityMultiplier: z.number().positive().max(1).optional()
});

export const scenarioInputSchema = z.object({
  id: z.string().min(1),
  rootOutageComponentIds: z.array(z.string()),
  nodes: z.array(z.object({ id: z.string().min(1) })),
  edges: z.array(z.object({
    id: z.string().min(1), segmentId: z.string().optional(), roadClass: z.enum(["local", "arterial", "bridge"]).optional(), from: z.string().min(1), to: z.string().min(1),
    freeFlowMinutes: z.number().positive(), capacityPerHour: z.number().nonnegative(),
    signalGroupId: z.string().optional(), capacityEffects: z.array(z.object({ componentId: z.string().min(1), multiplierWhenFailed: z.number().positive().max(1) })).optional(), enabled: z.boolean().optional()
  })),
  components: z.array(componentSchema),
  demandPairs: z.array(z.object({
    id: z.string().min(1), origin: z.string().min(1), destination: z.string().min(1), vehiclesPerHour: z.number().nonnegative()
  })),
  zones: z.array(z.object({ id: z.string().min(1), nodeId: z.string().min(1), population: z.number().nonnegative(), targetMinutes: z.number().positive() })),
  facilities: z.array(z.object({ id: z.string().min(1), nodeId: z.string().min(1) })),
  candidates: z.array(z.object({ id: z.string().min(1), restoresComponentId: z.string().min(1).optional(), restoresComponentIds: z.array(z.string().min(1)).optional(), cost: z.number().nonnegative() })),
  iterations: z.number().int().positive(),
  scenarios: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), description: z.string(), rootOutageComponentIds: z.array(z.string()), closedEdgeIds: z.array(z.string()) })).optional()
}).superRefine((input, ctx) => {
  const ids = (items: readonly { id: string }[], label: string) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.id)) ctx.addIssue({ code: "custom", message: `Duplicate ${label} ID: ${item.id}` });
      seen.add(item.id);
    }
    return seen;
  };
  const nodeIds = ids(input.nodes, "node");
  const edgeIds = ids(input.edges, "edge");
  const componentIds = ids(input.components, "component");
  ids(input.demandPairs, "demand pair"); ids(input.zones, "zone");
  ids(input.facilities, "facility"); ids(input.candidates, "candidate");
  for (const edge of input.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) ctx.addIssue({ code: "custom", message: `Edge ${edge.id} refers to an unknown node.` });
    if (edge.signalGroupId && !componentIds.has(edge.signalGroupId)) ctx.addIssue({ code: "custom", message: `Edge ${edge.id} refers to an unknown signal group.` });
  }
  for (const pair of input.demandPairs) if (!nodeIds.has(pair.origin) || !nodeIds.has(pair.destination)) ctx.addIssue({ code: "custom", message: `Demand pair ${pair.id} refers to an unknown node.` });
  for (const zone of input.zones) if (!nodeIds.has(zone.nodeId)) ctx.addIssue({ code: "custom", message: `Zone ${zone.id} refers to an unknown node.` });
  for (const facility of input.facilities) if (!nodeIds.has(facility.nodeId)) ctx.addIssue({ code: "custom", message: `Facility ${facility.id} refers to an unknown node.` });
  for (const candidate of input.candidates) for (const componentId of candidate.restoresComponentIds ?? (candidate.restoresComponentId ? [candidate.restoresComponentId] : [])) if (!componentIds.has(componentId)) ctx.addIssue({ code: "custom", message: `Candidate ${candidate.id} refers to an unknown component.` });
  for (const component of input.components) for (const dependency of component.dependsOn) if (!componentIds.has(dependency)) ctx.addIssue({ code: "custom", message: `Component ${component.id} depends on an unknown component.` });
  for (const root of input.rootOutageComponentIds) if (!componentIds.has(root)) ctx.addIssue({ code: "custom", message: `Unknown root outage component: ${root}` });
  for (const edge of input.edges) for (const effect of edge.capacityEffects ?? []) if (!componentIds.has(effect.componentId)) ctx.addIssue({ code: "custom", message: `Edge ${edge.id} capacity effect refers to an unknown component.` });
  const scenarioIds = new Set<string>();
  for (const scenario of input.scenarios ?? []) {
    if (scenarioIds.has(scenario.id)) ctx.addIssue({ code: "custom", message: `Duplicate scenario ID: ${scenario.id}` });
    scenarioIds.add(scenario.id);
    for (const root of scenario.rootOutageComponentIds) if (!componentIds.has(root)) ctx.addIssue({ code: "custom", message: `Scenario ${scenario.id} refers to an unknown root component.` });
    for (const edgeId of scenario.closedEdgeIds) if (!edgeIds.has(edgeId)) ctx.addIssue({ code: "custom", message: `Scenario ${scenario.id} refers to an unknown closed edge.` });
  }
  for (const candidate of input.candidates) if (!candidate.restoresComponentId && !candidate.restoresComponentIds?.length) ctx.addIssue({ code: "custom", message: `Candidate ${candidate.id} must restore at least one component.` });
});

const documentSchema = z.object({
  schemaVersion: z.string(),
  scenarioVersion: z.string(),
  modelVersion: z.string(),
  provenance: z.string(),
  display: z.object({
    cityName: z.string(),
    scaleNote: z.string(),
    positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
    componentPositions: z.record(z.string(), z.object({ x: z.number(), y: z.number() }))
  }),
  input: scenarioInputSchema
});

const document = documentSchema.safeParse({
  schemaVersion: "1.0.0",
  scenarioVersion: "harbor-loop-grid-v2",
  modelVersion: "bpr-static-msa-30-generic-dependencies-v2",
  provenance: "Hand-authored fictional 24-intersection network; all capacities, demand, dependency, population and target values are illustrative assumptions, not observations.",
  display: {
    cityName: "Harbor Loop",
    scaleNote: "Schematic · not to scale",
    positions: Object.fromEntries(cityFixture.nodes.map((node, index) => [
      node.id, { x: 110 + (index % 6) * 118, y: 125 + Math.floor(index / 6) * 112 }
    ])),
    componentPositions: {
      "P-EAST": { x: 700, y: 70 }, "P-WEST": { x: 110, y: 520 },
      "SIG-E-NORTH": { x: 560, y: 180 }, "SIG-E-CENTRAL": { x: 470, y: 292 }, "SIG-E-SOUTH": { x: 470, y: 405 }, "SIG-E-EAST": { x: 700, y: 405 },
      "SIG-W-NORTH": { x: 220, y: 180 }, "SIG-W-SOUTH": { x: 220, y: 405 }, "SIG-W-CENTRAL": { x: 350, y: 292 }, "SIG-W-WEST": { x: 110, y: 292 }, "RELAY-CROSSING": { x: 410, y: 245 }
    }
  },
  input: cityFixture
});

type ParsedScenarioDocument = z.infer<typeof documentSchema>;
export type ScenarioDocument = Omit<ParsedScenarioDocument, "display"> & {
  display: ParsedScenarioDocument["display"] & {
    positions: Record<string, { x: number; y: number }>;
    componentPositions: Record<string, { x: number; y: number }>;
  };
};
export const scenarioDocument: ScenarioDocument | null = document.success ? document.data as ScenarioDocument : null;
export const scenarioInput: ScenarioInput | null = document.success ? document.data.input as ScenarioInput : null;
export const scenarioError = document.success ? null : document.error.issues.map((issue) => issue.message).join(" ");
