import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ScenarioInput } from "../types";
import { listSegments } from "../explorable/closures";
import { buildGuidedExperiment, buildReveal, GUIDED_IDS, runSetup, type GuidedExperiment, type GuidedId, type Outcome, type Setup } from "../explorable/guided";
import { extractFacts } from "../explorable/facts";
import { explain } from "../explorable/explain";
import { formatPercentChange, roadLoads } from "../explorable/indicators";
import { buildNetworks, splitByExistence, type NetworkId } from "../explorable/networks";
import { roadClassLabel, roadLabel } from "../explorable/names";
import { runClosureExperiment, closureStats } from "../explorable/runClosure";
import { formatHash, type ExplorerRoute, type Route } from "../explorable/routing";
import { sweepSingleClosures } from "../explorable/sweep";
import { ClosureMap } from "./ClosureMap";
import { GuidedPanel } from "./GuidedPanel";
import { LearnPanel } from "./LearnPanel";
import { Fold } from "./Fold";
import { Tutorial, tutorialSeen } from "./Tutorial";
import { isTutorialReady, TUTORIAL_TEXT } from "./tutorialText";
import { NetworkCompare, type CompareRow } from "./NetworkCompare";
import "./explorer.css";

export type TrafficLevel = 1 | 1.5 | 2;
export const TRAFFIC_LEVELS: ReadonlyArray<{ value: TrafficLevel; label: string }> = [
  { value: 1, label: "Normal traffic" }, { value: 1.5, label: "50% more traffic" }, { value: 2, label: "Double traffic" }
];

type State = {
  network: NetworkId; demand: number; closed: string[]; selected: string | null; note: string;
  view: "after" | "before";
  phase: "predict" | "result"; prediction: Outcome | null;
  /** The guided experiment that was last run, so a result is only ever credited to the experiment that produced it. */
  ran: GuidedId | null;
  done: Partial<Record<GuidedId, { prediction: Outcome; actual: Outcome }>>;
  /** Roads the visitor has closed at some point, per network. Powers the "find the weak spots" challenge. */
  everClosed: Record<NetworkId, string[]>;
};
type Action =
  | { t: "enter" }
  | { t: "select"; id: string } | { t: "close"; id: string } | { t: "reopen"; id: string } | { t: "reset" }
  | { t: "network"; network: NetworkId; keep: string[]; note: string } | { t: "demand"; demand: number }
  | { t: "view"; view: "after" | "before" }
  | { t: "predict"; outcome: Outcome } | { t: "run"; id: GuidedId; setup: Setup } | { t: "tryAgain" } | { t: "finish"; id: GuidedId; actual: Outcome };

const FRESH = { network: "original" as NetworkId, demand: 1, closed: [] as string[], selected: null, note: "", view: "after" as const, phase: "predict" as const, prediction: null, ran: null };
const INITIAL: State = { ...FRESH, done: {}, everClosed: { original: [], reduced: [] } };
const uniq = (ids: string[]) => [...new Set(ids)];

function reducer(state: State, action: Action): State {
  switch (action.t) {
    case "enter": return { ...state, ...FRESH };
    case "select": return { ...state, selected: action.id, note: "" };
    case "close": return state.closed.includes(action.id) ? state : { ...state, selected: action.id, view: "after", closed: [...state.closed, action.id], everClosed: { ...state.everClosed, [state.network]: uniq([...state.everClosed[state.network], action.id]) } };
    case "reopen": return { ...state, closed: state.closed.filter((id) => id !== action.id) };
    case "reset": return { ...state, network: "original", demand: 1, closed: [], selected: null, view: "after", phase: "predict", prediction: null, note: "All roads reopened. Baseline restored." };
    case "network": return { ...state, network: action.network, closed: action.keep, selected: null, view: "after", note: action.note, everClosed: { ...state.everClosed, [action.network]: uniq([...state.everClosed[action.network], ...action.keep]) } };
    case "demand": return { ...state, demand: action.demand, view: "after", note: "" };
    case "view": return { ...state, view: action.view };
    case "predict": return { ...state, prediction: action.outcome };
    case "run": return { ...state, network: action.setup.network, demand: action.setup.demand, closed: action.setup.closed, selected: action.setup.closed[0] ?? null, phase: "result", ran: action.id, view: "after", note: "", everClosed: { ...state.everClosed, [action.setup.network]: uniq([...state.everClosed[action.setup.network], ...action.setup.closed]) } };
    case "tryAgain": return { ...state, ...FRESH, note: "Experiment reset. Make a new prediction." };
    case "finish": return { ...state, done: { ...state.done, [action.id]: { prediction: state.prediction ?? action.actual, actual: action.actual } } };
  }
}

const whole = (value: number) => Math.round(value).toLocaleString("en");

function Chip({ tone, children }: { tone: "up" | "down" | "flat"; children: React.ReactNode }) {
  return <span className={`xp-chip xp-chip-${tone}`}>{children}</span>;
}

export interface ClosureExplorerProps {
  input: ScenarioInput;
  positions: Record<string, { x: number; y: number }>;
  cityName: string;
  route: ExplorerRoute;
  onRoute: (route: Route) => void;
}

export function ClosureExplorer({ input: city, positions, cityName, route, onRoute }: ClosureExplorerProps) {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const [showGhost, setShowGhost] = useState(true);
  const mapColRef = useRef<HTMLDivElement>(null);
  // Offered only once its wording exists; ?tutorial=preview (and the dev server) show the unwritten version.
  const tutorialAvailable = useMemo(() => import.meta.env.DEV || isTutorialReady() || new URLSearchParams(window.location.search).get("tutorial") === "preview", []);
  const [tour, setTour] = useState<null | "first-visit" | "asked">(() => tutorialAvailable && !tutorialSeen() && !window.location.hash ? "first-visit" : null);
  const tourButton = useRef<HTMLButtonElement>(null);
  const networks = useMemo(() => buildNetworks(city), [city]);
  const mode = route.mode;
  const routeKey = formatHash(route) || "#";

  // Entering another experiment or mode starts from a clean slate: no closure, prediction or view carries over.
  const firstRender = useRef(true);
  useEffect(() => { if (firstRender.current) { firstRender.current = false; return; } dispatch({ t: "enter" }); }, [routeKey]);

  // Guided experiments are found by sweeping the real engine. Do it after first paint, one experiment per task.
  const currentId: GuidedId = route.mode === "guided" && route.experiment ? route.experiment : GUIDED_IDS[0];
  const [built, setBuilt] = useState<Partial<Record<GuidedId, GuidedExperiment | null>>>({});
  useEffect(() => {
    let cancelled = false; let timer = 0; let index = 0;
    const order: GuidedId[] = [currentId, ...GUIDED_IDS.filter((id) => id !== currentId)];
    const step = () => {
      if (cancelled || index >= order.length) return;
      const id = order[index++]!;
      const experiment = buildGuidedExperiment(city, id);
      setBuilt((previous) => previous[id] === experiment ? previous : { ...previous, [id]: experiment });
      timer = window.setTimeout(step, 0);
    };
    timer = window.setTimeout(step, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [city, currentId]);
  const available = GUIDED_IDS.filter((id) => built[id] !== null);
  const experiment = mode === "guided" ? built[currentId] : undefined;
  const guidedPosition = Math.max(0, available.indexOf(currentId));

  // What the map and indicators show right now.
  const effective: Setup = mode === "guided" && state.phase === "predict" && experiment
    ? { network: experiment.setup.network, demand: experiment.setup.demand, closed: [] }
    : { network: state.network, demand: state.demand, closed: state.closed };
  const network = networks[effective.network];
  const input = network.input;
  const segments = network.segments;
  const byId = useMemo(() => new Map(segments.map((segment) => [segment.id, segment])), [segments]);
  const outcome = useMemo(() => {
    try { return { ok: true as const, result: runClosureExperiment(input, effective.closed, effective.demand) }; }
    catch (cause) { return { ok: false as const, message: cause instanceof Error ? cause.message : "The simulation could not run." }; }
  }, [input, effective.closed.join("|"), effective.demand]);
  const baselineOutcome = useMemo(() => runClosureExperiment(input, [], effective.demand), [input, effective.demand]);
  const result = outcome.ok ? outcome.result : baselineOutcome;
  const facts = useMemo(() => extractFacts(input, result.baseline, result.live, result.closed, effective.demand), [input, result, effective.demand]);
  const explanation = useMemo(() => explain(facts), [facts]);
  const baseLoads = useMemo(() => roadLoads(input, result.baseline), [input, result.baseline]);
  const demand = input.demandPairs.reduce((sum, pair) => sum + pair.vehiclesPerHour, 0) * effective.demand;

  const sel = state.selected ? byId.get(state.selected) : undefined;
  const selBase = sel ? baseLoads.get(sel.id) : undefined;
  const selClosed = sel ? state.closed.includes(sel.id) : false;
  const labelOf = (id: string) => { const s = byId.get(id) ?? networks.original.segments.find((segment) => segment.id === id); return s ? roadLabel(s.from, s.to) : id; };

  const { travelTime, overloaded, stranded } = facts.indicators;
  const touched = result.closed.length > 0;
  const dOver = overloaded.live.length - overloaded.baseline.length;
  const dStranded = stranded.live - stranded.baseline;

  // Guided runs: the engine's answer for the experiment's own setup and its reference, never recomputed by hand.
  const guidedRun = useMemo(() => experiment && state.phase === "result" ? runSetup(city, experiment.setup) : null, [city, experiment, state.phase]);
  const referenceRun = useMemo(() => experiment?.reference && state.phase === "result" ? runSetup(city, experiment.reference) : null, [city, experiment, state.phase]);
  useEffect(() => { if (guidedRun && experiment && state.ran === experiment.id) dispatch({ t: "finish", id: experiment.id, actual: guidedRun.outcome }); }, [guidedRun, experiment]);

  // Spoken descriptions of each indicator, so the change is stated in words and not only by colour or glyph.
  const timeSpeech = !touched ? `City travel time: baseline, ${whole(travelTime.baseline)} vehicle-minutes per hour.`
    : `City travel time: ${formatPercentChange(travelTime.changePercent) === "no change" ? "no change" : `${travelTime.changePercent > 0 ? "up" : "down"} ${formatPercentChange(travelTime.changePercent).replace(/^[+−]/, "")}`}, from ${whole(travelTime.baseline)} to ${whole(travelTime.live)} vehicle-minutes per hour.${stranded.live > 0 && travelTime.changePercent < 0 ? " It is lower only because stranded trips no longer travel." : ""}`;
  const overSpeech = `Roads over capacity: ${overloaded.live.length}${touched ? `, ${dOver === 0 ? "no change from" : `${Math.abs(dOver)} ${dOver > 0 ? "more than" : "fewer than"}`} the baseline of ${overloaded.baseline.length}` : ` at baseline`}.`;
  const strandedSpeech = stranded.live > 0 ? `Trips cut off: ${whole(stranded.live)} vehicles per hour, ${Math.round(stranded.share * 100)} percent of all trips.` : "Trips cut off: none. Every trip still has a route.";
  // Screen readers hear whether the prediction held, not only what changed on the map.
  const verdict = experiment && guidedRun && state.prediction && state.ran === experiment.id ? `${buildReveal(experiment, state.prediction, guidedRun, referenceRun ?? undefined).headline} ` : "";
  const live = state.note || (touched ? `${verdict}${explanation.headline} City travel time ${formatPercentChange(travelTime.changePercent)}. Overloaded roads ${overloaded.live.length}, was ${overloaded.baseline.length}. Trips cut off ${stranded.live > 0 ? `${whole(stranded.live)} vehicles per hour` : "none"}.` : "");

  const expect = !sel ? null : selClosed ? "This road is closed. Reopen it to give its traffic back." : (selBase?.flow ?? 0) < 1
    ? "No modelled trip uses this road today, so closing it should change nothing."
    : `Closing blocks both directions. The ${whole(selBase?.flow ?? 0)} vehicles per hour that use it today must find other routes, and the model recomputes every route.`;

  function switchNetwork(next: NetworkId) {
    if (next === state.network) return;
    const { present, absent } = splitByExistence(networks[next], state.closed);
    const noteParts = [`Switched to the ${networks[next].hypothetical ? "hypothetical network with fewer connections" : "original city"}.`];
    if (present.length) noteParts.push(`${present.length} closed ${present.length === 1 ? "road was" : "roads were"} carried over.`);
    if (absent.length) noteParts.push(`${absent.length} closed ${absent.length === 1 ? "road does" : "roads do"} not exist in this network, so ${absent.length === 1 ? "it was" : "they were"} not carried over.`);
    dispatch({ t: "network", network: next, keep: present, note: noteParts.join(" ") });
  }

  // Free-play comparison: the same closures in both networks (roads missing from one are skipped, and the table says so).
  const compareRows: CompareRow[] = useMemo(() => {
    if (mode === "guided") {
      if (!guidedRun || !experiment) return [];
      const rows: CompareRow[] = [{ label: networks[guidedRun.setup.network].label + (guidedRun.setup.demand !== 1 ? ` · ${TRAFFIC_LEVELS.find((level) => level.value === guidedRun.setup.demand)?.label ?? ""}` : ""), hypothetical: networks[guidedRun.setup.network].hypothetical, run: guidedRun, skipped: 0, current: true }];
      if (referenceRun && experiment.reference) rows.unshift({ label: experiment.reference.label, hypothetical: networks[experiment.reference.network].hypothetical, run: referenceRun, skipped: 0, current: false });
      return rows.length > 1 ? rows : [];
    }
    if (!state.closed.length) return [];
    return (["original", "reduced"] as NetworkId[]).map((id) => {
      const { present, absent } = splitByExistence(networks[id], state.closed);
      const run = runSetup(city, { network: id, demand: state.demand, closed: present });
      return { label: networks[id].label, hypothetical: networks[id].hypothetical, run, skipped: absent.length, current: id === state.network };
    });
  }, [mode, guidedRun, referenceRun, experiment, networks, state.closed.join("|"), state.demand, state.network, city]);

  // The weak-spot challenge: how many of the roads that cut trips off in the reduced network has the visitor found?
  const weakSpots = useMemo(() => state.network === "reduced" && mode === "free" ? sweepSingleClosures(networks.reduced.input, 1).stranding : [], [state.network, mode, networks]);
  const foundSpots = weakSpots.filter((row) => state.everClosed.reduced.includes(row.segmentId));

  const go = (next: Route) => onRoute(next);
  const modeButton = (target: "guided" | "free", text: string) => <button type="button" className={`xp-tab${mode === target ? " on" : ""}`} aria-pressed={mode === target} onClick={() => go(target === "guided" ? { view: "explorer", mode: "guided", experiment: null } : { view: "explorer", mode: "free" })} data-testid={`mode-${target}`}>{text}</button>;

  return <div className={`xp${tour ? " is-touring" : ""}`} data-testid="explorer" data-mode={mode} data-network={effective.network} data-traffic={effective.demand} data-compute-ms={closureStats.lastComputeMs.toFixed(2)} data-explanation-kind={explanation.kind}>
    <header className="xp-top">
      <span className="xp-brand"><b>CASCADE</b> <span>an explorable</span></span>
      <nav className="xp-modes" aria-label="Explorable sections">{modeButton("guided", "Guided experiments")}{modeButton("free", "Free play")}</nav>
      <div className="xp-top-end">
        {tutorialAvailable && <button ref={tourButton} type="button" className="xp-tour-open" onClick={() => setTour("asked")} data-testid="tutorial-open">{TUTORIAL_TEXT.openButton}</button>}
        <a className="xp-workshop-link" href="#workshop" aria-label="Network overview and power-outage workshop" onClick={(event) => { event.preventDefault(); go({ view: "workshop" }); }}>Network overview →</a>
      </div>
    </header>
    <main className="xp-main" id="main">
      <section className="xp-stage" aria-label="City map and results">
        <div className="xp-mapcol" ref={mapColRef}>
          <section className="xp-intro" aria-labelledby="xp-title">
            <h1 id="xp-title">What happens when a road closes?</h1>
            <Fold className="xp-about" label="Fictional city · simplified model">
              <p className="xp-kicker">How do redundancy, capacity and alternative routes decide whether a city can take a disruption?</p>
              <p className="xp-lede">{`${cityName} is an invented city of ${city.nodes.length} intersections joined by ${networks.original.segments.length} roads. Every hour, ${whole(city.demandPairs.reduce((sum, pair) => sum + pair.vehiclesPerHour, 0))} vehicles make ${city.demandPairs.length} regular trips. `}{mode === "guided" ? "Make a prediction, close a road, and see whether the model agrees." : "Choose any road, close it, and watch where the traffic goes."}</p>
              <p className="xp-model">An educational model that finds each driver's cheapest route as roads fill up. It is not a prediction of any real city's traffic.</p>
            </Fold>
          </section>
          {network.hypothetical && <p className="xp-hypo-banner" role="note" data-testid="hypothetical-banner"><b>Hypothetical network.</b> {cityName} with {network.removed.length} of its {networks.original.segments.length} roads removed, to test what less redundancy does. This is not the original city.</p>}
          <div className="xp-mapbar">
            <span className="xp-eyebrow" data-testid="map-status">{network.label}{effective.demand !== 1 ? ` · ${TRAFFIC_LEVELS.find((level) => level.value === effective.demand)?.label.toLowerCase()}` : ""} · {touched ? `${result.closed.length} ${result.closed.length === 1 ? "road" : "roads"} closed` : "all roads open"}</span>
            {touched && <div className="xp-viewswitch" role="group" aria-label="Map view">
              <button type="button" aria-pressed={state.view === "before"} onClick={() => dispatch({ t: "view", view: "before" })} data-testid="view-before">Before</button>
              <button type="button" aria-pressed={state.view === "after"} onClick={() => dispatch({ t: "view", view: "after" })} data-testid="view-after">After</button>
            </div>}
          </div>
          <div className={`xp-mapframe${network.hypothetical ? " is-hypothetical" : ""}`}><ClosureMap input={input} positions={positions} result={result} facts={facts} selected={state.selected} showGhost={showGhost} view={state.view} removed={network.removed} hypothetical={network.hypothetical} onSelect={(id) => dispatch({ t: "select", id })} /></div>
          <section className="xp-score" aria-labelledby="xp-ind-title">
            <h2 id="xp-ind-title" className="xp-sr">Three indicators · baseline vs now</h2>
            <div className="xp-ind">
              <div className="xp-metric" role="group" aria-label={timeSpeech} data-testid="indicator-time" data-change={travelTime.changePercent.toFixed(4)}>
                <span className="xp-m-label">City travel time</span>
                <strong className="xp-m-value">{touched ? formatPercentChange(travelTime.changePercent) : "Baseline"}</strong>
                <span className="xp-m-sub">{whole(travelTime.baseline)} → {whole(travelTime.live)} vehicle-minutes per hour{stranded.live > 0 && travelTime.changePercent < 0 && <b className="xp-warn" data-testid="stranded-caveat"> · lower only because stranded trips no longer travel</b>}</span>
              </div>
              <div className="xp-metric" role="group" aria-label={overSpeech} data-testid="indicator-overloaded" data-baseline={overloaded.baseline.length} data-live={overloaded.live.length}>
                <span className="xp-m-label">Roads over capacity</span>
                <strong className="xp-m-value">{overloaded.live.length}</strong>
                <span className="xp-m-sub">Baseline {overloaded.baseline.length} {touched && (dOver === 0 ? <Chip tone="flat">no change</Chip> : dOver > 0 ? <Chip tone="up">▲ {dOver} more</Chip> : <Chip tone="down">▼ {Math.abs(dOver)} fewer</Chip>)}</span>
              </div>
              <div className="xp-metric" role="group" aria-label={strandedSpeech} data-testid="indicator-stranded" data-live={stranded.live.toFixed(3)}>
                <span className="xp-m-label">Trips cut off</span>
                <strong className="xp-m-value">{stranded.live > 0 ? `${whole(stranded.live)}` : "None"}</strong>
                <span className="xp-m-sub">{stranded.live > 0 ? `vehicles per hour (${Math.round(stranded.share * 100)}% of all trips)` : "Every trip still has a route"} {touched && dStranded > 0 && <Chip tone="up">▲ {whole(dStranded)} more</Chip>}</span>
              </div>
            </div>
          </section>

          <ul className="xp-legend" aria-label="Map key">
            <li><i className="k k-flow" />Traffic (thicker = more vehicles)</li>
            <li><i className="k k-busy" />Over 70% of capacity</li>
            <li><i className="k k-over" />Over capacity <b>!</b></li>
            <li><i className="k k-ghost" />Baseline ghost</li>
            <li><i className="k k-closed" />Closed ✕</li>
            <li><i className="k k-up" />More traffic <b className="up">▲</b></li>
            <li><i className="k k-down" />Less traffic <b className="down">▼</b></li>
            {network.hypothetical && <li><i className="k k-removed" />Road removed in this network</li>}
          </ul>
          <label className="xp-ghost-toggle"><input type="checkbox" checked={showGhost} onChange={(event) => setShowGhost(event.target.checked)} /> Show baseline traffic as a ghost</label>
        </div>

        <div className="xp-side">
          {mode === "guided" && <GuidedPanel
            experiment={experiment ?? null} loading={experiment === undefined} ids={available} currentId={currentId} position={guidedPosition} total={available.length}
            phase={state.phase} prediction={state.prediction} done={state.done} run={guidedRun} reference={referenceRun} labelOf={labelOf}
            onPredict={(outcome) => dispatch({ t: "predict", outcome })}
            onRun={() => experiment && dispatch({ t: "run", id: experiment.id, setup: experiment.setup })}
            onShowMap={() => mapColRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}
            onTryAgain={() => dispatch({ t: "tryAgain" })}
            onPick={(id) => go({ view: "explorer", mode: "guided", experiment: id })}
            onNext={() => { const next = available[guidedPosition + 1]; if (next) go({ view: "explorer", mode: "guided", experiment: next }); else go({ view: "explorer", mode: "free" }); }}
          />}

          {mode === "free" && <section className="xp-card xp-controls" aria-labelledby="xp-design-title" data-testid="design-controls">
            <h2 id="xp-design-title" className="xp-sr">Network design and traffic</h2>
            <div className="xp-seg-control" role="group" aria-label="Network design">
              {(["original", "reduced"] as NetworkId[]).map((id) => <button key={id} type="button" aria-pressed={state.network === id} onClick={() => switchNetwork(id)} data-testid={`network-${id}`}>{networks[id].hypothetical ? "Hypothetical: fewer connections" : "Original city"}</button>)}
            </div>
            <div className="xp-seg-control" role="group" aria-label="Traffic level">
              {TRAFFIC_LEVELS.map((level) => <button key={level.value} type="button" aria-pressed={state.demand === level.value} onClick={() => dispatch({ t: "demand", demand: level.value })} data-testid={`traffic-${level.value}`}>{level.label}</button>)}
            </div>
            <Fold label="Network design and traffic">
            <p className="xp-hint">{state.network === "reduced" ? `${network.removed.length} of the city's ${networks.original.segments.length} roads (all of them north-south) are removed. It is a teaching experiment, not a proposal.` : "The city as authored. Switch to the hypothetical network to repeat the same closures with fewer alternative routes."}</p>
            <p className="xp-hint">Traffic level scales every trip ({whole(demand)} vehicles per hour now). The model was tested from 0.5× to 3×; this explorable offers 1×, 1.5× and 2×.</p>
            </Fold>
            {state.network === "reduced" && weakSpots.length > 0 && <p className="xp-challenge" data-testid="weak-spots">Challenge: in this network, <b>{weakSpots.length}</b> single closures cut trips off. You have found <b data-testid="weak-spots-found">{foundSpots.length}</b>.{foundSpots.length === weakSpots.length ? " That is all of them." : ""}</p>}
          </section>}

          {(mode === "free" || state.selected) && <section className="xp-card xp-select" aria-labelledby="xp-sel-title" data-testid="road-card">
            <h2 id="xp-sel-title" className="xp-eyebrow">Selected road</h2>
            {!sel && <p className="xp-hint">Select a road on the map, or choose one here.</p>}
            {sel && <>
              <p className="xp-road-name"><strong>{labelOf(sel.id)}</strong> <span>{roadClassLabel(sel.roadClass)}</span></p>
              <div className={`xp-gauge ${(selBase?.load ?? 0) > 1 ? "over" : (selBase?.load ?? 0) > 0.7 ? "busy" : ""}`} aria-hidden="true"><i style={{ width: `${Math.min(100, (selBase?.load ?? 0) / 1.5 * 100)}%` }} /><b /></div>
              <dl className="xp-facts">
                <div><dt>Traffic today</dt><dd>{whole(selBase?.flow ?? 0)} <small>vehicles per hour</small></dd></div>
                <div><dt>Capacity</dt><dd>{whole(selBase?.capacity ?? 0)} <small>per direction</small></dd></div>
                <div><dt>Busiest direction</dt><dd>{Math.round((selBase?.load ?? 0) * 100)}% <small>of capacity</small></dd></div>
              </dl>
              {mode === "free" ? <>
                <p className="xp-expect" data-testid="expect">{expect}</p>
                <button type="button" className={`xp-act ${selClosed ? "reopen" : "close"}`} onClick={() => dispatch({ t: selClosed ? "reopen" : "close", id: sel.id })} data-testid="toggle-closure">{selClosed ? `Reopen road ${labelOf(sel.id)}` : `Close road ${labelOf(sel.id)}`}</button>
              </> : <p className="xp-expect">In the guided experiments the closure is chosen for you. <a href="#free-play" onClick={(event) => { event.preventDefault(); go({ view: "explorer", mode: "free" }); }}>Try closing this road in free play</a>.</p>}
            </>}
            {mode === "free" && <label className="xp-pick">Or choose a road
              <select value={state.selected ?? ""} onChange={(event) => event.target.value && dispatch({ t: "select", id: event.target.value })}>
                <option value="">Choose a road…</option>
                {segments.map((segment) => <option key={segment.id} value={segment.id}>{roadLabel(segment.from, segment.to)} · {roadClassLabel(segment.roadClass)}{state.closed.includes(segment.id) ? " (closed)" : ""}</option>)}
              </select>
            </label>}
          </section>}

          {compareRows.length > 1 && <NetworkCompare rows={compareRows} labelOf={labelOf} />}

          <section className={mode === "guided" ? "xp-sr" : "xp-card xp-explain"} aria-labelledby="xp-exp-title" data-testid="explanation">
            <h2 id="xp-exp-title" className="xp-sr">What happened</h2>
            {!outcome.ok && <p role="alert" className="xp-error">{outcome.message} The last valid result is shown.</p>}
            <p className="xp-headline" data-testid="headline">{explanation.headline}</p>
            {explanation.details.length > 0 && mode === "free" && <Fold label="What happened"><ul>{explanation.details.map((line, index) => <li key={index}>{line}</li>)}</ul></Fold>}
            {explanation.details.length > 0 && mode === "guided" && <ul className="xp-sr">{explanation.details.map((line, index) => <li key={index}>{line}</li>)}</ul>}
            <p className="xp-caveat">{explanation.caveat}</p>
          </section>

          {mode === "free" && <div className="xp-actions">
            {state.closed.length > 0 && <ul className="xp-closed-list" aria-label="Closed roads">{state.closed.map((id) => <li key={id}><button type="button" onClick={() => dispatch({ t: "reopen", id })} aria-label={`Reopen road ${labelOf(id)}`}>{labelOf(id)} <span aria-hidden="true">×</span></button></li>)}</ul>}
            <button type="button" className="xp-reset" onClick={() => dispatch({ t: "reset" })} disabled={!touched && !state.selected && state.network === "original" && state.demand === 1} data-testid="reset">↺ Reset to the original city</button>
          </div>}
        </div>
      </section>
      <LearnPanel />
      <footer className="xp-foot" data-testid="provenance"><p>Every graphic on this page is drawn in code. It loads no images, audio, fonts or outside data, and every number comes from the simulation running in your browser. {cityName} and its traffic are invented.</p></footer>
      <p className="xp-sr" role="status" aria-live="polite" data-testid="live-region">{live}</p>
      {tour && <Tutorial mode={mode} selected={state.selected} closed={state.closed} takeFocus={tour === "asked"}
        onMode={(next) => go(next === "free" ? { view: "explorer", mode: "free" } : { view: "explorer", mode: "guided", experiment: null })}
        onSelect={(id) => dispatch({ t: "select", id })} onCloseRoad={(id) => dispatch({ t: "close", id })}
        onDone={() => { setTour(null); tourButton.current?.focus({ preventScroll: true }); }} />}
    </main>
  </div>;
}
