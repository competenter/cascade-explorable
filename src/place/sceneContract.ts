import type { RunResult } from "../types";
import type { PlaceFeature, PlaceGraph } from "./ingestion";

export const PLACE_SCENE_CONTRACT_VERSION = "cascade-place-scene/1" as const;
export type ValueProvenance = "osm-mapped" | "modeled-assumption" | "engine-derived";

export interface PlaceSceneContract {
  version: typeof PLACE_SCENE_CONTRACT_VERSION;
  place: { name: string; bbox: PlaceGraph["snapshot"]["bbox"]; snapshotSha256: string; fetchedAt: string; attribution: string };
  features: Array<{
    id: string; kind: PlaceFeature["kind"]; label: string; longitude: number; latitude: number; sourceId: string | number;
    provenance: { identity: ValueProvenance; geometry: ValueProvenance; label: ValueProvenance };
    selected: boolean;
    status: { value: "failed" | "breached" | "normal"; provenance: ValueProvenance };
  }>;
  roads: Array<{
    id: string; coordinates: Array<[number, number]>; bridge: boolean;
    provenance: { identity: "osm-mapped"; geometry: "osm-mapped"; bridge: "osm-mapped" };
    engine: { provenance: "engine-derived" | null; flowVehiclesPerHour: number | null; travelTimeMinutes: number | null; delayMinutes: number | null; closed: boolean | null; onCurrentRoute: boolean | null };
  }>;
  powerLines: Array<{ id: string; coordinates: Array<[number, number]>; provenance: "osm-mapped" }>;
  routeFlows: Array<{ demandPairId: string; edgeIds: string[]; coordinates: Array<[number, number]>; vehiclesPerHour: number; provenance: "engine-derived" }>;
}

/** Builds the renderer's only input from the canonical OSM graph and authoritative engine result. */
export function createPlaceSceneContract(graph: PlaceGraph, active: RunResult | null, selectedId: string): PlaceSceneContract {
  if (!graph.input) throw new Error("A place scene requires a validated engine graph.");
  const edgeIds = new Set(graph.input.edges.map((edge) => edge.id));
  const componentIds = new Set(graph.input.components.map((component) => component.id));
  const facilityIds = new Set(graph.input.facilities.map((facility) => facility.id));
  const zoneIds = new Set(graph.input.zones.map((zone) => zone.id));
  const nodeIds = new Set(graph.input.nodes.map((node) => node.id));
  const featureIds = new Set(graph.features.map((feature) => feature.id));
  if (featureIds.size !== graph.features.length) throw new Error("Place scene contains duplicate canonical feature IDs.");
  if (new Set(graph.roads.map((road) => road.id)).size !== graph.roads.length) throw new Error("Place scene contains duplicate canonical road IDs.");
  const knownIds = new Set([...edgeIds, ...componentIds, ...facilityIds, ...zoneIds, ...nodeIds]);
  for (const road of graph.roads) if (!edgeIds.has(road.id)) throw new Error(`Scene road ${road.id} is not a canonical engine edge.`);
  const snapshotPowerWays = new Map(graph.snapshot.elements.filter((element) => element.type === "way" && ["line", "minor_line"].includes(element.tags?.power ?? "")).map((element) => [`osm-power-line-way-${element.id}`, element]));
  const snapshotTransformers = new Map(graph.snapshot.elements.filter((element) => ["node", "way"].includes(element.type) && element.tags?.power === "transformer").map((element) => [`osm-transformer-${element.type}-${element.id}`, element]));
  for (const line of graph.powerLines) {
    const source = snapshotPowerWays.get(line.id);
    if (!source || line.coordinates.length < 2 || line.coordinates.some(([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat))) throw new Error(`Mapped power line ${line.id} has invalid OSM geometry.`);
  }
  for (const feature of graph.features) {
    if (feature.kind === "power_line") {
      const source = snapshotPowerWays.get(feature.id);
      if (!source || feature.sourceId !== source.id) throw new Error(`Scene feature ${feature.id} has no matching OSM power-line source record.`);
    } else if (feature.kind === "transformer") {
      const source = snapshotTransformers.get(feature.id);
      if (!source || feature.sourceId !== source.id || !Number.isFinite(feature.lon) || !Number.isFinite(feature.lat)) throw new Error(`Scene feature ${feature.id} has no matching OSM transformer source record.`);
    } else if (!knownIds.has(feature.id)) throw new Error(`Scene feature ${feature.id} has no canonical source record.`);
  }
  if (selectedId && !featureIds.has(selectedId)) throw new Error(`Selected scene ID ${selectedId} is unknown.`);

  const engine = active;
  if (engine) {
    for (const id of [...engine.closedEdgeIds, ...engine.assignment.edgeFlows.map((item) => item.edgeId), ...engine.assignment.travelTimes.map((item) => item.edgeId), ...engine.assignment.routeFlows.flatMap((item) => item.edgeIds), ...engine.capacityTrace.map((item) => item.edgeId)]) {
      if (!edgeIds.has(id)) throw new Error(`Engine scene value refers to unknown edge ${id}.`);
    }
    for (const id of [...engine.failedComponents, ...engine.failureTrace.map((item) => item.componentId), ...engine.failureTrace.flatMap((item) => item.dependsOnFailedComponentIds)]) {
      if (!componentIds.has(id)) throw new Error(`Engine scene value refers to unknown component ${id}.`);
    }
    for (const item of engine.zoneAccess) if (!zoneIds.has(item.zoneId) || (item.facilityId && !facilityIds.has(item.facilityId)) || item.pathEdgeIds.some((id) => !edgeIds.has(id))) throw new Error(`Engine scene access record for ${item.zoneId} is untraceable.`);
    for (const route of engine.assignment.routeFlows) if (!graph.input.demandPairs.some((demand) => demand.id === route.demandPairId)) throw new Error(`Engine scene route refers to unknown demand ${route.demandPairId}.`);
  }
  const flows = new Map(engine?.assignment.edgeFlows.map((item) => [item.edgeId, item.vehiclesPerHour]) ?? []);
  const travelTimes = new Map(engine?.assignment.travelTimes.map((item) => [item.edgeId, item.minutes]) ?? []);
  const freeFlowTimes = new Map(graph.input.edges.map((edge) => [edge.id, edge.freeFlowMinutes]));
  const currentRouteEdges = new Set(engine?.assignment.routeFlows.flatMap((route) => route.edgeIds) ?? []);
  const closed = new Set(engine?.closedEdgeIds ?? []);
  const failed = new Set(engine?.failedComponents ?? []);
  const breached = new Set(engine?.zoneAccess.filter((zone) => zone.breach).map((zone) => zone.zoneId) ?? []);
  const features = graph.features.map((feature) => {
      const provenance: ValueProvenance = feature.kind === "zone" ? "modeled-assumption" : "osm-mapped";
    const isFailed = feature.kind === "component" && failed.has(feature.id);
    const isBreached = feature.kind === "zone" && breached.has(feature.id);
    return {
      id: feature.id, kind: feature.kind, label: feature.label, longitude: feature.lon, latitude: feature.lat, sourceId: feature.sourceId,
      provenance: { identity: provenance, geometry: provenance, label: provenance },
      selected: feature.id === selectedId,
      status: { value: isFailed ? "failed" as const : isBreached ? "breached" as const : "normal" as const, provenance: isFailed || isBreached ? "engine-derived" as const : provenance }
    };
  });
  const roadById = new Map(graph.roads.map((road) => [road.id, road]));
  const routeFlows = engine?.assignment.routeFlows.map((route) => {
    const coordinates = route.edgeIds.flatMap((id, index) => {
      const road = roadById.get(id);
      if (!road) throw new Error(`Engine scene route refers to unknown geometry ${id}.`);
      return index ? road.coordinates.slice(1) : road.coordinates;
    });
    return { demandPairId: route.demandPairId, edgeIds: route.edgeIds, coordinates, vehiclesPerHour: route.vehiclesPerHour, provenance: "engine-derived" as const };
  }) ?? [];
  return {
    version: PLACE_SCENE_CONTRACT_VERSION,
    place: { name: graph.snapshot.place, bbox: graph.snapshot.bbox, snapshotSha256: graph.snapshot.sha256, fetchedAt: graph.snapshot.fetchedAt, attribution: graph.snapshot.attribution },
    features,
    roads: graph.roads.map((road) => {
      const travelTimeMinutes = engine ? travelTimes.get(road.id) ?? null : null;
      const freeFlow = freeFlowTimes.get(road.id);
      return { id: road.id, coordinates: road.coordinates, bridge: road.bridge, provenance: { identity: "osm-mapped" as const, geometry: "osm-mapped" as const, bridge: "osm-mapped" as const }, engine: { provenance: engine ? "engine-derived" as const : null, flowVehiclesPerHour: engine ? flows.get(road.id) ?? 0 : null, travelTimeMinutes, delayMinutes: travelTimeMinutes !== null && freeFlow !== undefined ? Math.max(0, travelTimeMinutes - freeFlow) : null, closed: engine ? closed.has(road.id) : null, onCurrentRoute: engine ? currentRouteEdges.has(road.id) : null } };
    }),
    powerLines: graph.powerLines.map((line) => ({ ...line, provenance: "osm-mapped" as const })),
    routeFlows
  };
}
