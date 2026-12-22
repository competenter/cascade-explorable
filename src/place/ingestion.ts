import type { Component, Facility, ScenarioInput } from "../types";

export const SNAPSHOT_VERSION = "cascade-osm-snapshot/1" as const;
export const MAX_RADIUS_METERS = 1500;
export const MAX_GRAPH_NODES = 1000;
export const MAX_GRAPH_ARCS = 4000;
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

export interface PlaceBBox { south: number; west: number; north: number; east: number }
export interface OsmElement {
  type: "node" | "way"; id: number; lat?: number; lon?: number; nodes?: number[];
  geometry?: Array<{ lat: number; lon: number }>; tags?: Record<string, string>;
}
export interface PlaceSnapshot {
  format: typeof SNAPSHOT_VERSION;
  place: string;
  bbox: PlaceBBox;
  query: string;
  fetchedAt: string;
  osmBaseTimestamp: string;
  attribution: string;
  elements: OsmElement[];
  counts: { nodes: number; ways: number; signals: number; facilities: number; substations: number; powerLines: number; bridges: number };
  sha256: string;
}
export interface PlaceFeature {
  id: string; kind: "road" | "node" | "component" | "facility" | "zone" | "power_line" | "transformer";
  label: string; lon: number; lat: number; sourceId: number | string;
}
export interface PlaceGraph {
  snapshot: PlaceSnapshot;
  input: ScenarioInput | null;
  features: PlaceFeature[];
  roads: Array<{ id: string; segmentId: string; coordinates: Array<[number, number]>; bridge: boolean }>;
  powerLines: Array<{ id: string; coordinates: Array<[number, number]> }>;
  assumptions: string[];
  dropped: { nodes: number; arcs: number };
  simplifiedNodeCount: number;
  unavailableReason: string | null;
}

const DRIVABLE = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential", "living_street", "service", "road"]);
const ROAD_DEFAULTS: Record<string, { lanes: number; speedKph: number; capacityPerLane: number }> = {
  motorway: { lanes: 2, speedKph: 90, capacityPerLane: 1800 }, trunk: { lanes: 2, speedKph: 70, capacityPerLane: 1600 },
  primary: { lanes: 2, speedKph: 50, capacityPerLane: 1400 }, secondary: { lanes: 2, speedKph: 40, capacityPerLane: 1200 },
  tertiary: { lanes: 1, speedKph: 35, capacityPerLane: 1000 }, unclassified: { lanes: 1, speedKph: 30, capacityPerLane: 800 },
  residential: { lanes: 1, speedKph: 25, capacityPerLane: 700 }, living_street: { lanes: 1, speedKph: 10, capacityPerLane: 350 },
  service: { lanes: 1, speedKph: 20, capacityPerLane: 450 }, road: { lanes: 1, speedKph: 30, capacityPerLane: 700 }
};

export function validateBBox(bbox: PlaceBBox): void {
  if (![bbox.south, bbox.west, bbox.north, bbox.east].every(Number.isFinite) || bbox.south < -90 || bbox.north > 90 || bbox.west < -180 || bbox.east > 180 || bbox.south >= bbox.north || bbox.west >= bbox.east) throw new Error("Choose a valid latitude/longitude bounding box.");
  const midLat = (bbox.south + bbox.north) / 2;
  const heightMeters = (bbox.north - bbox.south) * 111_320;
  const widthMeters = (bbox.east - bbox.west) * 111_320 * Math.cos(midLat * Math.PI / 180);
  if (Math.max(heightMeters, widthMeters) / 2 > MAX_RADIUS_METERS) throw new Error(`Analysis radius is limited to ${MAX_RADIUS_METERS} m.`);
}

export function buildOverpassQuery(bbox: PlaceBBox): string {
  validateBBox(bbox);
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  return `[out:json][timeout:25];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road)$"](${box});node["highway"="traffic_signals"](${box});node["amenity"~"^(hospital|fire_station)$"](${box});way["amenity"~"^(hospital|fire_station)$"](${box});node["healthcare"~"^(hospital|clinic)$"](${box});way["healthcare"~"^(hospital|clinic)$"](${box});node["power"~"^(substation|transformer)$"](${box});way["power"~"^(substation|transformer)$"](${box});way["power"~"^(line|minor_line)$"](${box}););out body geom qt;`;
}

function stableElements(elements: OsmElement[]): OsmElement[] {
  return [...elements].sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
}
function snapshotBody(snapshot: Omit<PlaceSnapshot, "sha256"> | PlaceSnapshot): string {
  const { sha256: _ignored, ...body } = snapshot as PlaceSnapshot;
  return JSON.stringify(body);
}
async function digest(value: string): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function countElements(elements: OsmElement[]): PlaceSnapshot["counts"] {
  const counts = { nodes: 0, ways: 0, signals: 0, facilities: 0, substations: 0, powerLines: 0, bridges: 0 };
  for (const element of elements) {
    if (element.type === "node") counts.nodes += 1; else counts.ways += 1;
    const tags = element.tags ?? {};
    if (tags.highway === "traffic_signals") counts.signals += 1;
    if (["hospital", "fire_station"].includes(tags.amenity ?? "") || ["hospital", "clinic"].includes(tags.healthcare ?? "")) counts.facilities += 1;
    if (["substation", "transformer"].includes(tags.power ?? "")) counts.substations += 1;
    if (["line", "minor_line"].includes(tags.power ?? "")) counts.powerLines += 1;
    if (tags.bridge && tags.bridge !== "no") counts.bridges += 1;
  }
  return counts;
}

export async function createPlaceSnapshot(raw: { elements?: OsmElement[]; osm3s?: { timestamp_osm_base?: string } }, options: { place: string; bbox: PlaceBBox; query: string; fetchedAt?: string }): Promise<PlaceSnapshot> {
  validateBBox(options.bbox);
  if (!Array.isArray(raw.elements) || raw.elements.length === 0) throw new Error("The OSM response contained no map elements.");
  if (raw.elements.length > 100_000) throw new Error("The OSM response exceeds the element safety cap.");
  const body = { format: SNAPSHOT_VERSION, place: options.place.trim() || "Selected coordinates", bbox: options.bbox, query: options.query, fetchedAt: options.fetchedAt ?? new Date().toISOString(), osmBaseTimestamp: raw.osm3s?.timestamp_osm_base ?? "unknown", attribution: OSM_ATTRIBUTION, elements: stableElements(raw.elements), counts: countElements(raw.elements) };
  return { ...body, sha256: await digest(JSON.stringify(body)) };
}

export async function validatePlaceSnapshot(value: unknown): Promise<PlaceSnapshot> {
  if (!value || typeof value !== "object") throw new Error("Snapshot is not a JSON object.");
  const candidate = value as PlaceSnapshot;
  if (candidate.format !== SNAPSHOT_VERSION || !Array.isArray(candidate.elements) || typeof candidate.sha256 !== "string") throw new Error("Snapshot version or required fields are invalid.");
  validateBBox(candidate.bbox);
  if (!candidate.elements.length || candidate.elements.some((item) => !["node", "way"].includes(item.type) || !Number.isSafeInteger(item.id))) throw new Error("Snapshot elements are malformed or truncated.");
  if (candidate.attribution !== OSM_ATTRIBUTION) throw new Error("Snapshot OSM attribution is missing or altered.");
  if (await digest(snapshotBody(candidate)) !== candidate.sha256) throw new Error("Snapshot SHA-256 does not match; file is corrupt or has been edited.");
  return candidate;
}

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180; const dLat = (b.lat - a.lat) * rad; const dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function speedKph(value: string | undefined): number | null {
  if (!value) return null; const match = value.match(/[\d.]+/); if (!match) return null;
  const speed = Number(match[0]); if (!Number.isFinite(speed) || speed <= 0 || speed > 200) return null;
  return /mph/i.test(value) ? speed * 1.609344 : speed;
}
function laneCount(value: string | undefined): number | null {
  if (!value) return null; const n = Number(value.split(";")[0]); return Number.isFinite(n) && n > 0 && n <= 12 ? n : null;
}
function featureName(element: OsmElement, fallback: string): string { return element.tags?.name?.trim() || fallback; }

/** Converts a validated snapshot into a simplified directed network and an explicitly assumed model layer. */
export async function buildPlaceGraph(snapshotValue: PlaceSnapshot): Promise<PlaceGraph> {
  const snapshot = await validatePlaceSnapshot(snapshotValue);
  const elements = snapshot.elements;
  const nodes = new Map<number, { id: number; lat: number; lon: number; use: number }>();
  const ways = elements.filter((item) => item.type === "way" && DRIVABLE.has(item.tags?.highway ?? "") && item.geometry && item.nodes?.length === item.geometry.length);
  const wayById = new Map(ways.map((way) => [way.id, way]));
  const rawUse = new Map<number, number>();
  for (const way of ways) for (const id of way.nodes ?? []) rawUse.set(id, (rawUse.get(id) ?? 0) + 1);
  for (const way of ways) for (let i = 0; i < (way.nodes?.length ?? 0); i += 1) {
    const id = way.nodes![i]!; const coordinate = way.geometry![i]!;
    if (!Number.isFinite(coordinate.lat) || !Number.isFinite(coordinate.lon)) continue;
    nodes.set(id, { id, lat: coordinate.lat, lon: coordinate.lon, use: rawUse.get(id) ?? 0 });
  }
  const signalElements = elements.filter((item) => item.type === "node" && item.tags?.highway === "traffic_signals" && Number.isFinite(item.lat) && Number.isFinite(item.lon));
  const signalByNode = new Map<number, OsmElement>(); for (const item of signalElements) signalByNode.set(item.id, item);
  const facilitiesRaw = elements.filter((item) => (["hospital", "fire_station"].includes(item.tags?.amenity ?? "") || ["hospital", "clinic"].includes(item.tags?.healthcare ?? "")) && ((item.type === "node" && Number.isFinite(item.lat) && Number.isFinite(item.lon)) || item.geometry?.length));
  const infrastructureRaw = elements.filter((item) => ["substation", "transformer"].includes(item.tags?.power ?? "") && ((item.type === "node" && Number.isFinite(item.lat) && Number.isFinite(item.lon)) || item.geometry?.length));
  const transformerFeatures: PlaceFeature[] = infrastructureRaw.filter((item) => item.tags?.power === "transformer").map((item) => {
    const coordinates = item.type === "node" ? [{ lat: item.lat!, lon: item.lon! }] : item.geometry!;
    return { id: `osm-transformer-${item.type}-${item.id}`, kind: "transformer", label: featureName(item, "Mapped transformer"), lon: coordinates.reduce((sum, point) => sum + point.lon, 0) / coordinates.length, lat: coordinates.reduce((sum, point) => sum + point.lat, 0) / coordinates.length, sourceId: item.id };
  });
  const powerLineRaw = elements.filter((item) => item.type === "way" && ["line", "minor_line"].includes(item.tags?.power ?? "") && (item.geometry?.length ?? 0) > 1);
  const powerLines = powerLineRaw.map((item) => ({ id: `osm-power-line-way-${item.id}`, coordinates: item.geometry!.map((point) => [point.lon, point.lat] as [number, number]) }));
  const powerLineFeatures: PlaceFeature[] = powerLineRaw.map((item) => {
    const coordinates = item.geometry!;
    return { id: `osm-power-line-way-${item.id}`, kind: "power_line", label: featureName(item, item.tags?.power === "minor_line" ? "Mapped minor power line" : "Mapped power line"), lon: coordinates.reduce((sum, point) => sum + point.lon, 0) / coordinates.length, lat: coordinates.reduce((sum, point) => sum + point.lat, 0) / coordinates.length, sourceId: item.id };
  });

  type Arc = { id: string; wayId: number; from: number; to: number; geometry: Array<[number, number]>; minutes: number; capacity: number; roadClass: "local" | "arterial" | "bridge"; bridge: boolean; signalIds: string[] };
  const arcs: Arc[] = []; let lanesDefaulted = 0; let speedDefaulted = 0; let capacityDefaulted = 0;
  for (const way of ways) {
    const ids = way.nodes!; const geometry = way.geometry!; const tags = way.tags ?? {}; const high = tags.highway!;
    const splitIndexes = [0]; for (let i = 1; i < ids.length - 1; i += 1) if ((rawUse.get(ids[i]!) ?? 0) > 1 || signalByNode.has(ids[i]!)) splitIndexes.push(i); splitIndexes.push(ids.length - 1);
    const defaults = ROAD_DEFAULTS[high] ?? ROAD_DEFAULTS.road!;
    const taggedLanes = laneCount(tags.lanes); if (taggedLanes === null) lanesDefaulted += 1;
    const lanes = taggedLanes ?? defaults.lanes;
    const taggedSpeed = speedKph(tags.maxspeed); if (taggedSpeed === null) speedDefaulted += 1;
    const speed = taggedSpeed ?? defaults.speedKph;
    if (!tags.capacity) capacityDefaulted += 1;
    const explicitCapacity = Number(tags.capacity); const capacity = Number.isFinite(explicitCapacity) && explicitCapacity > 0 ? explicitCapacity : lanes * defaults.capacityPerLane;
    const oneWay = tags.oneway === "yes" || tags.oneway === "1" || tags.oneway === "true" || tags.junction === "roundabout";
    const reverseOnly = tags.oneway === "-1";
    const bridge = Boolean(tags.bridge && tags.bridge !== "no");
    const roadClass: Arc["roadClass"] = bridge ? "bridge" : ["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link"].includes(high) ? "arterial" : "local";
    for (let j = 0; j < splitIndexes.length - 1; j += 1) {
      const start = splitIndexes[j]!; const end = splitIndexes[j + 1]!; const points = geometry.slice(start, end + 1).map((point) => [point.lon, point.lat] as [number, number]);
      const distance = points.slice(1).reduce((sum, point, index) => sum + haversine({ lat: points[index]![1], lon: points[index]![0] }, { lat: point[1], lon: point[0] }), 0);
      if (distance < 1 || ids[start] === ids[end]) continue;
      const segment = `osm-way-${way.id}-part-${ids[start]}-${ids[end]}`; const from = ids[start]!; const to = ids[end]!;
      const signalIds = [from, to].filter((id) => signalByNode.has(id)).map((id) => `osm-signal-${id}`);
      const arc = (a: number, b: number, coords: Array<[number, number]>, suffix: "f" | "r") => arcs.push({ id: `${segment}-${suffix}`, wayId: way.id, from: a, to: b, geometry: coords, minutes: distance / (speed * 1000 / 60), capacity: capacity * (oneWay || reverseOnly ? 1 : 0.5), roadClass, bridge, signalIds });
      if (!reverseOnly) arc(from, to, points, "f"); if (!oneWay || reverseOnly) arc(to, from, [...points].reverse(), "r");
    }
  }
  if (arcs.length === 0) return { snapshot, input: null, features: [...transformerFeatures, ...powerLineFeatures], roads: [], powerLines, assumptions: [], dropped: { nodes: 0, arcs: 0 }, simplifiedNodeCount: 0, unavailableReason: "No drivable OSM roads were found in this snapshot." };
  if (nodes.size > MAX_GRAPH_NODES * 4 || arcs.length > MAX_GRAPH_ARCS * 4) return { snapshot, input: null, features: [...transformerFeatures, ...powerLineFeatures], roads: [], powerLines, assumptions: [], dropped: { nodes: 0, arcs: 0 }, simplifiedNodeCount: nodes.size, unavailableReason: `Pre-filter graph is too large (${nodes.size} OSM way nodes / ${arcs.length} arcs). Choose a smaller radius.` };
  const directed = new Map<number, number[]>(); for (const node of nodes.keys()) directed.set(node, []); for (const arc of arcs) directed.get(arc.from)?.push(arc.to);
  let serial = 0; const indices = new Map<number, number>(); const low = new Map<number, number>(); const stack: number[] = []; const onStack = new Set<number>(); const groups: number[][] = [];
  const visit = (v: number) => { indices.set(v, serial); low.set(v, serial); serial += 1; stack.push(v); onStack.add(v);
    for (const w of directed.get(v) ?? []) { if (!indices.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, indices.get(w)!)); }
    if (low.get(v) === indices.get(v)) { const group: number[] = []; let w: number; do { w = stack.pop()!; onStack.delete(w); group.push(w); } while (w !== v); groups.push(group); }
  };
  for (const id of [...nodes.keys()].sort((a, b) => a - b)) if (!indices.has(id)) visit(id);
  const largest = [...groups].sort((a, b) => b.length - a.length || Math.min(...a) - Math.min(...b))[0] ?? [];
  const retained = new Set(largest); const keptArcs = arcs.filter((arc) => retained.has(arc.from) && retained.has(arc.to)).sort((a, b) => a.id.localeCompare(b.id));
  if (retained.size > MAX_GRAPH_NODES || keptArcs.length > MAX_GRAPH_ARCS) return { snapshot, input: null, features: [...transformerFeatures, ...powerLineFeatures], roads: [], powerLines, assumptions: [], dropped: { nodes: nodes.size - retained.size, arcs: arcs.length - keptArcs.length }, simplifiedNodeCount: nodes.size, unavailableReason: `Network cap exceeded (${retained.size} nodes / ${keptArcs.length} directed arcs; limit ${MAX_GRAPH_NODES} / ${MAX_GRAPH_ARCS}). Choose a smaller radius.` };

  const roadNodes = [...retained].map((id) => nodes.get(id)!).sort((a, b) => a.id - b.id);
  const roadNode = (osmId: number) => `osm-node-${osmId}`;
  const nearestNode = (point: { lat: number; lon: number }) => roadNodes.reduce((best, candidate) => !best || haversine(point, candidate) < best.distance ? { id: candidate.id, distance: haversine(point, candidate) } : best, null as { id: number; distance: number } | null);
  const facilities: Facility[] = []; const features: PlaceFeature[] = [...transformerFeatures, ...powerLineFeatures]; const facilityLocations: Array<{ element: OsmElement; id: string; nodeId: string }> = [];
  for (const feature of facilitiesRaw) {
    const point = feature.type === "node" ? { lat: feature.lat!, lon: feature.lon! } : { lat: feature.geometry![0]!.lat, lon: feature.geometry![0]!.lon };
    const nearest = nearestNode(point); if (!nearest || nearest.distance > 1000) continue;
    const id = `osm-facility-${feature.type}-${feature.id}`; const nodeId = roadNode(nearest.id); facilities.push({ id, nodeId }); facilityLocations.push({ element: feature, id, nodeId });
    features.push({ id, kind: "facility", label: featureName(feature, feature.tags?.amenity ?? "Mapped facility"), lon: point.lon, lat: point.lat, sourceId: feature.id });
  }
  const zones = [...roadNodes].filter((_, index) => index % Math.max(1, Math.floor(roadNodes.length / 4)) === 0).slice(0, 4);
  const components: Component[] = [];
  const substations = infrastructureRaw.filter((item) => item.tags?.power === "substation");
  for (const item of substations) {
    const point = item.type === "node" ? { lat: item.lat!, lon: item.lon! } : { lat: item.geometry![0]!.lat, lon: item.geometry![0]!.lon };
    const nearest = nearestNode(point); if (!nearest || nearest.distance > 1000) continue;
    components.push({ id: `osm-substation-${item.type}-${item.id}`, kind: "substation", dependsOn: [] });
    features.push({ id: `osm-substation-${item.type}-${item.id}`, kind: "component", label: featureName(item, "Mapped substation"), lon: point.lon, lat: point.lat, sourceId: item.id });
  }
  const signalNodes = signalElements.filter((item) => retained.has(item.id));
  for (const item of signalNodes) {
    const nearestSubstation = [...components].filter((item) => item.kind === "substation").map((component) => {
      const raw = infrastructureRaw.find((entry) => component.id === `osm-substation-${entry.type}-${entry.id}`)!;
      const location = raw.type === "node" ? { lat: raw.lat!, lon: raw.lon! } : { lat: raw.geometry![0]!.lat, lon: raw.geometry![0]!.lon };
      return { component, distance: haversine({ lat: item.lat!, lon: item.lon! }, location) };
    }).sort((a, b) => a.distance - b.distance || a.component.id.localeCompare(b.component.id))[0];
    const id = `osm-signal-${item.id}`; components.push({ id, kind: "signal_group", dependsOn: nearestSubstation ? [nearestSubstation.component.id] : [], dependencyMode: "any", capacityMultiplier: 0.85 });
    features.push({ id, kind: "component", label: featureName(item, "Mapped traffic signal"), lon: item.lon!, lat: item.lat!, sourceId: item.id });
  }
  const inputNodes = roadNodes.map((node) => ({ id: roadNode(node.id) }));
  const inputEdges = keptArcs.map((arc) => ({ id: arc.id, segmentId: `osm-way-${arc.wayId}`, roadClass: arc.roadClass, from: roadNode(arc.from), to: roadNode(arc.to), freeFlowMinutes: Math.max(0.01, arc.minutes), capacityPerHour: arc.capacity, capacityEffects: arc.signalIds.map((componentId) => ({ componentId, multiplierWhenFailed: 0.85 })) }));
  const demandPairs = facilities.flatMap((facility, index) => zones.slice(0, Math.min(4, zones.length)).filter((zone) => roadNode(zone.id) !== facility.nodeId).map((zone, zoneIndex) => ({ id: `modeled-od-${index + 1}-${zoneIndex + 1}`, origin: roadNode(zone.id), destination: facility.nodeId, vehiclesPerHour: 120 })));
  const accessZones = zones.map((node, index) => ({ id: `modeled-zone-${index + 1}`, nodeId: roadNode(node.id), population: 1000, targetMinutes: 30 }));
  if (facilities.length && accessZones.length) {
    for (const item of accessZones) features.push({ id: item.id, kind: "zone", label: `Modeled access zone ${item.id.slice(-1)}`, lon: nodes.get(zones[Number(item.id.slice(-1)) - 1]!.id)!.lon, lat: nodes.get(zones[Number(item.id.slice(-1)) - 1]!.id)!.lat, sourceId: item.id });
  }
  const mappedSubstations = components.filter((item) => item.kind === "substation");
  const roots = mappedSubstations.length ? mappedSubstations.slice(0, 1).map((item) => item.id) : components.slice(0, 1).map((item) => item.id);
  const firstBridge = keptArcs.find((arc) => arc.bridge);
  const signals = components.filter((item) => item.kind === "signal_group");
  const candidateSignals = mappedSubstations.slice(0, 12).flatMap((substation) => signals.filter((signal) => signal.dependsOn.includes(substation.id)).slice(0, 2));
  const candidates = [...new Map(candidateSignals.map((signal) => [signal.id, signal])).values()].map((signal) => ({ id: `modeled-restore-${signal.id}`, restoresComponentId: signal.id, cost: 1 }));
  const scenarios = roots.length && facilities.length && accessZones.length ? [
    ...(mappedSubstations.length ? mappedSubstations.slice(0, 12).map((substation, index) => ({
      id: `PLACE-MAPPED-ASSET-OUTAGE-${index + 1}`, name: `Hypothetical mapped substation outage ${index + 1}`,
      description: `Hypothetical outage of publicly mapped OSM asset ${substation.id}; signal dependencies and road-capacity effects are declared assumptions, not utility data.`, rootOutageComponentIds: [substation.id], closedEdgeIds: []
    })) : [{ id: "PLACE-MAPPED-SIGNAL-OUTAGE", name: "Hypothetical mapped signal outage", description: "Hypothetical outage of a publicly mapped signal; no mapped substation was available, so power scenarios are unavailable.", rootOutageComponentIds: roots, closedEdgeIds: [] }]),
    ...(firstBridge ? [{ id: "PLACE-BRIDGE-CLOSURE", name: "Mapped bridge closure", description: "Close one OSM-mapped bridge segment; transport-only hypothetical, not an operational finding.", rootOutageComponentIds: [], closedEdgeIds: [firstBridge.id] }] : [])
  ] : [];
  const input: ScenarioInput | null = scenarios.length ? {
    id: `OSM-${snapshot.sha256.slice(0, 12)}`, rootOutageComponentIds: roots, nodes: inputNodes, edges: inputEdges, components, demandPairs, zones: accessZones, facilities, candidates, iterations: 30, scenarios
  } : null;
  const assumptions = [
    `${lanesDefaulted} ways used declared lane defaults (by highway class)`, `${speedDefaulted} ways used declared speed defaults (by highway class)`, `${capacityDefaulted} ways used declared per-lane capacity defaults`,
    "Demand: 120 modeled vehicles/hour per generated zone-to-facility OD pair; not observed traffic.",
    "Zones: up to four deterministic sample nodes from the retained road graph; each carries 1,000 modeled residents.",
    "Access targets: 30 minutes; relative workshop threshold, not a regulatory or service standard.",
    `${mappedSubstations.length ? "Signal-to-substation links" : "Power scenarios"}: ${mappedSubstations.length ? "nearest mapped substation by straight-line distance; dependency is assumed, not utility data" : "unavailable because no mapped substations were found; mapped signals are retained without assumed power dependency"}.`,
    "Failed signal capacity effect: 0.85 on adjacent retained road arcs; modeled assumption.",
    "Engine candidate costs are equal arbitrary units only; no currency, work duration, or deployability is represented.",
    "Facility records are OSM-mapped and snapped to the nearest retained road node within 1 km."
  ];
  const roads = keptArcs.map((arc) => ({ id: arc.id, segmentId: `osm-way-${arc.wayId}`, coordinates: arc.geometry, bridge: arc.bridge }));
  const featureIds = new Set(features.map((feature) => feature.id));
  for (const node of roadNodes) if ((rawUse.get(node.id) ?? 0) > 1) features.push({ id: roadNode(node.id), kind: "node", label: signalByNode.has(node.id) ? "Mapped signal intersection" : "OSM road junction", lon: node.lon, lat: node.lat, sourceId: node.id });
  for (const arc of keptArcs) {
    const way = wayById.get(arc.wayId); if (!way) continue;
    const [lon, lat] = arc.geometry[0]!;
    if (!featureIds.has(arc.id)) features.push({ id: arc.id, kind: "road", label: featureName(way, way.tags?.highway ?? "OSM road"), lon, lat, sourceId: way.id });
  }
  return { snapshot, input, features, roads, powerLines, assumptions, dropped: { nodes: nodes.size - retained.size, arcs: arcs.length - keptArcs.length }, simplifiedNodeCount: nodes.size, unavailableReason: input ? null : !facilities.length ? "No hospital/fire-station facility was mapped in this snapshot; access simulation is unavailable." : !roots.length ? "No mapped infrastructure components are available to define an outage; simulation is unavailable." : "The mapped graph cannot support the current scenario requirements." };
}

export function snapshotHashForFixture(snapshot: PlaceSnapshot): Promise<string> { return digest(snapshotBody(snapshot)); }
