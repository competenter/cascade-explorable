import React, { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { runScenario, runScenarioComparison, runScenarioSensitivity } from "./application/simulationAdapter";
import type { CandidateResult, CausalTraceEvent, RoadEdge, RunResult, ScenarioComparison, SensitivityCase, ScenarioDefinition, SimulationResult } from "./types";
import { scenarioDocument, scenarioError, scenarioInput } from "./data/scenario";
import { assetUrl } from "./application/assetUrl";
import { DEFAULT_ROUTE, formatHash, parseHash, type Route } from "./explorable/routing";
const ClosureExplorer = lazy(() => import("./ui/ClosureExplorer").then((module) => ({ default: module.ClosureExplorer })));
import "./style.css";

// The static public build (VITE_CASCADE_STATIC=1) is 2D only: no Cesium code, runtime or assets, and no third-party imagery.
const HAS_3D = import.meta.env.VITE_CASCADE_STATIC !== "1";

let cesiumRuntime: Promise<void> | null = null;
function loadCesiumRuntime() {
  if ((globalThis as typeof globalThis & { Cesium?: unknown }).Cesium) return Promise.resolve();
  cesiumRuntime ??= new Promise<void>((resolve, reject) => {
    if (!document.querySelector('link[data-cascade-cesium="true"]')) {
      const style = document.createElement("link"); style.rel = "stylesheet"; style.href = assetUrl("cesium/Widgets/widgets.css"); style.dataset.cascadeCesium = "true"; document.head.append(style);
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-cascade-cesium="true"]');
    const script = existing ?? document.createElement("script");
    const loaded = () => resolve();
    const failed = () => { cesiumRuntime = null; reject(new Error("The bundled Cesium runtime could not be loaded.")); };
    script.addEventListener("load", loaded, { once: true }); script.addEventListener("error", failed, { once: true });
    if (!existing) { script.src = assetUrl("cesium/Cesium.js"); script.dataset.cascadeCesium = "true"; document.head.append(script); }
  });
  return cesiumRuntime;
}

const CityScene = HAS_3D ? lazy(async () => {
  await loadCesiumRuntime();
  return import("./visualization/CityScene").then((module) => ({ default: module.CityScene }));
}) : null;
const PlaceWorkbench = lazy(() => import("./place/PlaceWorkbench").then((module) => ({ default: module.PlaceWorkbench })));

// A lazy chunk can fail to load (the server was stopped, or the app was rebuilt under an open tab). Say so instead of going blank.
class LoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main className="place-empty-state" role="alert"><p>Something went wrong. Please refresh the page and try again.</p><button type="button" className="button button-quiet" onClick={() => location.reload()}>Reload</button></main>;
    return this.props.children;
  }
}

class RendererBoundary extends Component<{ children: ReactNode; onFallback: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div className="webgl-fallback" role="alert"><strong>3D view unavailable</strong><span>The locally bundled Cesium renderer failed to load.</span><span>The offline schematic and simulation controls remain available.</span><button type="button" className="button button-quiet" onClick={this.props.onFallback}>Return to 2D schematic</button></div>;
    return this.props.children;
  }
}

type View = "baseline" | "outage" | "mitigated";
type Layer = "transport" | "power" | "access" | "demand";
export type Feature = { id: string; kind: "road" | "node" | "component" | "zone" | "facility" | "decoration" };
const number = (value: number, digits = 1) => value.toLocaleString("en", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const percent = (value: number) => `${number(value * 100, 0)}%`;
const titleFromId = (id: string) => id.replaceAll("-", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const roadName = (edge: RoadEdge) => edge.segmentId ? `${titleFromId(edge.segmentId)} · ${edge.id.endsWith("-R") ? "reverse" : "forward"}` : titleFromId(edge.id);

function App() {
  const [route, setRouteState] = useState<Route>(() => typeof location !== "undefined" ? parseHash(location.hash) : DEFAULT_ROUTE);
  const [placeOpen, setPlaceOpen] = useState(false);
  // The hash is the source of truth: links, refreshes and the back button all land where they were.
  useEffect(() => {
    const onHash = () => { setRouteState(parseHash(location.hash)); setPlaceOpen(false); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = (next: Route) => {
    const hash = formatHash(next);
    if (typeof location !== "undefined" && hash !== (location.hash === "#" ? "" : location.hash)) {
      if (hash) location.hash = hash; else history.pushState(null, "", location.pathname + location.search);
    }
    setRouteState(next); setPlaceOpen(false);
  };
  const appMode: "synthetic" | "place" | "explore" = placeOpen ? "place" : route.view === "explorer" ? "explore" : "synthetic";
  const setAppMode = (next: "synthetic" | "place" | "explore") => {
    if (next === "place") { setPlaceOpen(true); return; }
    navigate(next === "explore" ? DEFAULT_ROUTE : { view: "workshop" });
  };
  const scenarios = scenarioInput?.scenarios ?? [];
  const [scenarioId, setScenarioId] = useState(scenarios[0]?.id ?? "");
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [comparison, setComparison] = useState<ScenarioComparison | null>(null);
  const [sensitivityCases, setSensitivityCases] = useState<SensitivityCase[] | null>(null);
  const [view, setView] = useState<View>("baseline");
  const [mapMode, setMapMode] = useState<"2d" | "3d">("2d");
  const [selectedCandidate, setSelectedCandidate] = useState<string | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<Feature>(() => ({ id: scenarioInput?.zones[0]?.id ?? "", kind: "zone" }));
  const [layers, setLayers] = useState<Set<Layer>>(() => new Set(["transport", "power", "access", "demand"]));
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("Baseline ready. Synthetic reference city · illustrative model.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(scenarioError);
  const activeRunId = useRef(0);

  const workshopRan = useRef(false);
  useEffect(() => {
    // The workshop's simulations only run once the workshop is opened, so the explorable loads without them.
    if (appMode === "explore" || workshopRan.current) return;
    workshopRan.current = true;
    if (!scenarioInput || !scenarioId) return;
    const outcome = runScenario(scenarioInput, scenarioId);
    if (outcome.ok) setSimulation(outcome.result);
    else setError(`${outcome.error.message} ${outcome.error.issues.join(" ")}`.trim());
    const comparisonOutcome = runScenarioComparison(scenarioInput);
    if (comparisonOutcome.ok) setComparison(comparisonOutcome.result);
    else setError(`${comparisonOutcome.error.message} ${comparisonOutcome.error.issues.join(" ")}`.trim());
    const principalScenarioId = scenarios[0]?.id;
    if (principalScenarioId) {
      const sensitivityOutcome = runScenarioSensitivity(scenarioInput, principalScenarioId);
      if (sensitivityOutcome.ok) setSensitivityCases(sensitivityOutcome.result);
      else setError(`${sensitivityOutcome.error.message} ${sensitivityOutcome.error.issues.join(" ")}`.trim());
    }
  }, [appMode]);

  if (appMode === "explore" && scenarioInput && scenarioDocument) return <LoadBoundary><Suspense fallback={<main className="place-empty-state">Loading the explorable…</main>}><ClosureExplorer input={scenarioInput} positions={scenarioDocument.display.positions} cityName={scenarioDocument.display.cityName} route={route.view === "explorer" ? route : DEFAULT_ROUTE} onRoute={navigate} /></Suspense></LoadBoundary>;
  if (appMode === "place") return <LoadBoundary><Suspense fallback={<main className="place-empty-state">Loading local place tools…</main>}><PlaceWorkbench onBack={() => setAppMode("synthetic")} /></Suspense></LoadBoundary>;

  const activeCandidate: CandidateResult | undefined = simulation?.candidates.find((item) => item.candidateId === selectedCandidate);
  const baseline = simulation?.baseline;
  const active: RunResult | null = !simulation ? null : view === "baseline" ? simulation.baseline : view === "outage" ? simulation.disrupted : activeCandidate?.run ?? simulation.disrupted;
  const primaryZoneId = scenarioInput?.zones[0]?.id ?? "";
  const selectedZoneId = selectedFeature.kind === "zone" ? selectedFeature.id : primaryZoneId;
  const selectedZone = active?.zoneAccess.find((zone) => zone.zoneId === selectedZoneId) ?? active?.zoneAccess[0];
  const baselineZone = baseline?.zoneAccess.find((zone) => zone.zoneId === (selectedZone?.zoneId ?? selectedZoneId));
  const currentTitle = view === "baseline" ? "Baseline" : view === "outage" ? simulation?.activeScenario.name ?? "Disruption" : "Intervention applied";
  const nextScenario = scenarios.find((item) => item.id === scenarioId) ?? scenarios[0];

  function calculate(nextView: View, candidateId: string | null = null, nextScenarioId = scenarioId) {
    if (!scenarioInput) return;
    const runId = ++activeRunId.current;
    setBusy(true); setError(null); setStatus("Recomputing from the bundled scenario…");
    window.setTimeout(() => {
      try {
        if (runId !== activeRunId.current) return;
        const outcome = runScenario(scenarioInput, nextScenarioId);
        if (!outcome.ok) {
          setError(`${outcome.error.message} ${outcome.error.issues.join(" ")}`.trim());
          setStatus("Calculation failed. The last valid result is preserved.");
          return;
        }
        setSimulation(outcome.result); setScenarioId(nextScenarioId); setView(nextView); setSelectedCandidate(candidateId);
        setStatus(nextView === "baseline" ? "Baseline restored from the bundled scenario." : nextView === "outage" ? `${outcome.result.activeScenario.name} recomputed by the simulation engine.` : `${candidateId} applied; scenario recomputed by the simulation engine.`);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Scenario calculation failed.");
        setStatus("Calculation failed. The last valid result is preserved.");
      } finally { if (runId === activeRunId.current) setBusy(false); }
    }, 0);
  }

  function toggleLayer(layer: Layer) {
    setLayers((current) => { const next = new Set(current); if (next.has(layer)) next.delete(layer); else next.add(layer); return next; });
  }

  if (!scenarioDocument || !scenarioInput) return <main className="fatal"><div className="brand">CASCADE</div><h1>Scenario validation failed</h1><p>{error ?? "The bundled synthetic scenario is unavailable."}</p><p>Controls are disabled until the bundled data passes its schema and reference checks.</p></main>;
  const inputData = scenarioInput;

  const filterKey = filter.trim().toLowerCase();
  const networkEntries: Feature[] = [
    ...scenarioInput.edges.map((item) => ({ id: item.id, kind: "road" as const })),
    ...scenarioInput.nodes.map((item) => ({ id: item.id, kind: "node" as const })),
    ...scenarioInput.components.map((item) => ({ id: item.id, kind: "component" as const })),
    ...scenarioInput.zones.map((item) => ({ id: item.id, kind: "zone" as const })),
    ...scenarioInput.facilities.map((item) => ({ id: item.id, kind: "facility" as const }))
  ].filter((item) => !filterKey || `${item.id} ${item.kind} ${featureTitle(item, inputData)}`.toLowerCase().includes(filterKey));

  return <div className="app-shell">
    <header className="topbar">
      <a className="wordmark" href="#main" aria-label="CASCADE home"><span className="brand-mark" aria-hidden="true">C</span><span>CASCADE</span><span className="wordmark-sub">RESILIENCE WORKSHOP</span></a>
      <div className="scenario-heading"><span className="eyebrow">SCENARIO / FICTIONAL INFRASTRUCTURE</span><h1>{nextScenario?.name ?? "Synthetic infrastructure scenario"}</h1></div>
      <div className="top-actions"><span className="synthetic-badge"><span className="badge-dot" />Synthetic city — not a real location</span><button className="button button-quiet" onClick={() => setAppMode("place")}>Real place (online)</button><button className="button button-quiet reset-button" onClick={() => calculate("baseline", null)} disabled={busy} aria-label="Reset to baseline"><span aria-hidden="true">↺</span> Reset</button></div>
    </header>
    <aside className="xp-promo" aria-label="Explorable">
      <p><b>The explorable</b><span> What happens to a city's traffic when one road closes? Predict, close a road, and compare a connected network with a thinner one.</span></p>
      <button type="button" className="button xp-entry" onClick={() => setAppMode("explore")}>Open the explorable →</button>
    </aside>

    <main id="main" className="workbench">
      <section className="map-column" aria-label="Schematic city canvas">
        <div className="map-topline"><div><span className="eyebrow">REFERENCE SCHEMATIC</span><h2>{scenarioDocument.display.cityName}<span className="map-dot"> / </span>{view === "baseline" ? "Baseline" : currentTitle}</h2></div><div className="map-topline-actions"><span className="scale-note">{scenarioDocument.display.scaleNote}</span>{HAS_3D && <div className="map-mode-switch" role="group" aria-label="City visualization"><button type="button" aria-pressed={mapMode === "2d"} className={mapMode === "2d" ? "active" : ""} onClick={() => setMapMode("2d")}>2D</button><button type="button" aria-pressed={mapMode === "3d"} className={mapMode === "3d" ? "active" : ""} onClick={() => setMapMode("3d")}>3D</button></div>}</div></div>
        <div className="map-frame">
          <div className="map-toolbar" aria-label="Map display layers">{(["transport", "power", "access", "demand"] as Layer[]).map((layer) => <label className={`layer-chip layer-${layer} ${layers.has(layer) ? "is-on" : ""}`} key={layer}><input type="checkbox" checked={layers.has(layer)} onChange={() => toggleLayer(layer)} /><span className="layer-key" aria-hidden="true" />{layer.toUpperCase()}</label>)}</div>
          <div className="display-only-note">Map filters affect display only</div>
          {CityScene && mapMode === "3d" ? <RendererBoundary onFallback={() => setMapMode("2d")}><Suspense fallback={<div className="webgl-fallback" role="status">Loading local 3D city engine…</div>}><CityScene input={scenarioInput} positions={scenarioDocument.display.positions} componentPositions={scenarioDocument.display.componentPositions} simulation={simulation} active={active} baseline={baseline} view={view} selectedCandidateId={selectedCandidate} layers={layers} selection={selectedFeature} onSelect={setSelectedFeature} onFallback={() => setMapMode("2d")} /></Suspense></RendererBoundary> : <><NetworkMap input={scenarioInput} simulation={simulation} run={active} baseline={baseline} view={view} layers={layers} selection={selectedFeature} onSelect={setSelectedFeature} /><div className="map-scale"><span className="scale-line" />schematic · not to scale</div><div className="map-coordinates">LOCAL SCHEMATIC <span>·</span> {scenarioDocument.scenarioVersion}</div></>}
        </div>
        <div className="map-footer"><span><i className="legend-line baseline-line" />Baseline</span><span><i className="legend-line outage-line" />Disrupted route</span><span><i className="legend-line mitigation-line" />Applied intervention</span><span className="map-footer-right">{scenarioInput.nodes.length} intersections <b>·</b> {scenarioInput.edges.length} directed arcs <b>·</b> {new Set(scenarioInput.edges.map((edge) => edge.segmentId ?? edge.id)).size} road segments</span></div>
        <details className="network-index" aria-label="Network item list"><summary className="index-label">NETWORK INDEX · {inputData.edges.length} arcs / {inputData.nodes.length} intersections / {inputData.components.length} infrastructure assets</summary><label className="network-search"><span className="sr-only">Filter network records</span><input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find a road, node, asset, zone…" /></label><div className="network-index-list">{networkEntries.map((item) => <button key={`${item.kind}:${item.id}`} className={selectedFeature.id === item.id ? "index-item selected" : "index-item"} onClick={() => setSelectedFeature(item)}><span className={`index-swatch ${item.kind === "road" ? "road-swatch" : item.kind === "component" ? "power-swatch" : item.kind === "facility" ? "facility-swatch" : item.kind === "zone" ? "zone-swatch" : "signal-swatch"}`} />{featureTitle(item, inputData)} <code>{item.id}</code></button>)}</div>{networkEntries.length === 0 && <p>No matching network records.</p>}</details>
      </section>

      <aside className="evidence-rail" aria-label="Scenario evidence and interventions">
        <section className="scenario-control"><div className="rail-section-heading"><div><span className="eyebrow">RUN SCENARIO</span><h2>Disruption selection</h2></div><span className="step-count">{scenarios.length.toString().padStart(2, "0")} <span>SCENARIOS</span></span></div><label className="scenario-selector"><span>Scenario</span><select value={scenarioId} disabled={busy} onChange={(event) => calculate("outage", null, event.target.value)}>{scenarios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p>{nextScenario?.description}</p><div className={`cascade-status cascade-${simulation?.cascadeStatus ?? "root_failure_only"}`}>{simulation?.cascadeStatus === "functional_cascade" ? "FUNCTIONAL CASCADE · target crossed through declared dependency" : simulation?.cascadeStatus === "propagation_without_threshold" ? "PROPAGATION · no new access target crossing" : simulation?.cascadeStatus === "transport_only" ? "TRANSPORT-ONLY DISRUPTION · no cross-layer cascade" : simulation?.cascadeStatus === "no_disruption" ? "NO DISRUPTION · reference state unchanged" : "DIRECT ASSET FAILURE · no qualifying downstream cascade"}</div><button className="button button-primary run-button" onClick={() => calculate("outage")} disabled={busy || !scenarioId}><span className="button-glyph" aria-hidden="true">{busy ? "…" : "↗"}</span>{busy ? "Recomputing scenario" : "Run selected scenario"}<span className="button-arrow" aria-hidden="true">→</span></button><div className="state-switch" role="tablist" aria-label="Compare scenario state">{(["baseline", "outage", "mitigated"] as View[]).map((item) => <button key={item} role="tab" aria-selected={view === item} className={view === item ? "state-tab active" : "state-tab"} onClick={() => item === "mitigated" ? calculate("mitigated", selectedCandidate ?? simulation?.selectedCandidateId ?? "") : item === "outage" ? calculate("outage") : calculate("baseline")} disabled={busy || (item === "mitigated" && !(selectedCandidate ?? simulation?.selectedCandidateId))}>{item === "mitigated" ? "Applied" : item}</button>)}</div></section>
        {error && <div className="error-callout" role="alert"><strong>Recalculation error</strong><span>{error}</span></div>}<div className="live-status" role="status" aria-live="polite" aria-atomic="true">{status}</div>

        <section className="impact-section" aria-labelledby="impact-title"><div className="section-title-row"><div><span className="eyebrow">ACCESS OUTCOME</span><h2 id="impact-title">Emergency access</h2></div><span className={`status-pill ${selectedZone?.breach ? "pill-breach" : "pill-good"}`}><i />{selectedZone?.breach ? "TARGET EXCEEDED" : "WITHIN TARGET"}</span></div>
          <label className="zone-selector"><span>Selected zone</span><select value={selectedZone?.zoneId ?? primaryZoneId} onChange={(event) => setSelectedFeature({ id: event.target.value, kind: "zone" })}>{scenarioInput.zones.map((zone) => <option key={zone.id} value={zone.id}>{titleFromId(zone.id)}</option>)}</select></label>
          <div className="metric-main"><div><span className="metric-label">{titleFromId(selectedZone?.zoneId ?? "Zone")} → nearest active facility</span><div className="metric-value">{selectedZone?.minutes === null || selectedZone?.minutes === undefined ? "—" : number(selectedZone.minutes)}<span> min</span></div></div><div className="target-box"><span>SCENARIO TARGET</span><strong>{number(selectedZone?.targetMinutes ?? 0, 2)} <small>min</small></strong></div></div>
          <div className="compare-line"><span>Baseline <b>{baselineZone?.minutes === null ? "Unreachable" : `${number(baselineZone?.minutes ?? 0)} min`}</b></span><span className="compare-arrow" aria-hidden="true">→</span><span>{currentTitle} <b>{selectedZone?.minutes === null ? "Unreachable" : `${number(selectedZone?.minutes ?? 0)} min`}</b></span></div>
          <div className={`delta-strip ${selectedZone?.breach ? "delta-warning" : "delta-positive"}`}><span>{selectedZone?.breach ? "Δ" : "✓"}</span>{selectedZone?.breach ? `${selectedZone.minutes === null ? "Unreachable" : `${number((selectedZone.minutes ?? 0) - (selectedZone.targetMinutes ?? 0), 2)} min over`} ${number(selectedZone.targetMinutes ?? 0, 2)} min target` : view === "baseline" ? "No disruption applied" : "Access result computed for selected scenario"}</div>
          <div className="metric-footnote"><span>{percent(active?.unreachablePopulationShare ?? 0)} unreachable synthetic population</span><span>{active?.assignment.unservedDemand.length ?? 0} unserved OD records</span></div><button type="button" className="text-action evidence-jump" onClick={() => { setSelectedFeature({ id: selectedZone?.zoneId ?? primaryZoneId, kind: "zone" }); document.getElementById("trace-title")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>Inspect evidence for this zone <span aria-hidden="true">↗</span></button>
        </section>

        <RobustnessPanel cases={sensitivityCases} scenarioName={scenarios[0]?.name ?? "Primary scenario"} input={scenarioInput} />
        <ScenarioComparisonPanel comparison={comparison} input={scenarioInput} />

        <CausalTracePanel simulation={simulation} view={view} selectedCandidate={selectedCandidate} selectedFeature={selectedFeature} onSelect={setSelectedFeature} />

        <section className="intervention-section" aria-labelledby="intervention-title"><div className="section-title-row"><div><span className="eyebrow">COMPUTED CANDIDATES</span><h2 id="intervention-title">Interventions</h2></div><span className="rank-rule">TARGET-FIRST</span></div><p className="rank-explainer">Applicable candidates are ranked by most access targets met, then lower unreachable population share, lower residual access penalty, and stable ID. No monetary cost, action duration, or deployment prerequisite is modeled.</p><div className="candidate-list">{simulation?.candidates.map((candidate, index) => <CandidateCard key={candidate.candidateId} candidate={candidate} rank={index + 1} baseline={simulation.baseline} disrupted={simulation.disrupted} selected={selectedCandidate === candidate.candidateId && view === "mitigated"} selectedByRule={simulation.selectedCandidateId === candidate.candidateId} disabled={busy || view === "baseline" || !candidate.feasible || !candidate.improvesOutcome} onApply={() => calculate("mitigated", candidate.candidateId)} />)}</div>{view === "baseline" && <div className="candidate-hint">Run the selected disruption before applying an intervention.</div>}{simulation && !simulation.selectedCandidateId && <div className="candidate-hint">No applicable candidate improves the modeled outcome; no recommendation is selected.</div>}<div className="rank-footnote"><span className="equal-cost-icon" aria-hidden="true">i</span><span>Selection uses computed target compliance, unreachable share, and access penalty. Legacy fixture cost values are not economic data and do not affect ranking.</span></div></section>

        <section className="inspector" aria-labelledby="inspector-title"><div className="inspector-header"><div><span className="eyebrow">SELECTED RECORD</span><h2 id="inspector-title">{featureTitle(selectedFeature, scenarioInput)}</h2></div><span className="inspector-kind">{selectedFeature.kind.toUpperCase()}</span></div><FeatureDetails feature={selectedFeature} run={active} simulation={simulation} /></section>
        <details className="model-notes"><summary>About this model <span aria-hidden="true">+</span></summary><div><p><strong>Quick walkthrough:</strong> select a disruption, inspect the computed effects and affected zone, compare candidates, apply an eligible intervention, then reset.</p><p>A fictional, hand-authored network. Road capacities, demand, population weights, dependencies, facilities, intervention costs, and access targets are illustrative assumptions.</p><p>Traffic uses deterministic static BPR costs and {scenarioDocument.input.iterations} MSA-style iterations. Dependency propagation follows the declared acyclic component graph; road-capacity effects multiply when multiple failed controllers affect one directed arc. This is not a calibrated forecast, physical power-flow model, or emergency operations tool.</p><p className="model-version">Scenario {scenarioDocument.scenarioVersion} · Model {scenarioDocument.modelVersion}</p></div></details>
      </aside>
    </main>
    <footer className="app-footer"><span>CASCADE <span className="footer-sep">/</span> Workshop simulation <b>·</b> Synthetic reference city · illustrative model</span><span>LOCAL MODEL <b>·</b> NO EXTERNAL DATA <b>·</b> {scenarioDocument.provenance}</span></footer>
  </div>;
}

type TraceEvent = { id: string; phase: string; title: string; detail: string; causeIds: string[]; state: string; current: boolean; feature: Feature; outcome?: boolean; breach?: boolean };
function formatRouteSet(routes: Array<{ edgeIds: string[]; vehiclesPerHour: number }>): string {
  return routes.length ? routes.map((route) => `${route.edgeIds.join(" → ") || "No route"} (${number(route.vehiclesPerHour, 1)} veh/h)`).join("; ") : "No assigned route";
}

function traceEvents(events: CausalTraceEvent[], current: boolean): TraceEvent[] {
  return events.map((event) => {
    switch (event.kind) {
      case "root_failure": return { id: event.id, phase: "INITIAL DISRUPTION", title: `${titleFromId(event.subjectId)} failed`, detail: "Explicit scenario input; available → failed", causeIds: event.causeEventIds, state: "ROOT", current, feature: { id: event.subjectId, kind: "component" } };
      case "road_closure": return { id: event.id, phase: "INITIAL TRANSPORT DISRUPTION", title: `${titleFromId(event.subjectId)} closed`, detail: "Explicit scenario closure; open → closed", causeIds: event.causeEventIds, state: "CLOSED", current, feature: { id: event.subjectId, kind: "road" } };
      case "dependency_evaluation": return { id: event.id, phase: `${event.evidence.dependencyMode.toUpperCase()} DEPENDENCY RULE`, title: `${titleFromId(event.subjectId)} ${event.after === "failed" ? "unavailable" : "available"}`, detail: `Requires ${event.evidence.dependencyIds.join(event.evidence.dependencyMode === "all" ? " + " : " or ")}; failed inputs: ${event.evidence.failedDependencyIds.join(", ") || "none"}${event.evidence.interventionOverride ? " · intervention restores this asset while its failure rule remains triggered" : ""}`, causeIds: event.causeEventIds, state: event.evidence.interventionOverride ? "RESTORED BY ACTION" : event.evidence.failureConditionMet ? "RULE TRIGGERED" : "RULE NOT TRIGGERED", current, feature: { id: event.subjectId, kind: "component" } };
      case "capacity_change": return { id: event.id, phase: "ROAD AVAILABILITY / CAPACITY", title: event.evidence.scenarioClosed ? "Directed arc closed" : "Effective capacity changed", detail: `${number(event.before, 1)} → ${number(event.after, 1)} vehicles/h · ${event.evidence.scenarioClosed ? "explicit closure" : `failed controllers: ${event.evidence.effectComponentIds.join(", ") || "none"}`}`, causeIds: event.causeEventIds, state: event.evidence.scenarioClosed ? "CLOSED" : "CHANGED", current, feature: { id: event.subjectId, kind: "road" } };
      case "route_change": return { id: event.id, phase: "ROUTE / FLOW CHANGE", title: `${titleFromId(event.subjectId)} assignment changed`, detail: `Before: ${formatRouteSet(event.before)} · After: ${formatRouteSet(event.after)}`, causeIds: event.causeEventIds, state: "RECOMPUTED", current, feature: { id: event.after[0]?.edgeIds[0] ?? event.before[0]?.edgeIds[0] ?? "", kind: "road" } };
      case "access_change": return { id: event.id, phase: "ACCESS METRIC CHANGE", title: `${titleFromId(event.subjectId)} access changed`, detail: `${event.before === null ? "Unreachable" : `${number(event.before, 3)} min`} → ${event.after === null ? "Unreachable" : `${number(event.after, 3)} min`} · target ${number(event.evidence.targetMinutes, 2)} min · path ${event.evidence.beforePathEdgeIds.join(" → ") || "none"} → ${event.evidence.afterPathEdgeIds.join(" → ") || "none"}`, causeIds: event.causeEventIds, state: "COMPARED", current, feature: { id: event.subjectId, kind: "zone" } };
      case "target_evaluation": return { id: event.id, phase: "ACCESS TARGET EVALUATION", title: `${titleFromId(event.subjectId)} target ${event.after}`, detail: `Threshold ${number(event.evidence.targetMinutes, 2)} min · ${event.evidence.newlyBreached ? "newly breached" : event.evidence.preexistingBreach ? "missed before and after this comparison" : event.before === event.after ? "status unchanged" : "status changed"}`, causeIds: event.causeEventIds, state: event.after === "missed" ? "MISSED" : "MET", current, outcome: true, breach: event.after === "missed", feature: { id: event.subjectId, kind: "zone" } };
      case "intervention": return { id: event.id, phase: "INTERVENTION ACTION", title: `${titleFromId(event.subjectId)} ${event.evidence.feasible ? "applied" : "not applicable"}`, detail: `${event.evidence.reason} · assets: ${event.evidence.restoresComponentIds.map(titleFromId).join(" + ") || "none"} · prerequisites: ${event.evidence.prerequisitesSatisfied ? "none declared / satisfied" : "not satisfied"}`, causeIds: event.causeEventIds, state: event.evidence.feasible ? "APPLIED" : "NOT APPLICABLE", current, feature: { id: event.subjectId, kind: "component" } };
    }
  });
}

function CausalTracePanel({ simulation, view, selectedCandidate, selectedFeature, onSelect }: { simulation: SimulationResult | null; view: View; selectedCandidate: string | null; selectedFeature: Feature; onSelect: (feature: Feature) => void }) {
  const selected = simulation?.candidates.find((item) => item.candidateId === (selectedCandidate ?? simulation.selectedCandidateId));
  const events = !simulation ? [] : view === "mitigated" ? selected?.causalTrace ?? [] : simulation.causalTrace;
  const displayEvents = traceEvents(events, view !== "baseline");
  return <section className="trace-section" aria-labelledby="trace-title"><div className="section-title-row"><div><span className="eyebrow">RECORDED ENGINE EVENTS</span><h2 id="trace-title">Causal evidence</h2></div><span className="trace-count">{displayEvents.length.toString().padStart(2, "0")} events</span></div><p className="trace-intro">{view === "mitigated" ? `Engine comparison: ${simulation?.activeScenario.name} disruption → selected candidate.` : `Engine comparison: baseline → ${simulation?.activeScenario.name ?? "selected scenario"}.`} Ordered transitions show model evidence and event provenance. They do not establish unique real-world causation.</p>{displayEvents.length ? <ol className="trace-list">{displayEvents.map((event, index) => <TraceItem key={event.id} marker={`${index + 1}`.padStart(2, "0")} phase={event.phase} id={event.id} title={event.title} detail={event.detail} provenance={event.causeIds} state={event.state} current={event.current} selected={selectedFeature.id === event.feature.id} outcome={event.outcome ?? false} breach={event.breach ?? false} ariaLabel={`Inspect causal evidence ${event.phase} ${event.feature.id} ${event.id}`} onSelect={() => onSelect(event.feature)} />)}</ol> : <p className="panel-empty">No state transitions were recorded for this comparison.</p>}</section>;
}

function CandidateCard({ candidate, rank, baseline, disrupted, selected, selectedByRule, disabled, onApply }: { candidate: CandidateResult; rank: number; baseline: RunResult; disrupted: RunResult; selected: boolean; selectedByRule: boolean; disabled: boolean; onApply: () => void }) {
  const rationale = !candidate.feasible ? `Not applicable: ${candidate.infeasibleReason ?? "no declared action applies"}` : selectedByRule ? `Selected: highest-ranked outcome among improving applicable actions` : candidate.improvesOutcome ? "Applicable; improves the outcome but ranks below the selected action" : "Applicable, but no measurable improvement; not recommended";
  const access = (run: RunResult, zoneId: string) => run.zoneAccess.find((item) => item.zoneId === zoneId);
  return <article className={`candidate ${selected ? "candidate-applied" : ""}`}><div className="candidate-rank">{String(rank).padStart(2, "0")}</div><div className="candidate-info"><strong>{titleFromId(candidate.candidateId)}</strong><span>{candidate.feasible ? `Action: restore ${candidate.restoresComponentIds.map(titleFromId).join(" + ")}` : candidate.infeasibleReason}</span><div className="candidate-result"><span>Targets met: {candidate.targetCountMet}/{candidate.targetCount}</span><span>Unreachable: {percent(candidate.run.unreachablePopulationShare)}</span><b>{number(candidate.run.accessPenalty, 1)} residual penalty</b></div><span className={`resolution-label resolution-${candidate.resolutionStatus}`}>{candidate.resolutionStatus === "all_targets_met" ? "ALL ACCESS TARGETS MET" : candidate.resolutionStatus === "partial_improvement" ? "PARTIAL IMPROVEMENT · SOME TARGETS REMAIN UNMET" : "NO MODELED IMPROVEMENT"}</span><span className="candidate-rationale">{rationale} · Prerequisites: none declared. No monetary cost or action duration is modeled.</span><details className="candidate-zones"><summary>Compare each zone · baseline → disruption → action</summary><ul>{candidate.run.zoneAccess.map((zone) => { const before = access(disrupted, zone.zoneId); const base = access(baseline, zone.zoneId); return <li key={zone.zoneId}><strong>{titleFromId(zone.zoneId)}</strong><span>{base?.minutes === null ? "Unreachable" : `${number(base?.minutes ?? 0, 3)} min`} → {before?.minutes === null ? "Unreachable" : `${number(before?.minutes ?? 0, 3)} min`} → {zone.minutes === null ? "Unreachable" : `${number(zone.minutes, 3)} min`} / {number(zone.targetMinutes, 2)} min target · {zone.breach ? "missed" : "met"}</span></li>; })}</ul></details></div><button className={`apply-button ${selected ? "applied" : ""}`} onClick={onApply} disabled={disabled} aria-label={`Apply ${candidate.candidateId}`} title={!candidate.feasible ? candidate.infeasibleReason ?? "Not applicable" : !candidate.improvesOutcome ? "This action has no measurable benefit in this scenario" : disabled ? "Run the disruption first" : `Apply ${candidate.candidateId}`}>{selected ? "Applied" : candidate.feasible && candidate.improvesOutcome ? "Apply" : "N/A"}</button></article>;
}

function RobustnessPanel({ cases, scenarioName, input }: { cases: SensitivityCase[] | null; scenarioName: string; input: NonNullable<typeof scenarioInput> }) {
  if (!cases) return <details className="robustness-panel" aria-label="Sensitivity robustness"><summary>Parameter robustness · calculating</summary><p className="panel-empty">The fixed sensitivity grid is being recomputed locally.</p></details>;
  const nominal = cases.find((item) => item.demandMultiplier === 1 && item.capacityMultiplier === 1)?.result;
  if (!nominal) return <details className="robustness-panel"><summary>Parameter robustness · unavailable</summary><p className="panel-empty">No nominal sensitivity case is available.</p></details>;
  const signature = (result: SimulationResult) => result.newlyBreachedZones.map((zone) => zone.zoneId).sort().join("|");
  const nominalConclusion = signature(nominal);
  const retained = cases.filter((item) => signature(item.result) === nominalConclusion).length;
  const nominalOrder = nominal.candidates.map((candidate) => candidate.candidateId).join("|");
  const stableRank = cases.filter((item) => item.result.candidates.map((candidate) => candidate.candidateId).join("|") === nominalOrder).length;
  const stableSelection = cases.filter((item) => item.result.selectedCandidateId === nominal.selectedCandidateId).length;
  const changedCases = cases.filter((item) => signature(item.result) !== nominalConclusion);
  const zoneName = (id: string) => titleFromId(input.zones.find((zone) => zone.id === id)?.id ?? id);
  return <details className="robustness-panel" aria-label="Sensitivity robustness"><summary><span>Parameter robustness · {scenarioName}</span><b className={retained === cases.length ? "robustness-stable" : "robustness-sensitive"}>{retained}/{cases.length} retain nominal breach finding</b></summary><div className="robustness-content"><div className="robustness-summary"><p><strong>{changedCases.length ? "Parameter-sensitive conclusion" : "Conclusion persists across this grid"}.</strong> Candidate order stable in {stableRank}/{cases.length}; selected action stable in {stableSelection}/{cases.length}.</p><p>Nominal newly breached zones: {nominal.newlyBreachedZones.map((zone) => zoneName(zone.zoneId)).join(", ") || "none"}. Changed cases are identified below. These nine fixed parameter points are not probabilities, confidence intervals, or a statistical sample.</p></div><div className="robustness-table-wrap"><table className="robustness-table"><thead><tr><th scope="col">Demand ×</th><th scope="col">Capacity ×</th><th scope="col">Finding</th><th scope="col">Selected action</th><th scope="col">Zone evidence</th></tr></thead><tbody>{cases.map((item) => { const result = item.result; const changed = signature(result) !== nominalConclusion; const reason = result.newlyBreachedZones.length ? `New: ${result.newlyBreachedZones.map((zone) => zoneName(zone.zoneId)).join(", ")}` : result.disrupted.zoneAccess.filter((zone) => zone.breach).map((zone) => { const before = result.baseline.zoneAccess.find((base) => base.zoneId === zone.zoneId); return before?.breach ? `${zoneName(zone.zoneId)} already missed in baseline` : `${zoneName(zone.zoneId)} no longer newly breached`; }).join("; ") || "No access target breach"; return <tr key={`${item.demandMultiplier}-${item.capacityMultiplier}`} className={changed ? "sensitivity-changed" : ""}><td>{item.demandMultiplier.toFixed(1)}×</td><td>{item.capacityMultiplier.toFixed(1)}×</td><td><span className="sensitivity-conclusion">{result.cascadeStatus.replaceAll("_", " ")}</span><small>{changed ? "DIFFERS FROM NOMINAL" : "NOMINAL FINDING RETAINED"}</small><small>{reason}</small></td><td>{result.selectedCandidateId ? titleFromId(result.selectedCandidateId) : "None"}<small>Rank stable: {result.candidates.map((candidate) => candidate.candidateId).join(" → ")}</small><small>Diagnostic {number(result.disrupted.assignment.iterationDiagnostic, 4)}</small></td><td><details><summary>View {result.disrupted.zoneAccess.length} zones</summary><ul>{result.disrupted.zoneAccess.map((zone) => { const before = result.baseline.zoneAccess.find((base) => base.zoneId === zone.zoneId); const outcome = !before?.breach && zone.breach ? "new breach" : before?.breach && zone.breach ? "already missed" : "target met"; return <li key={zone.zoneId}>{zoneName(zone.zoneId)}: {before?.minutes === null ? "unreachable" : number(before?.minutes ?? 0, 3)} → {zone.minutes === null ? "unreachable" : number(zone.minutes, 3)} min / {number(zone.targetMinutes, 2)} target · {outcome}</li>; })}</ul></details></td></tr>; })}</tbody></table></div><p className="unknown-uncertainty"><strong>Not modeled:</strong> empirical parameter ranges, distributions, dependency uncertainty, behavior changes, repair time, and real-world uncertainty.</p></div></details>;
}

function changedRouteCount(baseline: RunResult, outcome: RunResult): number {
  const signature = (run: RunResult, demandPairId: string) => JSON.stringify(run.assignment.routeFlows.filter((route) => route.demandPairId === demandPairId));
  const ids = new Set([...baseline.assignment.routeFlows, ...outcome.assignment.routeFlows].map((route) => route.demandPairId));
  return [...ids].filter((id) => signature(baseline, id) !== signature(outcome, id)).length;
}

function ComparisonEvidence({ baseline, run }: { baseline: RunResult; run: RunResult }) {
  const baseCaps = new Map(baseline.capacityTrace.map((item) => [item.edgeId, item.effectiveCapacity]));
  const changed = run.capacityTrace.filter((item) => baseCaps.get(item.edgeId) !== item.effectiveCapacity);
  const failed = run.failedComponents;
  const met = run.zoneAccess.filter((zone) => !zone.breach).length;
  return <><span>{failed.length} failed components · {changed.length} capacity/availability changes · {changedRouteCount(baseline, run)} OD route patterns changed · {met}/{run.zoneAccess.length} targets met · {number(run.accessPenalty, 1)} weighted penalty</span><details><summary>Inspect {run.zoneAccess.length} access zones and changed assets</summary><p>Failed assets: {failed.map(titleFromId).join(", ") || "none"}</p><p>Changed directed arcs: {changed.map((item) => `${item.edgeId} ${number(baseCaps.get(item.edgeId) ?? 0, 1)} → ${number(item.effectiveCapacity, 1)} veh/h`).join("; ") || "none"}</p><ul>{run.zoneAccess.map((zone) => { const before = baseline.zoneAccess.find((item) => item.zoneId === zone.zoneId); return <li key={zone.zoneId}><strong>{titleFromId(zone.zoneId)}</strong>: {before?.minutes === null ? "Unreachable" : `${number(before?.minutes ?? 0, 3)} min`} → {zone.minutes === null ? "Unreachable" : `${number(zone.minutes, 3)} min`} / {number(zone.targetMinutes, 2)} min target · {zone.breach ? "missed" : "met"}</li>; })}</ul></details></>;
}

function ScenarioComparisonPanel({ comparison, input }: { comparison: ScenarioComparison | null; input: NonNullable<typeof scenarioInput> }) {
  if (!comparison) return <details className="scenario-comparison"><summary>Scenario comparison · calculating</summary><p className="panel-empty">Each scenario is being recomputed independently from the bundled inputs.</p></details>;
  const primary = comparison.scenarios.find((result) => result.activeScenario.id === input.scenarios?.[0]?.id) ?? comparison.scenarios[0];
  const selected = primary?.candidates.find((candidate) => candidate.candidateId === primary.selectedCandidateId && candidate.improvesOutcome);
  const rows = [
    { id: "BASELINE", label: "Baseline reference", status: "reference", run: comparison.baseline },
    ...comparison.scenarios.map((result) => ({ id: result.activeScenario.id, label: result.activeScenario.name, status: result.cascadeStatus.replaceAll("_", " "), run: result.disrupted })),
    ...(selected && primary ? [{ id: `MITIGATION-${selected.candidateId}`, label: `${primary.activeScenario.name} + ${titleFromId(selected.candidateId)}`, status: selected.resolutionStatus === "all_targets_met" ? "all access targets met" : "partial improvement; inspect remaining targets", run: selected.run }] : [])
  ];
  const allTargets = comparison.baseline.zoneAccess.length;
  return <details className="scenario-comparison"><summary><span>Scenario comparison · {rows.length} fresh runs</span><b>{comparison.scenarios.length} declared cases + baseline{selected ? " + selected action" : ""}</b></summary><div className="comparison-content"><p>Every disruption is independently recomputed from the same immutable inputs. The combined case is a hypothetical simultaneous input only; no probability or causal link between its events is modeled.</p><div className="comparison-table-wrap"><table className="comparison-table"><thead><tr><th scope="col">Run</th><th scope="col">Classification</th><th scope="col">Computed comparison</th></tr></thead><tbody>{rows.map((row) => { const isBaseline = row.id === "BASELINE"; const met = row.run.zoneAccess.filter((zone) => !zone.breach).length; return <tr key={row.id}><th scope="row">{row.label}</th><td>{row.status}</td><td><ComparisonEvidence baseline={comparison.baseline} run={row.run} /><small>{met === allTargets ? "All access targets met" : `${allTargets - met} target(s) missed`} · {row.run.assignment.unservedDemand.length} unserved OD records</small>{isBaseline && <small>Reference output; no disruption applied.</small>}</td></tr>; })}</tbody></table></div><p className="unknown-uncertainty">Comparison values describe only this deterministic synthetic model. They omit disruption probability, intervention cost, action duration, and recovery time.</p></div></details>;
}

function TraceItem({ marker, phase, id, title, detail, provenance, state, current = false, selected, outcome = false, breach = false, ariaLabel, onSelect }: { marker: string; phase: string; id: string; title: React.ReactNode; detail: React.ReactNode; provenance: string[]; state?: string; current?: boolean; selected: boolean; outcome?: boolean; breach?: boolean; ariaLabel: string; onSelect: () => void }) {
  return <li className={`trace-item ${current ? "trace-current" : ""} ${outcome ? "outcome-event" : ""} ${breach ? "breach-event" : ""}`}><button type="button" className="trace-control" aria-label={ariaLabel} aria-pressed={selected} onClick={onSelect}><span className="trace-marker">{marker}</span><span className="trace-copy"><span className="trace-meta"><span>{phase}</span><code>{id}</code></span><strong>{title}</strong><small>{detail}</small>{provenance.length > 0 && <small className="trace-provenance">Triggered by {provenance.join(", ")}</small>}</span>{state && <span className="trace-state">{state}</span>}</button></li>;
}

function featureTitle(feature: Feature, input: NonNullable<typeof scenarioInput>): string {
  if (feature.kind === "road") { const edge = input.edges.find((item) => item.id === feature.id); return edge ? roadName(edge) : feature.id; }
  if (feature.kind === "zone") return titleFromId(input.zones.find((item) => item.id === feature.id)?.id ?? feature.id);
  if (feature.kind === "facility") return titleFromId(feature.id);
  if (feature.kind === "decoration") return `Illustrative building ${feature.id.replace("building:", "")}`;
  if (feature.kind === "node") return `Intersection ${feature.id}`;
  return titleFromId(input.components.find((item) => item.id === feature.id)?.id ?? feature.id);
}

function FeatureDetails({ feature, run, simulation }: { feature: Feature; run: RunResult | null; simulation: SimulationResult | null }) {
  const input = scenarioInput!;
  if (feature.kind === "decoration") return <div className="detail-grid"><span>Scene role</span><strong>Illustrative building</strong><span>Simulation status</span><strong>Not modeled</strong><span>Data boundary</span><strong>No power, population, occupancy, or structural data</strong></div>;
  if (feature.kind === "road") {
    const edge = input.edges.find((item) => item.id === feature.id); const cap = run?.capacityTrace.find((item) => item.edgeId === feature.id); const flow = run?.assignment.edgeFlows.find((item) => item.edgeId === feature.id)?.vehiclesPerHour ?? 0;
    const routes = run?.assignment.routeFlows.filter((route) => route.edgeIds.includes(feature.id)) ?? [];
    return <div className="detail-grid"><span>Directed arc</span><strong>{edge?.from} → {edge?.to}</strong><span>Class / segment</span><strong>{edge?.roadClass ?? "local"} · {edge?.segmentId ?? edge?.id}</strong><span>Modeled flow</span><strong>{number(flow, 0)} vehicles/h</strong><span>Effective / base capacity</span><strong>{number(cap?.effectiveCapacity ?? 0, 1)} / {number(edge?.capacityPerHour ?? 0, 1)} vehicles/h</strong><span>Assigned OD pairs</span><strong>{routes.map((route) => route.demandPairId).join(", ") || "No assigned flow"}</strong><span>Capacity causes</span><strong>{cap?.closedByScenario ? "Scenario closure" : cap?.dependencyComponentIds.join(", ") || "No failed dependency"}</strong></div>;
  }
  if (feature.kind === "component") {
    const component = input.components.find((item) => item.id === feature.id); const failed = run?.failedComponents.includes(feature.id) ?? false; const restored = !failed && (simulation?.disrupted.failedComponents.includes(feature.id) ?? false);
    const effects = input.edges.filter((edge) => edge.capacityEffects?.some((effect) => effect.componentId === feature.id) || edge.signalGroupId === feature.id);
    return <div className="detail-grid"><span>Asset kind</span><strong>{component?.kind ?? "Unknown"}</strong><span>State</span><strong className={failed ? "failed-text" : "good-text"}>{failed ? "Failed by scenario" : restored ? "Restored by intervention" : "Available"}</strong><span>Depends on</span><strong>{component?.dependsOn.join(", ") || "No upstream component"}</strong><span>Failure rule</span><strong>{component?.dependencyMode ?? "any required source"}</strong><span>Controlled road arcs</span><strong>{effects.map((edge) => edge.id).join(", ") || "No declared road-capacity effect"}</strong></div>;
  }
  if (feature.kind === "facility") { const facility = input.facilities.find((item) => item.id === feature.id); const served = run?.zoneAccess.filter((zone) => zone.facilityId === feature.id) ?? []; return <div className="detail-grid"><span>Facility ID</span><strong>{feature.id}</strong><span>Connected node</span><strong>{facility?.nodeId ?? "—"}</strong><span>Zones selecting facility</span><strong>{served.map((zone) => zone.zoneId).join(", ") || "None in active result"}</strong></div>; }
  if (feature.kind === "node") { const uses = input.demandPairs.filter((pair) => pair.origin === feature.id || pair.destination === feature.id); return <div className="detail-grid"><span>Intersection ID</span><strong>{feature.id}</strong><span>OD demand anchors</span><strong>{uses.map((pair) => pair.id).join(", ") || "None"}</strong><span>Adjacent directed arcs</span><strong>{input.edges.filter((edge) => edge.from === feature.id || edge.to === feature.id).length}</strong></div>; }
  const zone = run?.zoneAccess.find((item) => item.zoneId === feature.id); return <div className="detail-grid"><span>Scenario weight</span><strong>{number(zone?.population ?? 0, 0)} synthetic residents</strong><span>Nearest facility</span><strong>{zone?.facilityId ?? "Unreachable"}</strong><span>Modeled path</span><strong>{zone?.pathEdgeIds.join(" → ") || "No path"}</strong><span>Declared target</span><strong>{number(zone?.targetMinutes ?? 0, 2)} minutes</strong></div>;
}

function NetworkMap({ input, simulation, run, baseline, view, layers, selection, onSelect }: { input: NonNullable<typeof scenarioInput>; simulation: SimulationResult | null; run: RunResult | null; baseline: RunResult | undefined; view: View; layers: Set<Layer>; selection: Feature; onSelect: (feature: Feature) => void }) {
  const positions = scenarioDocument!.display.positions; const componentPositions = scenarioDocument!.display.componentPositions;
  const paths = useMemo(() => Object.fromEntries(input.edges.map((edge, index) => {
    const from = positions[edge.from]; const to = positions[edge.to];
    if (!from || !to) return [edge.id, ""];
    const dx = to.x - from.x; const dy = to.y - from.y; const length = Math.max(1, Math.hypot(dx, dy));
    const offset = 2.2;
    const cx = (from.x + to.x) / 2 - dy / length * offset; const cy = (from.y + to.y) / 2 + dx / length * offset;
    return [edge.id, `M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}`];
  })), [input.edges, positions]);
  const selectedZoneId = selection.kind === "zone" ? selection.id : input.zones[0]?.id;
  const zoneAccess = run?.zoneAccess.find((zone) => zone.zoneId === selectedZoneId);
  const outageZone = simulation?.disrupted.zoneAccess.find((zone) => zone.zoneId === selectedZoneId);
  const activeRoute = zoneAccess?.pathEdgeIds ?? []; const outageRoute = outageZone?.pathEdgeIds ?? [];
  function keySelect(event: React.KeyboardEvent<SVGGElement>, feature: Feature) { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(feature); } }
  const nodeFacility = new Map(input.facilities.map((facility) => [facility.nodeId, facility]));
  const nodeZones = new Map(input.zones.map((zone) => [zone.nodeId, zone]));
  const nodeDemand = new Set(input.demandPairs.map((pair) => pair.origin));
  const componentsById = new Map(input.components.map((component) => [component.id, component]));
  return <svg className="network-map" viewBox="0 0 820 560" role="group" aria-labelledby="map-title" aria-describedby="map-description"><title id="map-title">Harbor Loop synthetic infrastructure schematic</title><desc id="map-description">A local-coordinate schematic with {input.nodes.length} intersections, {input.edges.length} directed road arcs, {input.zones.length} access zones, {input.facilities.length} facilities, and {input.components.length} infrastructure assets. Select features or use the network index.</desc>
    <defs><pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M 30 0 L 0 0 0 30" fill="none" stroke="#26343c" strokeWidth=".6" opacity=".4" /></pattern><filter id="route-shadow" x="-20%" y="-30%" width="140%" height="160%"><feGaussianBlur stdDeviation="2" /></filter></defs><rect width="820" height="560" fill="#10191f" /><rect width="820" height="560" fill="url(#grid)" />
    {layers.has("power") && <g className="dependency-lines" role="group" aria-label="Infrastructure dependencies">{input.components.flatMap((component) => component.dependsOn.map((dependencyId) => { const from = componentPositions[dependencyId]; const to = componentPositions[component.id]; if (!from || !to) return null; const selected = selection.id === dependencyId || selection.id === component.id; return <path key={`${dependencyId}:${component.id}`} className={selected ? "dependency-selected" : ""} d={`M${from.x} ${from.y} L${to.x} ${to.y}`} />; }))}</g>}
    {layers.has("transport") && input.edges.map((edge) => { const flow = run?.assignment.edgeFlows.find((item) => item.edgeId === edge.id)?.vehiclesPerHour ?? 0; const baseFlow = baseline?.assignment.edgeFlows.find((item) => item.edgeId === edge.id)?.vehiclesPerHour ?? 0; const cap = run?.capacityTrace.find((item) => item.edgeId === edge.id); const selected = selection.id === edge.id; const isRoute = activeRoute.includes(edge.id); const d = paths[edge.id] ?? ""; return <g key={edge.id} className="road-hit" role="button" tabIndex={0} aria-label={`${roadName(edge)}, ${number(flow, 0)} vehicles per hour, effective capacity ${number(cap?.effectiveCapacity ?? 0, 1)}`} aria-pressed={selected} onClick={() => onSelect({ id: edge.id, kind: "road" })} onKeyDown={(event) => keySelect(event, { id: edge.id, kind: "road" })}><path className={`road-base ${edge.roadClass === "bridge" ? "road-bridge" : ""} ${cap?.closedByScenario ? "road-closed" : ""} ${selected ? "road-selected" : ""}`} d={d} />{flow > 0 && <path d={d} className="flow-shadow" style={{ strokeWidth: Math.min(10, 2 + Math.sqrt(flow) / 5) }} filter="url(#route-shadow)" />}{isRoute && <path d={d} className={`route-line ${view === "baseline" ? "route-baseline" : view === "mitigated" ? "route-applied" : "route-outage"}`} />}{view === "mitigated" && outageRoute.includes(edge.id) && <path d={d} className="route-line route-outage" />}<path className="road-target" d={d} /><title>{roadName(edge)}: {number(flow, 0)} vehicles/h modeled; baseline {number(baseFlow, 0)} vehicles/h; effective capacity {number(cap?.effectiveCapacity ?? 0, 1)}</title></g>; })}
    {input.nodes.map((node) => { const p = positions[node.id]; if (!p) return null; const facility = nodeFacility.get(node.id); const zone = nodeZones.get(node.id); const selected = selection.id === node.id || (facility && selection.id === facility.id) || (zone && selection.id === zone.id); return <g key={node.id} className="node-marker" role="button" tabIndex={0} aria-label={`${facility ? titleFromId(facility.id) : zone ? titleFromId(zone.id) : `Intersection ${node.id}`}, node ${node.id}`} aria-pressed={Boolean(selected)} onClick={() => onSelect(facility ? { id: facility.id, kind: "facility" } : zone ? { id: zone.id, kind: "zone" } : { id: node.id, kind: "node" })} onKeyDown={(event) => keySelect(event, facility ? { id: facility.id, kind: "facility" } : zone ? { id: zone.id, kind: "zone" } : { id: node.id, kind: "node" })}><circle className={`node-halo ${selected ? "selected-halo" : ""}`} cx={p.x} cy={p.y} r={facility ? 18 : 12} />{facility ? <><rect x={p.x - 10} y={p.y - 10} width="20" height="20" rx="3" className="hospital-plate" /><path d={`M${p.x - 5} ${p.y} H${p.x + 5} M${p.x} ${p.y - 5} V${p.y + 5}`} className="hospital-cross" /><title>{facility.id} · emergency facility</title></> : <circle cx={p.x} cy={p.y} r="4" className="node-core" />}<text x={p.x + 5} y={p.y - 10} className="node-id">{node.id.replace("J-", "")}</text></g>; })}
    {layers.has("access") && input.zones.map((zone) => { const p = positions[zone.nodeId]; if (!p) return null; const result = run?.zoneAccess.find((item) => item.zoneId === zone.id); const selected = selection.id === zone.id; return <g key={zone.id} className="access-target" role="button" tabIndex={0} aria-label={`Select access zone ${zone.id}, ${number(zone.population, 0)} synthetic residents, ${result?.breach ? "target exceeded" : "within target"}`} aria-pressed={selected} onClick={() => onSelect({ id: zone.id, kind: "zone" })} onKeyDown={(event) => keySelect(event, { id: zone.id, kind: "zone" })}><circle cx={p.x} cy={p.y} r={selected ? 25 : 20} className={result?.breach ? "zone-ring breach-ring" : "zone-ring"} /><title>{zone.id} · access target {number(zone.targetMinutes, 2)} minutes</title></g>; })}
    {layers.has("demand") && input.demandPairs.map((pair) => { const p = positions[pair.origin]; return p ? <g key={pair.id} className="demand-marker"><circle cx={p.x} cy={p.y} r="30" /><title>{pair.id}: {number(pair.vehiclesPerHour, 0)} synthetic vehicles/hour</title></g> : null; })}
    {layers.has("power") && input.components.map((component) => { const p = componentPositions[component.id]; if (!p) return null; const failed = run?.failedComponents.includes(component.id) ?? false; const restored = !failed && (simulation?.disrupted.failedComponents.includes(component.id) ?? false) && view === "mitigated"; const selected = selection.id === component.id; const source = component.kind === "substation"; const shape = source ? <path d={`M${p.x} ${p.y - 10} L${p.x + 10} ${p.y} L${p.x} ${p.y + 10} L${p.x - 10} ${p.y} Z`} className="substation-shape" /> : <><rect x={p.x - 7} y={p.y - 7} width="14" height="14" rx="2" className="signal-shape" /><path d={`M${p.x - 4} ${p.y} H${p.x + 4} M${p.x} ${p.y - 4} V${p.y + 4}`} className="signal-cross" /></>; return <g key={component.id} className={`component-marker ${failed ? "component-failed" : ""}`} role="button" tabIndex={0} aria-label={`${titleFromId(component.id)}, ${source ? "power source" : "signal controller"}, ${failed ? "failed" : restored ? "restored" : "available"}`} aria-pressed={selected} onClick={() => onSelect({ id: component.id, kind: "component" })} onKeyDown={(event) => keySelect(event, { id: component.id, kind: "component" })}><circle cx={p.x} cy={p.y} r="17" className={`component-focus ${selected ? "selected-halo" : ""}`} />{shape}<text x={p.x + 12} y={p.y + 3} className="asset-caption">{titleFromId(component.id)}</text><rect x={p.x + 11} y={p.y - 15} width="34" height="13" rx="2" className={`component-state ${failed ? "state-off" : restored ? "state-backup" : ""}`} /><text x={p.x + 16} y={p.y - 6} className="component-state-text">{failed ? "OFF" : restored ? "BACKUP" : "ON"}</text></g>; })}
    <text x="780" y="45" textAnchor="middle" className="district-label">N</text>
  </svg>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
