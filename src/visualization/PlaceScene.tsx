import { useEffect, useMemo, useRef, useState } from "react";
import * as Cesium from "cesium";
import { createApplication } from "gods-eye-view/application";
import { createApplicationViewer } from "gods-eye-view/application/viewer";
import type { PlaceGraph } from "../place/ingestion";
import { createPlaceSceneContract } from "../place/sceneContract";
import type { RunResult } from "../types";

type View = "baseline" | "outage" | "mitigated";

/** Real-place scene adapter: only snapshot geometry plus engine-derived route/access values enter the scene. */
export function PlaceScene({ graph, active, view, layers, selectedId, onSelect, onLocation, center }: {
  graph: PlaceGraph | null; active: RunResult | null; view: View; layers: Set<string>; selectedId: string; onSelect: (id: string) => void;
  onLocation: (location: { lat: number; lon: number }) => void; center: { lat: number; lon: number };
}) {
  const hostRef = useRef<HTMLDivElement>(null); const viewerRef = useRef<Cesium.Viewer | null>(null); const [error, setError] = useState<string | null>(null); const [imagery, setImagery] = useState("loading"); const [ready, setReady] = useState(false);
  const sceneContract = useMemo(() => graph?.input ? createPlaceSceneContract(graph, active, selectedId) : null, [graph, active, selectedId]);
  const centerRef = useRef(center); centerRef.current = center; const locationCallback = useRef(onLocation); locationCallback.current = onLocation; const selectCallback = useRef(onSelect); selectCallback.current = onSelect;
  useEffect(() => {
    const host = hostRef.current; if (!host) return; let cancelled = false; let credits: HTMLDivElement | null = null; let viewer: Cesium.Viewer | null = null;
    const application = createApplication({
      createScene({ defer }) {
        credits = document.createElement("div"); credits.className = "place-scene-credits"; credits.setAttribute("aria-label", "Map provider attribution"); host.append(credits);
        Cesium.Ion.defaultAccessToken = "";
        const instance = createApplicationViewer({ container: host, creditContainer: credits }); viewer = instance; viewerRef.current = instance;
        instance.useBrowserRecommendedResolution = false;
        instance.resolutionScale = Math.min(window.devicePixelRatio || 1, 2) / (window.devicePixelRatio || 1);
        const webgl2 = instance.canvas.getContext("webgl2") !== null;
        instance.scene.msaaSamples = webgl2 ? 4 : 1; instance.scene.postProcessStages.fxaa.enabled = !webgl2;
        instance.scene.requestRenderMode = true; instance.scene.maximumRenderTimeChange = Infinity;
        instance.terrainProvider = new Cesium.EllipsoidTerrainProvider();
        instance.scene.globe.show = true; instance.scene.globe.baseColor = Cesium.Color.fromCssColorString("#10191f")!;
        instance.scene.globe.depthTestAgainstTerrain = false;
        instance.scene.skyBox && (instance.scene.skyBox.show = false); instance.scene.skyAtmosphere && (instance.scene.skyAtmosphere.show = false);
        instance.scene.backgroundColor = Cesium.Color.fromCssColorString("#0b1116")!;
        instance.canvas.className = "place-scene-canvas"; instance.canvas.setAttribute("aria-label", "Interactive real-place map globe. Click to choose coordinates.");
        const onResize = () => { const dpr = window.devicePixelRatio || 1; instance.resolutionScale = Math.min(dpr, 2) / dpr; instance.scene.requestRender(); };
        window.addEventListener("resize", onResize); defer(() => window.removeEventListener("resize", onResize));
        defer(() => { if (!instance.isDestroyed()) instance.destroy(); if (viewerRef.current === instance) viewerRef.current = null; });
        void Cesium.ArcGisMapServerImageryProvider.fromUrl("https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer")
          .then((provider) => { if (cancelled || instance.isDestroyed()) return; instance.imageryLayers.addImageryProvider(provider); setImagery("Esri World Imagery"); instance.scene.requestRender(); })
          .catch(() => { if (!cancelled) setImagery("imagery unavailable · plain globe fallback"); });
        void Cesium.ArcGISTiledElevationTerrainProvider.fromUrl("https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer")
          .then((provider) => { if (cancelled || instance.isDestroyed()) return; instance.terrainProvider = provider; instance.scene.globe.depthTestAgainstTerrain = true; instance.scene.requestRender(); })
          .catch(() => { if (!cancelled) setImagery((current) => `${current} · terrain unavailable`); });
        instance.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(centerRef.current.lon, centerRef.current.lat, 1800_000) });
        return { viewer: instance };
      },
      createControls({ scene, defer }) {
        const instance = scene.viewer as Cesium.Viewer;
        const controller = instance.scene.screenSpaceCameraController; controller.enableRotate = true; controller.enableZoom = true; controller.enableTilt = true;
        controller.minimumZoomDistance = 300; controller.maximumZoomDistance = 20_000_000;
        const handler = new Cesium.ScreenSpaceEventHandler(instance.canvas);
        handler.setInputAction((movement: { position: Cesium.Cartesian2 }) => {
          if (instance.scene.pick(movement.position)) return;
          const picked = instance.camera.pickEllipsoid(movement.position, instance.scene.globe.ellipsoid); if (!picked) return;
          const cartographic = Cesium.Cartographic.fromCartesian(picked); locationCallback.current({ lat: Cesium.Math.toDegrees(cartographic.latitude), lon: Cesium.Math.toDegrees(cartographic.longitude) });
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
        defer(() => handler.destroy()); return {};
      },
      createData({ scene, defer }) {
        const instance = scene.viewer as Cesium.Viewer;
        defer(() => instance.entities.removeAll()); return {};
      },
      createTools({ scene, defer }) {
        const instance = scene.viewer as Cesium.Viewer;
        const click = new Cesium.ScreenSpaceEventHandler(instance.canvas);
        click.setInputAction((movement: { position: Cesium.Cartesian2 }) => { const hit = instance.scene.pick(movement.position); const id = hit?.id?.properties?.featureId?.getValue?.(); if (typeof id === "string") selectCallback.current(id); }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
        const mountedAt = performance.now(); let postRenderFrames = 0;
        const render = () => { const el = hostRef.current; if (!el || instance.isDestroyed()) return; postRenderFrames += 1; const commandList = (instance.scene as unknown as { frameState?: { commandList?: unknown[] } }).frameState?.commandList; el.dataset.devicePixelRatio = String(window.devicePixelRatio || 1); el.dataset.resolutionScale = String(instance.resolutionScale); el.dataset.requestRenderMode = String(instance.scene.requestRenderMode); el.dataset.canvasWidth = String(instance.canvas.width); el.dataset.canvasClientWidth = String(instance.canvas.clientWidth); el.dataset.canvasHeight = String(instance.canvas.height); el.dataset.canvasClientHeight = String(instance.canvas.clientHeight); el.dataset.postRenderFrames = String(postRenderFrames); el.dataset.firstFrameMs ??= (performance.now() - mountedAt).toFixed(2); el.dataset.entityCount = String(instance.entities.values.length); el.dataset.commandListCount = String(commandList?.length ?? 0); };
        instance.scene.postRender.addEventListener(render); defer(() => { instance.scene.postRender.removeEventListener(render); click.destroy(); }); return {};
      }
    });
    application.start().then(() => { if (cancelled) void application.destroy(); else setReady(true); }).catch((cause: unknown) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Cesium could not initialize."); });
    return () => { cancelled = true; void application.destroy(); credits?.remove(); };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current; if (!ready || !viewer || viewer.isDestroyed()) return;
    const known = viewer.entities.values.filter((entity) => entity.id.startsWith("place-road:") || entity.id.startsWith("place-feature:") || entity.id.startsWith("place-route:") || entity.id.startsWith("place-power-line:"));
    for (const entity of known) viewer.entities.remove(entity);
    if (sceneContract) {
      for (const road of sceneContract.roads) {
        if (!layers.has("transport")) continue;
        const coordinates = road.coordinates.flatMap(([lon, lat]) => [lon, lat]); if (coordinates.length < 4) continue;
        const failed = road.engine.closed; const flowed = (road.engine.flowVehiclesPerHour ?? 0) > 0; const routed = road.engine.onCurrentRoute;
        const selected = selectedId === road.id;
        const entity = viewer.entities.add({ id: `place-road:${road.id}`, polyline: { positions: Cesium.Cartesian3.fromDegreesArray(coordinates), width: selected ? 5 : road.bridge ? 4 : routed ? 3 : 2.4, clampToGround: true, material: selected ? Cesium.Color.WHITE : failed ? Cesium.Color.fromCssColorString("#f1b568")! : routed || flowed ? Cesium.Color.fromCssColorString("#58c7c1")! : Cesium.Color.fromCssColorString("#60767a")! } });
        entity.properties = new Cesium.PropertyBag({ featureId: road.id, featureKind: "road", flowVehiclesPerHour: road.engine.flowVehiclesPerHour, travelTimeMinutes: road.engine.travelTimeMinutes, delayMinutes: road.engine.delayMinutes, engineValueProvenance: road.engine.provenance });
      }
      if (layers.has("power")) for (const line of sceneContract.powerLines) {
        const entity = viewer.entities.add({ id: `place-power-line:${line.id}`, polyline: { positions: Cesium.Cartesian3.fromDegreesArray(line.coordinates.flatMap(([lon, lat]) => [lon, lat])), width: selectedId === line.id ? 5 : 2.5, clampToGround: true, material: Cesium.Color.fromCssColorString("#b49af0")! } });
        entity.properties = new Cesium.PropertyBag({ featureId: line.id, featureKind: "power_line", provenance: line.provenance });
      }
      for (const feature of sceneContract.features.filter((item) => item.kind !== "road" && item.kind !== "power_line")) {
        if (((feature.kind === "component" || feature.kind === "transformer") && !layers.has("power")) || (feature.kind === "zone" && !layers.has("access")) || (feature.kind === "node" && !layers.has("transport"))) continue;
        const failed = feature.status.value === "failed"; const breached = feature.status.value === "breached";
        const isSignal = feature.id.startsWith("osm-signal-");
        const color = failed ? Cesium.Color.fromCssColorString("#f07e83")! : feature.kind === "component" ? Cesium.Color.fromCssColorString(isSignal ? "#58c7c1" : "#f1b568")! : feature.kind === "transformer" ? Cesium.Color.fromCssColorString("#b49af0")! : feature.kind === "facility" ? Cesium.Color.fromCssColorString("#b5a2f5")! : feature.kind === "zone" ? Cesium.Color.fromCssColorString(breached ? "#f07e83" : "#6fd3a5")! : Cesium.Color.fromCssColorString("#58c7c1")!;
        const selected = feature.id === selectedId;
        const showLabel = selected || feature.kind === "facility";
        const entity = viewer.entities.add({ id: `place-feature:${feature.id}`, position: Cesium.Cartesian3.fromDegrees(feature.longitude, feature.latitude), point: { pixelSize: selected ? 16 : feature.kind === "component" ? isSignal ? 6 : 11 : feature.kind === "transformer" ? 8 : feature.kind === "facility" ? 13 : feature.kind === "zone" ? 10 : 7, color: selected ? Cesium.Color.WHITE : color, outlineColor: Cesium.Color.fromCssColorString("#10191f")!, outlineWidth: 2, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND }, label: { show: showLabel, text: feature.label, font: "11px sans-serif", fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.fromCssColorString("#10191f")!, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(9, -8), distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9000), disableDepthTestDistance: 0 } });
        entity.properties = new Cesium.PropertyBag({ featureId: feature.id, featureKind: feature.kind });
      }
      if (layers.has("demand")) for (const route of sceneContract.routeFlows) {
        if (route.coordinates.length < 2) continue;
        const line = viewer.entities.add({ id: `place-route:${route.demandPairId}`, polyline: { positions: Cesium.Cartesian3.fromDegreesArray(route.coordinates.flatMap(([lon, lat]) => [lon, lat])), width: 4, clampToGround: true, material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.fromCssColorString("#b5a2f5")!, dashLength: 12 }) } });
        line.properties = new Cesium.PropertyBag({ featureId: route.edgeIds[0] ?? "", featureKind: "road", demandPairId: route.demandPairId, provenance: route.provenance });
      }
    }
    viewer.scene.requestRender();
  }, [ready, sceneContract, selectedId, view, layers]);

  useEffect(() => {
    const viewer = viewerRef.current; if (!ready || !viewer || viewer.isDestroyed()) return;
    const bbox = graph?.snapshot.bbox;
    const height = bbox ? Math.max((bbox.north - bbox.south) * 111_320, (bbox.east - bbox.west) * 111_320 * Math.cos(center.lat * Math.PI / 180)) * 2.8 : 1_800_000;
    viewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(center.lon, center.lat, Math.max(1200, height)) }); viewer.scene.requestRender();
  }, [ready, graph, center.lat, center.lon]);

  return <div className="place-scene-wrap" role="group" aria-label="Real-place three-dimensional view">
    {error && <div className="place-render-error" role="alert"><strong>3D map unavailable</strong><span>{error}</span><span>Use the real-place 2D network; snapshot calculations remain available.</span></div>}
    <div className="place-scene-host" ref={hostRef} data-testid="place-scene" data-map-imagery={imagery} data-request-render-mode="true" data-contract-version={sceneContract?.version} data-place={sceneContract?.place.name} data-snapshot-sha256={sceneContract?.place.snapshotSha256} />
    <div className="place-globe-hint">Click the globe to set coordinates · no search provider</div>
    <div className="place-imagery-status" role="status">{imagery}</div>
    <div className="place-scene-attribution"><a href="https://www.esri.com/en-us/legal/terms/web-site-service" target="_blank" rel="noreferrer">Esri World Imagery</a> · provider credits visible below · CesiumJS</div>
  </div>;
}
