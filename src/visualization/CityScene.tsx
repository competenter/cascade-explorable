import { useEffect, useMemo, useRef, useState } from "react";
import * as Cesium from "cesium";
import { createApplication } from "gods-eye-view/application";
import { createApplicationViewer } from "gods-eye-view/application/viewer";
import type { Feature } from "../main";
import type { DisplayPoint, SceneRoad, SceneRoadState, SceneZone } from "./citySceneModel";
import { createCitySceneModel, displayToScene } from "./citySceneModel";
import { createSyntheticBuildings, syntheticBuildingSignature } from "./syntheticCity";
import type { RoadEdge, RunResult, ScenarioInput, SimulationResult } from "../types";

type SceneView = "baseline" | "outage" | "mitigated";
type SceneLayers = Set<"transport" | "power" | "access" | "demand">;
type FeatureId = { id: string; kind: Feature["kind"] };
type SceneBatches = {
  viewer: Cesium.Viewer;
  groups: Cesium.Primitive[];
  road: Cesium.Primitive;
  routes: Cesium.Primitive;
  flows: Cesium.Primitive;
  power: Cesium.Primitive;
  access: Cesium.Primitive;
  demand: Cesium.Primitive;
  componentInstanceIds: Map<string, string[]>;
  resetCamera: () => void;
  update: (model: ReturnType<typeof createCitySceneModel>, layers: SceneLayers, selection: Feature, routeFilter: string, view: SceneView) => void;
  render: () => void;
};

const palette = {
  ground: "#0b1217", road: "#43545a", reduced: "#c38d4d", partial: "#e0b368", closed: "#ba5d65", unavailable: "#66747a",
  transport: "#58c7c1", power: "#f1b568", access: "#b5a2f5", good: "#6fd3a5", failed: "#f07e83", white: "#f1f5f4"
};

const hexColor = (value: number) => Cesium.Color.fromBytes((value >> 16) & 255, (value >> 8) & 255, value & 255, 255);
const cssColor = (value: string, alpha = 1) => Cesium.Color.fromCssColorString(value)!.withAlpha(alpha);
const colorForRoad = (state: SceneRoadState) => cssColor(state === "closed" ? palette.closed : state === "partial" ? palette.partial : state === "reduced" ? palette.reduced : state === "unavailable" ? palette.unavailable : palette.road);
const ORIGIN = Cesium.Cartesian3.fromDegrees(0, 0, 0);
const ENU = Cesium.Transforms.eastNorthUpToFixedFrame(ORIGIN);

/** Display coordinates remain local and fictional; ENU is only Cesium's stable render frame. */
function localMatrix(x: number, north: number, up: number, sx: number, sy: number, sz: number, heading = 0) {
  const translation = new Cesium.Cartesian3(x, north, up);
  const rotation = Cesium.Quaternion.fromAxisAngle(Cesium.Cartesian3.UNIT_Z, heading);
  const scale = new Cesium.Cartesian3(sx, sy, sz);
  const local = Cesium.Matrix4.fromTranslationQuaternionRotationScale(translation, rotation, scale, new Cesium.Matrix4());
  return Cesium.Matrix4.multiply(ENU, local, new Cesium.Matrix4());
}

function box(position: Cesium.Cartesian3, dimensions: Cesium.Cartesian3, id: FeatureId | string, color: Cesium.Color, heading = 0) {
  return new Cesium.GeometryInstance({
    id,
    geometry: Cesium.BoxGeometry.fromDimensions({ dimensions, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }),
    modelMatrix: localMatrix(position.x, position.y, position.z, 1, 1, 1, heading),
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) }
  });
}

function boxAt(x: number, north: number, up: number, width: number, depth: number, height: number, id: FeatureId | string, color: Cesium.Color, heading = 0) {
  return box(new Cesium.Cartesian3(x, north, up), new Cesium.Cartesian3(width, depth, height), id, color, heading);
}

function lineInstances(roads: SceneRoad[], thickness: number, height: number, color: (road: SceneRoad) => Cesium.Color, featureKind: Feature["kind"] = "road") {
  const instances: Cesium.GeometryInstance[] = [];
  for (const road of roads) {
    const ax = road.fromPoint.x; const an = -road.fromPoint.z;
    const bx = road.toPoint.x; const bn = -road.toPoint.z;
    const dx = bx - ax; const dn = bn - an;
    const length = Math.hypot(dx, dn);
    if (!length) continue;
    const heading = Math.atan2(dx, dn);
    instances.push(boxAt((ax + bx) / 2, (an + bn) / 2, height, thickness, length, featureKind === "road" ? 0.12 : 0.045, `cascade:${featureKind}:${road.selectionId}`, color(road), heading));
  }
  return instances;
}

function addPrimitive(viewer: Cesium.Viewer, instances: Cesium.GeometryInstance[], translucent = false) {
  if (!instances.length) return viewer.scene.primitives.add(new Cesium.Primitive({ geometryInstances: [], appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent }) }));
  return viewer.scene.primitives.add(new Cesium.Primitive({
    geometryInstances: instances,
    appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent, closed: true }),
    asynchronous: true,
    allowPicking: true,
    releaseGeometryInstances: true,
    vertexCacheOptimize: true,
    interleave: true
  }));
}

function buildingInstances(positions: Record<string, DisplayPoint>) {
  const lots = createSyntheticBuildings(positions);
  const body: Cesium.GeometryInstance[] = []; const detail: Cesium.GeometryInstance[] = []; const windows: Cesium.GeometryInstance[] = []; const trees: Cesium.GeometryInstance[] = [];
  for (const building of lots) {
    const { x, z } = building.position; const north = -z; const heading = -building.rotation;
    const bodyColor = hexColor(building.tone);
    const family = building.family;
    const bodyGeometry = family === "tower"
      ? new Cesium.CylinderGeometry({ length: building.height, topRadius: building.width * 0.42, bottomRadius: building.width * 0.52, slices: 8, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT })
      : Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(building.width, building.depth, building.height), vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
    body.push(new Cesium.GeometryInstance({ id: `building:${building.id}`, geometry: bodyGeometry, modelMatrix: localMatrix(x, north, building.height / 2, 1, 1, 1, heading), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(bodyColor) } }));
    detail.push(boxAt(x, north, 0.09, building.width * 1.08, building.depth * 1.08, 0.18, `podium:${building.id}`, cssColor("#354348"), heading));
    if (family === "stepped" || family === "tower") detail.push(boxAt(x + building.width * 0.07, north, building.height * 0.82, building.width * 0.7, building.depth * 0.72, building.height * 0.22, `setback:${building.id}`, cssColor("#65706e"), heading));
    if (family === "courtyard") {
      detail.push(boxAt(x, north, building.height + 0.025, building.width * 0.7, building.depth * 0.7, 0.05, `courtyard:${building.id}`, cssColor("#26373a"), heading));
      detail.push(boxAt(x, north, building.height + 0.06, building.width * 0.32, building.depth * 0.32, 0.04, `courtyard-light:${building.id}`, cssColor("#8b9b8c"), heading));
    }
    if (family === "sawtooth") {
      for (let saw = 0; saw < 3; saw += 1) detail.push(boxAt(x, north - building.depth * 0.33 + saw * building.depth * 0.33, building.height + 0.06, building.width * 0.96, building.depth * 0.16, 0.12, `sawtooth:${building.id}:${saw}`, cssColor(saw % 2 ? "#66716e" : "#83877f"), heading));
    }
    const floors = Math.min(building.stories, 16); const bays = Math.max(2, Math.min(5, Math.floor(building.width * 1.85)));
    for (let floor = 0; floor < floors; floor += 1) {
      const up = 0.25 + (floor + 0.5) * Math.max(building.height - 0.28, 0.2) / floors;
      for (let bay = 0; bay < bays; bay += 1) {
        const u = ((bay + 0.5) / bays - 0.5) * building.width * 0.78;
        const lit = ((building.id.length * 31 + floor * 17 + bay * 13) % 7) === 0;
        const glass = cssColor(lit ? "#b49c70" : "#35474a", lit ? 0.96 : 1);
        for (const side of [-1, 1]) {
          const offset = new Cesium.Cartesian3(u, side * building.depth * 0.505, up);
          windows.push(boxAt(x + offset.x, north + offset.y, offset.z, building.width / bays * 0.46, 0.035, 0.075, `window:${building.id}:${floor}:${bay}:f${side}`, glass, heading));
        }
        for (const side of [-1, 1]) {
          const offset = new Cesium.Cartesian3(side * building.width * 0.505, (bay % 2 === 0 ? -1 : 1) * building.depth * 0.2, up);
          windows.push(boxAt(x + offset.x, north + offset.y, offset.z, 0.035, building.depth * 0.25, 0.075, `window:${building.id}:${floor}:${bay}:s${side}`, glass, heading));
        }
      }
    }
  }
  const blocks = [...new Set(lots.map((building) => building.blockId))];
  for (const [index, block] of blocks.entries()) {
    const building = lots.find((lot) => lot.blockId === block)!;
    const x = building.position.x + 2.05; const north = -building.position.z + 2.2;
    const treeColor = cssColor(index % 3 === 0 ? "#66816f" : "#4e6b5d");
    const crown = new Cesium.CylinderGeometry({ length: 1.25, topRadius: 0.02, bottomRadius: 0.42, slices: 7, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
    trees.push(new Cesium.GeometryInstance({ id: `tree:${block}`, geometry: crown, modelMatrix: localMatrix(x, north, 1.23, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(treeColor) } }));
    trees.push(boxAt(x, north, 0.34, 0.1, 0.1, 0.58, `trunk:${block}`, cssColor("#75624d")));
  }
  return { lots, body, detail, windows, trees };
}

function makeCity(viewer: Cesium.Viewer, input: ScenarioInput, positions: Record<string, DisplayPoint>, componentPositions: Record<string, DisplayPoint>, model: ReturnType<typeof createCitySceneModel>): SceneBatches {
  const scene = viewer.scene; scene.backgroundColor = Cesium.Color.fromCssColorString(palette.ground)!; scene.globe.show = false; if (scene.skyBox) scene.skyBox.show = true; if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
  scene.fog.enabled = true; scene.fog.density = 0.00000025; scene.requestRenderMode = true; scene.maximumRenderTimeChange = Number.POSITIVE_INFINITY;
  scene.screenSpaceCameraController.minimumZoomDistance = 22; scene.screenSpaceCameraController.maximumZoomDistance = 125;
  scene.screenSpaceCameraController.enableTranslate = false;
  const architecture = buildingInstances(positions);
  const ground = [boxAt(0, 0, -0.42, 76, 50, 0.45, "ground", cssColor("#131f23"))];
  const sidewalk = architecture.lots.map((lot) => boxAt(lot.position.x, -lot.position.z, -0.15, lot.width * 1.45, lot.depth * 1.48, 0.09, `sidewalk:${lot.id}`, cssColor("#29383a"), -lot.rotation));
  const roads = lineInstances(model.roads, 0.78, -0.06, () => cssColor(palette.road));
  const roadMarkings = lineInstances(model.roads.filter((road) => road.roadClass !== "local"), 0.045, 0.02, () => cssColor("#a5aaa0", 0.72));
  const routeInstances = lineInstances(model.roads, 0.15, 0.12, (road) => cssColor(road.routeChanged ? palette.partial : palette.transport, 0));
  const flowInstances = lineInstances(model.roads, 0.11, 0.085, () => cssColor(palette.transport, 0));
  const bridgeDetail: Cesium.GeometryInstance[] = [];
  for (const road of model.roads.filter((item) => item.roadClass === "bridge")) {
    const ax = road.fromPoint.x; const an = -road.fromPoint.z; const bx = road.toPoint.x; const bn = -road.toPoint.z;
    const dx = bx - ax; const dn = bn - an; const length = Math.hypot(dx, dn); const heading = Math.atan2(dx, dn);
    for (const side of [-1, 1]) bridgeDetail.push(boxAt((ax + bx) / 2 + side * Math.cos(heading) * 0.36, (an + bn) / 2 - side * Math.sin(heading) * 0.36, 0.27, 0.12, length, 0.32, `bridge-rail:${road.id}:${side}`, cssColor("#708184"), heading));
    for (const fraction of [0.25, 0.75]) bridgeDetail.push(boxAt(ax + dx * fraction, an + dn * fraction, -0.4, 0.26, 0.3, 0.85, `bridge-pier:${road.id}:${fraction}`, cssColor("#59686a"), heading));
  }
  const groundBatch = addPrimitive(viewer, ground);
  const roadBatch = addPrimitive(viewer, [...roads, ...roadMarkings, ...bridgeDetail]);
  const bodyBatch = addPrimitive(viewer, architecture.body);
  const detailBatch = addPrimitive(viewer, [...sidewalk, ...architecture.detail, ...architecture.trees]);
  const windowBatch = addPrimitive(viewer, architecture.windows);
  const routeBatch = addPrimitive(viewer, routeInstances, true);
  const flowBatch = addPrimitive(viewer, flowInstances, true);
  const pointFor = (point: { x: number; y: number; z: number }) => new Cesium.Cartesian3(point.x, -point.z, point.y);
  const nodeItems = model.nodes.map((node) => {
    const p = pointFor(node.position);
    return new Cesium.GeometryInstance({ id: `cascade:node:${node.id}`, geometry: new Cesium.SphereGeometry({ radius: 0.25, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }), modelMatrix: localMatrix(p.x, p.y, 0.48, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor("#9aadb0")) } });
  });
  const componentInstanceIds = new Map<string, string[]>();
  const componentItems = input.components.flatMap((component) => {
    const point = componentPositions[component.id]; if (!point) return [];
    const p = displayToScene(point); const pos = pointFor(p); const id = `cascade:component:${component.id}`;
    if (component.kind === "substation") {
      const transformer = new Cesium.CylinderGeometry({ length: 0.62, topRadius: 0.3, bottomRadius: 0.35, slices: 10, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
      const insulator = new Cesium.CylinderGeometry({ length: 0.32, topRadius: 0.07, bottomRadius: 0.11, slices: 8, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
      const transformerIds = [-0.38, 0.38].map((_, index) => `${id}:transformer:${index}`);
      const insulatorIds = [-0.52, -0.17, 0.17, 0.52].map((_, index) => `${id}:insulator:${index}`);
      componentInstanceIds.set(component.id, [id, ...transformerIds, ...insulatorIds]);
      return [boxAt(pos.x, pos.y, 0.07, 1.5, 1.25, 0.14, id, cssColor("#695a49")),
        ...[-0.38, 0.38].map((offset, index) => new Cesium.GeometryInstance({ id: transformerIds[index], geometry: transformer, modelMatrix: localMatrix(pos.x + offset, pos.y, 0.48, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor(palette.power)) } })),
        ...[-0.52, -0.17, 0.17, 0.52].map((offset, index) => new Cesium.GeometryInstance({ id: insulatorIds[index], geometry: insulator, modelMatrix: localMatrix(pos.x + offset, pos.y - 0.48, 0.82, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor("#d7d0b6")) } }))];
    }
    const mast = new Cesium.CylinderGeometry({ length: 1.25, topRadius: 0.045, bottomRadius: 0.07, slices: 8, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
    const signal = Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(0.28, 0.24, 0.62), vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT });
    const signalIds = [id, `${id}:cabinet`, `${id}:lamp:0`, `${id}:lamp:1`, `${id}:lamp:2`];
    componentInstanceIds.set(component.id, signalIds);
    return [new Cesium.GeometryInstance({ id, geometry: mast, modelMatrix: localMatrix(pos.x, pos.y, 0.64, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor("#899392")) } }),
      new Cesium.GeometryInstance({ id: signalIds[1], geometry: signal, modelMatrix: localMatrix(pos.x + 0.13, pos.y, 1.19, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor(palette.power)) } }),
      ...[1.02, 1.19, 1.36].map((height, index) => new Cesium.GeometryInstance({ id: signalIds[index + 2], geometry: new Cesium.SphereGeometry({ radius: 0.055, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }), modelMatrix: localMatrix(pos.x + 0.13, pos.y + 0.127, height, 1, 1, 1), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(cssColor(index === 0 ? palette.failed : "#a9d6a9")) } }))];
  });
  const facilityItems = model.facilities.flatMap((facility) => {
    const p = pointFor(facility.position);
    return [boxAt(p.x, p.y, 0.67, 0.84, 0.84, 1.25, `cascade:facility:${facility.id}`, cssColor("#9486c5")), boxAt(p.x, p.y, 1.27, 0.54, 0.1, 0.11, `facility-sign:${facility.id}`, cssColor(palette.white)), boxAt(p.x, p.y, 1.27, 0.1, 0.54, 0.11, `facility-sign-v:${facility.id}`, cssColor(palette.white))];
  });
  for (const component of input.components.filter((item) => item.kind === "substation")) {
    const point = componentPositions[component.id]; if (!point) continue;
    const p = pointFor(displayToScene(point));
    viewer.entities.add({ id: `cascade:component:${component.id}`, position: Cesium.Matrix4.multiplyByPoint(ENU, new Cesium.Cartesian3(p.x, p.y, 1.05), new Cesium.Cartesian3()), label: { text: component.id, font: "11px ui-monospace, monospace", fillColor: cssColor(palette.white), outlineColor: cssColor(palette.ground), outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, showBackground: true, backgroundColor: cssColor("#111a20", 0.9), backgroundPadding: new Cesium.Cartesian2(5, 3), pixelOffset: new Cesium.Cartesian2(component.id === "P-EAST" ? -58 : 0, -12), verticalOrigin: Cesium.VerticalOrigin.BOTTOM, disableDepthTestDistance: 50000 } });
  }
  for (const facility of model.facilities) {
    const p = pointFor(facility.position);
    const displayLabel = facility.id.replace(/^FACILITY-/, "").replaceAll("-", " ");
    const hospitalLabelOffset = window.innerWidth < 600 ? 0 : 70;
    viewer.entities.add({ id: `cascade:facility:${facility.id}`, position: Cesium.Matrix4.multiplyByPoint(ENU, new Cesium.Cartesian3(p.x, p.y, 1.8), new Cesium.Cartesian3()), label: { text: displayLabel, font: "11px ui-monospace, monospace", fillColor: cssColor(palette.white), outlineColor: cssColor(palette.ground), outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, showBackground: true, backgroundColor: cssColor("#111a20", 0.9), backgroundPadding: new Cesium.Cartesian2(5, 3), pixelOffset: new Cesium.Cartesian2(facility.id === "FACILITY-HARBOR-HOSPITAL" ? hospitalLabelOffset : 0, -12), verticalOrigin: Cesium.VerticalOrigin.BOTTOM, disableDepthTestDistance: 50000 } });
  }
  const powerBatch = addPrimitive(viewer, [...nodeItems, ...componentItems, ...facilityItems]);
  const zoneEntities = model.zones.map((zone) => {
    const p = pointFor(zone.position);
    return viewer.entities.add({ id: `zone:${zone.zoneId}`, position: Cesium.Matrix4.multiplyByPoint(ENU, new Cesium.Cartesian3(p.x, p.y, 0.38), new Cesium.Cartesian3()), ellipse: { semiMajorAxis: 1.05, semiMinorAxis: 1.05, height: 0.38, outline: true, outlineColor: cssColor(zone.state === "breached" ? palette.failed : palette.access), outlineWidth: 3, material: Cesium.Color.TRANSPARENT }, properties: { feature: { id: zone.zoneId, kind: "zone" } } });
  });
  const demandEntities = input.demandPairs.map((pair) => {
    const node = model.nodes.find((item) => item.id === pair.origin); if (!node) return null;
    const p = pointFor(node.position);
    return viewer.entities.add({ id: `demand:${pair.id}`, position: Cesium.Matrix4.multiplyByPoint(ENU, new Cesium.Cartesian3(p.x, p.y, 0.32), new Cesium.Cartesian3()), ellipse: { semiMajorAxis: 0.53 + Math.min(pair.vehiclesPerHour, 400) / 450, semiMinorAxis: 0.53 + Math.min(pair.vehiclesPerHour, 400) / 450, height: 0.32, outline: true, outlineColor: cssColor("#91a8b4", 0.85), outlineWidth: 2, material: Cesium.Color.TRANSPARENT }, properties: { demandPairId: pair.id, vehiclesPerHour: pair.vehiclesPerHour } });
  }).filter((entity): entity is Cesium.Entity => entity !== null);
  const groups = [groundBatch, roadBatch, bodyBatch, detailBatch, windowBatch, routeBatch, flowBatch, powerBatch];
  const apply = (next: ReturnType<typeof createCitySceneModel>, layers: SceneLayers, selection: Feature, routeFilter: string, view: SceneView) => {
    const attrs = (primitive: Cesium.Primitive, id: FeatureId | string, color: Cesium.Color) => {
      if (!primitive.ready) return;
      const attr = primitive.getGeometryInstanceAttributes(id);
      if (attr?.color) attr.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attr.color);
    };
    roadBatch.show = layers.has("transport"); routeBatch.show = layers.has("transport"); flowBatch.show = layers.has("transport");
    powerBatch.show = layers.has("power");
    for (const road of next.roads) {
      attrs(roadBatch, `cascade:road:${road.selectionId}`, colorForRoad(road.state));
      attrs(routeBatch, `cascade:road:${road.selectionId}`, cssColor(view === "mitigated" ? palette.good : road.routeChanged ? palette.partial : palette.transport, routeBatch.show && road.routeFlows.length > 0 && (routeFilter === "all" || road.routeFlows.some((flow) => flow.demandPairId === routeFilter)) ? 0.92 : 0));
      attrs(flowBatch, `cascade:road:${road.selectionId}`, cssColor(palette.transport, flowBatch.show && road.flowVehiclesPerHour > 0 ? 0.68 : 0));
    }
    for (const [index, entity] of zoneEntities.entries()) { entity.show = layers.has("access"); const zone = next.zones[index]; if (zone && entity.ellipse) entity.ellipse.outlineColor = new Cesium.ConstantProperty(cssColor(zone.state === "breached" ? palette.failed : palette.access)); }
    for (const entity of demandEntities) entity.show = layers.has("demand");
    for (const component of next.components) for (const instanceId of componentInstanceIds.get(component.id) ?? [`cascade:component:${component.id}`]) attrs(powerBatch, instanceId, cssColor(component.state === "failed" ? palette.failed : component.state === "restored" ? palette.good : palette.power));
    const selectionId = selection.id;
    for (const road of next.roads) if (selection.kind === "road" && road.arcIds.includes(selectionId)) attrs(roadBatch, `cascade:road:${road.selectionId}`, cssColor("#f3e7c2"));
    scene.requestRender();
  };
  const resetCamera = () => {
    viewer.camera.lookAt(ORIGIN, new Cesium.HeadingPitchRange(0.22, -0.82, 54));
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); scene.requestRender();
  };
  resetCamera();
  const update = (next: ReturnType<typeof createCitySceneModel>, layers: SceneLayers, selection: Feature, routeFilter: string, view: SceneView) => apply(next, layers, selection, routeFilter, view);
  return { viewer, groups, road: roadBatch, routes: routeBatch, flows: flowBatch, power: powerBatch, access: roadBatch, demand: bodyBatch, componentInstanceIds, resetCamera, update, render: () => scene.requestRender() };
}

function zoneDecisionSummary(zone: SceneZone) {
  const delta = zone.minutes === null ? "unreachable" : `${Math.abs(zone.minutes - zone.targetMinutes).toFixed(3)} min ${zone.minutes > zone.targetMinutes ? "over" : "under"} target`;
  const access = (minutes: number | null, breach: boolean) => `${minutes === null ? "unreachable" : `${minutes.toFixed(3)} min`} (${breach ? "target missed" : "target met"})`;
  return `${zone.comparison}: ${zone.change.replaceAll("_", " ")} · baseline ${access(zone.baselineMinutes, zone.baselineBreach)} · disruption ${access(zone.disruptedMinutes, zone.disruptedBreach)} · current ${delta}`;
}

export function CityScene({ input, positions, componentPositions, simulation, active, baseline, view, selectedCandidateId, layers, selection, onSelect, onFallback }: {
  input: ScenarioInput; positions: Record<string, DisplayPoint>; componentPositions: Record<string, DisplayPoint>; simulation: SimulationResult | null; active: RunResult | null; baseline: RunResult | undefined;
  view: SceneView; selectedCandidateId: string | null; layers: SceneLayers; selection: Feature; onSelect: (feature: Feature) => void; onFallback: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null); const batchesRef = useRef<SceneBatches | null>(null); const appRef = useRef<ReturnType<typeof createApplication> | null>(null); const firstFrameAt = useRef<number | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null); const [routeFilter, setRouteFilter] = useState("all"); const [adaptiveResolution, setAdaptiveResolution] = useState(false);
  const model = useMemo(() => simulation && active ? createCitySceneModel(input, positions, componentPositions, simulation, active, view, selectedCandidateId ?? "") : null, [input, positions, componentPositions, simulation, active, view, selectedCandidateId]);
  const modelRef = useRef(model); modelRef.current = model;
  const layerRef = useRef(layers); layerRef.current = layers; const selectionRef = useRef(selection); selectionRef.current = selection; const routeFilterRef = useRef(routeFilter); routeFilterRef.current = routeFilter; const viewRef = useRef(view); viewRef.current = view;
  const adaptiveResolutionRef = useRef(adaptiveResolution); adaptiveResolutionRef.current = adaptiveResolution;
  const cameraMovingRef = useRef(false);
  useEffect(() => {
    const host = hostRef.current; if (!host) return;
    let cancelled = false;
    let activeApp: ReturnType<typeof createApplication> | null = null;
    let credits: HTMLDivElement | null = null;
    const app = createApplication({
      createScene({ defer }) {
        credits = document.createElement("div"); credits.className = "city-scene-credits"; credits.setAttribute("aria-label", "Renderer attribution"); host.append(credits);
        Cesium.Ion.defaultAccessToken = "";
        Cesium.CreditDisplay.cesiumCredit = new Cesium.Credit('<a href="https://cesium.com/" target="_blank" rel="noreferrer">CesiumJS</a>', true);
        const viewer = createApplicationViewer({ container: host, creditContainer: credits });
        viewer.useBrowserRecommendedResolution = false;
        viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2) / (window.devicePixelRatio || 1);
        const webgl2 = viewer.canvas.getContext("webgl2") !== null;
        viewer.scene.msaaSamples = webgl2 ? 4 : 1;
        viewer.scene.postProcessStages.fxaa.enabled = !webgl2;
        viewer.imageryLayers.removeAll(true);
        viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
        viewer.scene.globe.show = false; if (viewer.scene.skyBox) viewer.scene.skyBox.show = true; if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = false; viewer.scene.backgroundColor = Cesium.Color.fromCssColorString(palette.ground)!;
        viewer.canvas.className = "city-scene-canvas"; viewer.canvas.setAttribute("aria-label", "Interactive three-dimensional synthetic Harbor Loop city");
        const syncResolution = () => {
          const dpr = window.devicePixelRatio || 1;
          const targetScale = Math.min(dpr, 2) / dpr;
          viewer.resolutionScale = adaptiveResolutionRef.current && cameraMovingRef.current ? 1 / dpr : targetScale;
          const element = hostRef.current;
          if (element) {
            element.dataset.devicePixelRatio = String(window.devicePixelRatio || 1);
            element.dataset.resolutionScale = String(viewer.resolutionScale);
            element.dataset.useBrowserRecommendedResolution = String(viewer.useBrowserRecommendedResolution);
            element.dataset.msaaSamples = String(viewer.scene.msaaSamples);
            element.dataset.fxaaEnabled = String(viewer.scene.postProcessStages.fxaa.enabled);
            element.dataset.requestRenderMode = String(viewer.scene.requestRenderMode);
          }
          viewer.scene.requestRender();
        };
        const onMoveStart = () => { cameraMovingRef.current = true; syncResolution(); };
        const onMoveEnd = () => { cameraMovingRef.current = false; syncResolution(); };
        let idleTimer: number | undefined;
        const onCameraChanged = () => {
          cameraMovingRef.current = true;
          syncResolution();
          window.clearTimeout(idleTimer);
          idleTimer = window.setTimeout(() => { cameraMovingRef.current = false; syncResolution(); }, 220);
        };
        const onPointerDown = () => { cameraMovingRef.current = true; syncResolution(); };
        const onPointerIdle = () => {
          window.clearTimeout(idleTimer);
          idleTimer = window.setTimeout(() => { cameraMovingRef.current = false; syncResolution(); }, 220);
        };
        viewer.camera.moveStart.addEventListener(onMoveStart);
        viewer.camera.moveEnd.addEventListener(onMoveEnd);
        viewer.camera.changed.addEventListener(onCameraChanged);
        viewer.canvas.addEventListener("pointerdown", onPointerDown);
        viewer.canvas.addEventListener("pointerup", onPointerIdle);
        viewer.canvas.addEventListener("pointercancel", onPointerIdle);
        viewer.canvas.addEventListener("wheel", onCameraChanged, { passive: true });
        const onResize = () => syncResolution();
        window.addEventListener("resize", onResize);
        defer(() => {
          viewer.camera.moveStart.removeEventListener(onMoveStart);
          viewer.camera.moveEnd.removeEventListener(onMoveEnd);
          viewer.camera.changed.removeEventListener(onCameraChanged);
          viewer.canvas.removeEventListener("pointerdown", onPointerDown);
          viewer.canvas.removeEventListener("pointerup", onPointerIdle);
          viewer.canvas.removeEventListener("pointercancel", onPointerIdle);
          viewer.canvas.removeEventListener("wheel", onCameraChanged);
          window.clearTimeout(idleTimer);
          window.removeEventListener("resize", onResize);
        });
        syncResolution();
        defer(() => { if (!viewer.isDestroyed()) viewer.destroy(); });
        return { viewer };
      },
      createControls({ scene, defer }) {
        const viewer = scene.viewer; viewer.scene.screenSpaceCameraController.enableRotate = true; viewer.scene.screenSpaceCameraController.enableZoom = true; viewer.scene.screenSpaceCameraController.enableTilt = true; viewer.scene.screenSpaceCameraController.enableLook = false; viewer.scene.screenSpaceCameraController.enableTranslate = false;
        const reset = () => { viewer.camera.lookAt(ORIGIN, new Cesium.HeadingPitchRange(0.22, -0.82, 54)); viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); viewer.scene.requestRender(); };
        defer(() => { viewer.scene.screenSpaceCameraController.enableRotate = false; }); return { resetCamera: reset };
      },
      createData({ scene, controls, defer }) {
        const initial = modelRef.current; if (!initial) throw new Error("Simulation results are not available for the 3D city.");
        const data = makeCity(scene.viewer, input, positions, componentPositions, initial); batchesRef.current = data;
        defer(() => { batchesRef.current = null; for (const primitive of data.groups) if (!primitive.isDestroyed()) scene.viewer.scene.primitives.remove(primitive); scene.viewer.entities.removeAll(); });
        return data;
      },
      createTools({ scene, data, defer }) {
        const sceneData = data as SceneBatches;
        let initialStateApplied = false;
        const handler = new Cesium.ScreenSpaceEventHandler(scene.viewer.canvas);
        handler.setInputAction((movement: { position: Cesium.Cartesian2 }) => {
          const hit = scene.viewer.scene.pick(movement.position);
          const raw = hit && "id" in hit ? (hit as { id: unknown }).id : undefined;
          const id = typeof raw === "string" ? raw : raw && typeof raw === "object" && "id" in raw ? String((raw as { id: unknown }).id) : "";
          const prefix = id.startsWith("cascade:") ? id.slice("cascade:".length) : id;
          const [kind, ...rest] = prefix.split(":");
          const featureId = rest.join(":");
          if (kind && ["road", "node", "component", "facility"].includes(kind) && featureId) {
            const canonicalId = kind === "component" ? input.components.find((component) => featureId === component.id || featureId.startsWith(`${component.id}:`))?.id ?? featureId : featureId;
            onSelect({ id: canonicalId, kind: kind as Feature["kind"] });
          }
          else if (id.startsWith("zone:")) onSelect({ id: id.slice(5), kind: "zone" });
          else if (id.startsWith("building:")) onSelect({ id, kind: "decoration" });
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
        defer(() => handler.destroy());
        const postRender = () => {
          const hostElement = hostRef.current; if (!hostElement) return;
          hostElement.dataset.postRenderFrames = String(Number(hostElement.dataset.postRenderFrames ?? 0) + 1);
          hostElement.dataset.sceneCommandCount = String(scene.viewer.scene.frameState.commandList.length);
          hostElement.dataset.devicePixelRatio = String(window.devicePixelRatio || 1);
          hostElement.dataset.resolutionScale = String(scene.viewer.resolutionScale);
          hostElement.dataset.useBrowserRecommendedResolution = String(scene.viewer.useBrowserRecommendedResolution);
          hostElement.dataset.msaaSamples = String(scene.viewer.scene.msaaSamples);
          hostElement.dataset.fxaaEnabled = String(scene.viewer.scene.postProcessStages.fxaa.enabled);
          hostElement.dataset.requestRenderMode = String(scene.viewer.scene.requestRenderMode);
          const batches = batchesRef.current; if (!batches) return;
          const model = modelRef.current; if (!model) return;
          if (!initialStateApplied && sceneData.groups.every((primitive: Cesium.Primitive) => primitive.ready)) {
            data.update(model, layerRef.current, selectionRef.current, routeFilterRef.current, viewRef.current); initialStateApplied = true;
          }
          hostElement.dataset.primitiveGroups = String(data.groups.length); hostElement.dataset.visibleDemandMarkers = layerRef.current.has("demand") ? String(input.demandPairs.length) : "0";
          if (firstFrameAt.current === null) { firstFrameAt.current = performance.now(); hostElement.dataset.firstStateRenderMs = (firstFrameAt.current - sceneStart).toFixed(2); }
        };
        const sceneStart = performance.now(); scene.viewer.scene.postRender.addEventListener(postRender);
        defer(() => { scene.viewer.scene.postRender.removeEventListener(postRender); });
        return {};
      }
    });
    activeApp = app; appRef.current = app;
    app.start().then((components) => {
      if (cancelled) { void app.destroy(); return; }
      if (!hostRef.current) return;
      const data = components.data as SceneBatches;
      batchesRef.current = data; data.update(modelRef.current!, layerRef.current, selectionRef.current, routeFilterRef.current, viewRef.current); data.render(); setWebglError(null);
      const lots = createSyntheticBuildings(positions); host.dataset.buildingCount = String(lots.length); host.dataset.buildingSignature = syntheticBuildingSignature(lots); host.dataset.architectureFamilies = [...new Set(lots.map((building) => building.family))].sort().join(",");
    }).catch((error: unknown) => { if (!cancelled && hostRef.current) setWebglError(error instanceof Error ? error.message : "Cesium could not initialize in this browser."); });
    return () => { cancelled = true; if (activeApp) void activeApp.destroy(); if (appRef.current === app) appRef.current = null; credits?.remove(); };
  }, [input, positions, componentPositions, onSelect]);
  useEffect(() => {
    if (!model || !active || !baseline) return;
    if (routeFilter !== "all" && !active.assignment.routeFlows.some((route) => route.demandPairId === routeFilter)) setRouteFilter("all");
    const data = batchesRef.current; if (!data) return; data.update(model, layers, selection, routeFilter, view);
    const host = hostRef.current; if (host) { host.dataset.activeRouteFilter = routeFilter; host.dataset.activeScenario = model.scenarioId; host.dataset.view = view; host.dataset.routeEdges = String(model.routeEdgeIds.length); host.dataset.changedRouteEdges = String(model.changedRouteEdgeIds.length); }
  }, [model, active, baseline, view, layers, selection, input, routeFilter]);

  useEffect(() => {
    const viewer = batchesRef.current?.viewer;
    if (!viewer || viewer.isDestroyed()) return;
    const dpr = window.devicePixelRatio || 1;
    viewer.resolutionScale = adaptiveResolution && cameraMovingRef.current ? 1 / dpr : Math.min(dpr, 2) / dpr;
    const host = hostRef.current;
    if (host) host.dataset.resolutionScale = String(viewer.resolutionScale);
    viewer.scene.requestRender();
  }, [adaptiveResolution]);

  const selectedRoad = selection.kind === "road" ? model?.roads.find((road) => road.arcIds.includes(selection.id)) : undefined;
  const selectedComponent = selection.kind === "component" ? model?.components.find((item) => item.id === selection.id) : undefined;
  const selectedZone = selection.kind === "zone" ? model?.zones.find((item) => item.zoneId === selection.id) : undefined;
  const selectedFacility = selection.kind === "facility" ? model?.facilities.find((item) => item.id === selection.id) : undefined;
  const selectedNode = selection.kind === "node" ? model?.nodes.find((item) => item.id === selection.id) : undefined;
  const traceIds = selectedRoad?.traceEventIds ?? selectedComponent?.traceEventIds ?? selectedZone?.traceEventIds ?? selectedFacility?.traceEventIds ?? [];
  const selectableFeatures = [
    ...(model?.roads.map((item) => ({ id: item.selectionId, kind: "road" as const, label: item.id })) ?? []),
    ...(model?.nodes.map((item) => ({ id: item.id, kind: "node" as const, label: item.id })) ?? []),
    ...(model?.components.map((item) => ({ id: item.id, kind: "component" as const, label: item.id })) ?? []),
    ...(model?.zones.map((item) => ({ id: item.zoneId, kind: "zone" as const, label: item.zoneId })) ?? []),
    ...(model?.facilities.map((item) => ({ id: item.id, kind: "facility" as const, label: item.id })) ?? []),
    ...createSyntheticBuildings(positions).map((item) => ({ id: `building:${item.id}`, kind: "decoration" as const, label: `Illustrative building ${item.id}` }))
  ];
  const selectedFeatureValue = selection.id ? `${selection.kind}:${selection.id}` : "";
  return <div className="city-scene-wrap" role="group" aria-label="Three-dimensional synthetic city view">
    {webglError ? <div className="webgl-fallback" role="alert"><strong>3D view unavailable</strong><span>{webglError}</span><span>The offline schematic and simulation controls remain available.</span><button type="button" className="button button-quiet" onClick={onFallback}>Return to 2D schematic</button></div> : <>
      <div className="scene-viewer-area">
        <div ref={hostRef} className="city-scene-host" data-testid="city-scene" data-road-count={model?.counts.physicalRoads ?? 0} data-arc-count={model?.counts.directedArcs ?? 0} data-node-count={model?.counts.intersections ?? 0} data-demand-count={input.demandPairs.length} data-active-scenario={model?.scenarioId ?? ""} data-view={view} data-route-edges={model?.routeEdgeIds.length ?? 0} data-changed-route-edges={model?.changedRouteEdgeIds.length ?? 0} />
        <div className="scene-context"><b>HARBOR LOOP</b><span>Synthetic city — not a real location</span></div>
      </div>
      <div className="scene-dock">
      <div className="scene-selection" aria-live="polite" aria-label="Selected scene record">
        {selectedRoad ? <><b>{selectedRoad.id}</b><span>{selectedRoad.state.replaceAll("_", " ")} · {selectedRoad.arcIds.length} directed arcs</span><span>{selectedRoad.directionalFlows.map((flow) => { const capacity = selectedRoad.effectiveCapacities.find((item) => item.edgeId === flow.edgeId); const priorCapacity = selectedRoad.baselineCapacities.find((item) => item.edgeId === flow.edgeId); const priorFlow = selectedRoad.baselineDirectionalFlows.find((item) => item.edgeId === flow.edgeId); return `${flow.from}→${flow.to} ${flow.vehiclesPerHour.toFixed(0)}/${capacity?.vehiclesPerHour === null ? "—" : (capacity?.vehiclesPerHour ?? 0).toFixed(0)} veh/h flow/capacity (base ${priorFlow?.vehiclesPerHour.toFixed(0) ?? "—"}/${priorCapacity?.vehiclesPerHour.toFixed(0) ?? "—"})`; }).join(" · ")}</span><span>{selectedRoad.routeFlows.map((route) => `${route.demandPairId} ${route.vehiclesPerHour.toFixed(0)} veh/h`).join(" · ") || "No assigned OD routes"}{selectedRoad.routeChanged ? " · route changed from baseline" : " · route pattern unchanged"}</span></>
          : selection.kind === "decoration" ? <><b>Illustrative building</b><span>{selection.id.replace("building:", "")}</span><span>Decorative geometry only · no modeled power, population, occupancy, or structural data</span></>
            : selectedComponent ? <><b>{selectedComponent.id}</b><span>{selectedComponent.kind.replaceAll("_", " ")} · {selectedComponent.state.replaceAll("_", " ")}{selectedComponent.position ? "" : " · no 3D display position"}</span><span>Depends on {selectedComponent.dependsOn.join(", ") || "no upstream asset"}</span></>
            : selectedZone ? <><b>{selectedZone.zoneId}</b><span>{selectedZone.minutes === null ? "unreachable" : `${selectedZone.minutes.toFixed(3)} min`} / {selectedZone.targetMinutes.toFixed(2)} min target</span><span>{selectedZone.state.replaceAll("_", " ")} · {selectedZone.population.toLocaleString("en")} synthetic residents · {selectedZone.facilityId ?? "no facility"}</span></>
              : selectedFacility ? <><b>{selectedFacility.id}</b><span>facility · node {selectedFacility.nodeId}</span></> : selectedNode ? <><b>{selectedNode.id}</b><span>intersection · {input.edges.filter((edge) => edge.from === selectedNode.id || edge.to === selectedNode.id).length} directed arcs</span></> : <><b>Scene data</b><span>{model?.counts.physicalRoads ?? 0} physical roads · active results from simulation engine</span></>}
        {selectedZone && <span>{zoneDecisionSummary(selectedZone)}</span>}{traceIds.length > 0 && <span className="scene-evidence">Trace: {traceIds.slice(0, 3).join(", ")}{traceIds.length > 3 ? ` +${traceIds.length - 3}` : ""}</span>}
      </div>
      <div className="scene-dock-tools"><div className="scene-toolbar"><button type="button" className="scene-control" onClick={() => batchesRef.current?.resetCamera()}>Reset camera</button><span>Drag to orbit · scroll to zoom · right-drag to tilt</span></div>
      <div className="scene-secondary-controls">{selection.id && <button type="button" className="scene-control" onClick={() => onSelect({ id: "", kind: "node" })}>Clear selection</button>}<label className="scene-route-filter"><span>Inspect feature</span><select aria-label="Select scene feature" value={selectedFeatureValue} onChange={(event) => { const feature = selectableFeatures.find((item) => `${item.kind}:${item.id}` === event.target.value); if (feature) onSelect({ id: feature.id, kind: feature.kind }); }}><option value="">Choose feature</option>{selectableFeatures.map((feature) => <option key={`${feature.kind}:${feature.id}`} value={`${feature.kind}:${feature.id}`}>{feature.label}</option>)}</select></label><label className="scene-route-filter"><span>Computed routes</span><select aria-label="Filter computed routes" value={routeFilter} onChange={(event) => setRouteFilter(event.target.value)}><option value="all">All OD pairs</option>{input.demandPairs.map((pair) => <option key={pair.id} value={pair.id}>{pair.id}</option>)}</select></label><label className="scene-adaptive"><input type="checkbox" checked={adaptiveResolution} onChange={(event) => setAdaptiveResolution(event.target.checked)} />Adaptive resolution while moving</label></div></div>
      <div className="scene-legend" aria-label="3D scene legend"><span><i className="legend-road-normal" />Open</span><span><i className="legend-road-reduced" />Capacity reduced</span><span><i className="legend-road-closed" />Closed</span><span><i className="legend-route" />Computed route</span><span><i className="legend-route-changed" />Route changed</span><span><i className="legend-asset" />Infrastructure</span><span><i className="legend-breach" />Target breached</span><span><i className="legend-demand" />Input OD demand</span><span><i className="legend-decoration" />Decorative buildings</span></div>
      <div className="scene-decorative-note">CASCADE-owned synthetic architecture · no terrain or external map tiles</div>
      <div className="scene-asset-attribution">CesiumJS · no remote map data. Stars: <a href="https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50" target="_blank" rel="noreferrer">Yale Bright Star Catalogue / CDS</a> (public domain) · Milky Way: <a href="https://www.eso.org/public/images/eso0932a/" target="_blank" rel="noreferrer">ESO / S. Brunier</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> (image modified)</div>
      </div>
    </>}
  </div>;
}
