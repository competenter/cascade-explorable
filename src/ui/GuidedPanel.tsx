import React, { useEffect, useMemo, useRef } from "react";
import { Fold } from "./Fold";
import { buildReveal, GUIDED_TITLES, OUTCOME_CHOICES, type ExperimentRun, type GuidedExperiment, type GuidedId, type Outcome } from "../explorable/guided";

export interface GuidedPanelProps {
  experiment: GuidedExperiment | null;
  loading: boolean;
  ids: readonly GuidedId[];
  currentId: GuidedId;
  position: number;
  total: number;
  phase: "predict" | "result";
  prediction: Outcome | null;
  done: Partial<Record<GuidedId, { prediction: Outcome; actual: Outcome }>>;
  run: ExperimentRun | null;
  reference: ExperimentRun | null;
  labelOf: (segmentId: string) => string;
  onPredict: (outcome: Outcome) => void;
  onRun: () => void;
  onShowMap: () => void;
  onTryAgain: () => void;
  onPick: (id: GuidedId) => void;
  onNext: () => void;
}

export function GuidedPanel(p: GuidedPanelProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  // Keyboard and screen-reader users land on the new content after running or resetting an experiment.
  useEffect(() => { if (first.current) { first.current = false; return; } headingRef.current?.focus(); }, [p.phase, p.currentId]);
  const reveal = useMemo(() => p.experiment && p.run && p.prediction ? buildReveal(p.experiment, p.prediction, p.run, p.reference ?? undefined) : null, [p.experiment, p.run, p.prediction, p.reference]);
  const last = p.position >= p.total - 1;

  return <section className="xp-card xp-guided" aria-labelledby="xp-guided-title" data-testid="guided-panel" data-experiment={p.currentId} data-phase={p.phase} data-ready={p.experiment ? "true" : "false"}>
    <nav aria-label="Guided experiments"><ol className="xp-steps">
      {(p.ids.length ? p.ids : [p.currentId]).map((id, index) => <li key={id}>
        <button type="button" aria-current={id === p.currentId ? "step" : undefined} className={id === p.currentId ? "on" : ""} onClick={() => p.onPick(id)} aria-label={`Experiment ${index + 1}: ${GUIDED_TITLES[id]}${p.done[id] ? " (completed)" : ""}`} data-testid={`step-${id}`}>{p.done[id] ? "✓" : index + 1}</button>
      </li>)}
    </ol></nav>
    <p className="xp-eyebrow">Experiment {p.position + 1} of {Math.max(p.total, 1)}</p>
    <h2 id="xp-guided-title" ref={headingRef} tabIndex={-1} className="xp-guided-title">{GUIDED_TITLES[p.currentId]}</h2>
    {p.loading && <p className="xp-hint" role="status">Looking for the right road with the simulation…</p>}
    {!p.loading && !p.experiment && <p className="xp-hint">This experiment is not available in this network.</p>}
    {p.experiment && <>
      <p className="xp-concept"><b>Idea:</b> {p.experiment.concept}</p>
      <p className="xp-question" data-testid="guided-question">{p.experiment.question}</p>
      {p.phase === "predict" && <>
        <fieldset className="xp-choices"><legend>Your prediction</legend>
          {OUTCOME_CHOICES.map((choice) => <label key={choice.id} className={p.prediction === choice.id ? "on" : ""}>
            <input type="radio" name="prediction" value={choice.id} checked={p.prediction === choice.id} onChange={() => p.onPredict(choice.id)} data-testid={`predict-${choice.id}`} />
            <span><b>{choice.label}</b><small className={p.prediction === choice.id ? "" : "xp-sr"}>{choice.detail}</small></span>
          </label>)}
        </fieldset>
        <button type="button" className="xp-act close" disabled={!p.prediction} onClick={p.onRun} data-testid="guided-run">{p.prediction ? `Close road ${p.experiment.setup.closed.map(p.labelOf).join(", ")} and run the simulation` : "Choose a prediction to run the simulation"}</button>
      </>}
      {p.phase === "result" && reveal && <div className={`xp-reveal ${reveal.verdict}`} data-testid="guided-reveal" data-verdict={reveal.verdict} data-actual={reveal.actual}>
        <p className="xp-verdict"><span aria-hidden="true">{reveal.verdict === "match" ? "✓" : "↔"}</span> {reveal.headline}</p>
        <Fold label="What happened"><ul>{reveal.lines.map((line, index) => <li key={index}>{line}</li>)}</ul></Fold>
        <button type="button" className="xp-showmap" onClick={p.onShowMap} data-testid="guided-showmap">↑ See it on the map</button>
        <div className="xp-reveal-actions">
          <button type="button" className="xp-act reopen" onClick={p.onTryAgain} data-testid="guided-retry">↺ Reset and predict again</button>
          <button type="button" className="xp-act close" onClick={p.onNext} data-testid="guided-next">{last ? "Finish: try free play →" : "Next experiment →"}</button>
        </div>
      </div>}
    </>}
  </section>;
}
