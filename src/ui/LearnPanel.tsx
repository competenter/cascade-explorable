import React, { useState } from "react";
import { Fold } from "./Fold";
import { bprMultiplier, BPR, CONCEPTS, DEEPER_NOTES, MODEL_LIMITS } from "../explorable/concepts";

/** Interactive BPR curve: drag the load and read the model's own slowdown. The number is computed, not typed. */
function BprWidget() {
  const [percent, setPercent] = useState(100);
  const multiplier = bprMultiplier(percent / 100);
  const points = Array.from({ length: 61 }, (_, i) => { const load = i / 40; const x = 10 + (load / 1.5) * 280; const y = 110 - Math.min(1, (bprMultiplier(load) - 1) / 0.9) * 100; return `${x.toFixed(1)},${y.toFixed(1)}`; }).join(" ");
  const cx = 10 + (percent / 150) * 280; const cy = 110 - Math.min(1, (multiplier - 1) / 0.9) * 100;
  return <div className="xp-bpr" data-testid="bpr-widget">
    <label htmlFor="xp-bpr-range">Vehicles on a road, as a share of its capacity: <b data-testid="bpr-load">{percent}%</b></label>
    <input id="xp-bpr-range" type="range" min={0} max={150} step={5} value={percent} onChange={(event) => setPercent(Number(event.target.value))} />
    <p data-testid="bpr-result" aria-live="polite">A trip takes <b>{multiplier.toFixed(2)}×</b> as long as on an empty road (+{((multiplier - 1) * 100).toFixed(1)}%).</p>
    <svg viewBox="0 0 300 120" role="img" aria-label={`Curve of travel time against load. At ${percent} percent of capacity the model's multiplier is ${multiplier.toFixed(2)}.`}>
      <line x1="10" y1="110" x2="290" y2="110" className="ax" /><line x1={10 + (100 / 150) * 280} y1="10" x2={10 + (100 / 150) * 280} y2="110" className="cap" />
      <polyline points={points} className="curve" /><circle cx={cx} cy={cy} r="5" className="dot" />
      <text x={10 + (100 / 150) * 280 + 4} y="22" className="lbl">capacity</text>
    </svg>
    <p className="xp-formula">t = t₀ × (1 + {BPR.alpha} × (x / c)<sup>{BPR.beta}</sup>)</p>
  </div>;
}

export function LearnPanel() {
  return <section className="xp-learn" aria-labelledby="xp-learn-title" data-testid="learn-panel">
    <h2 id="xp-learn-title">How it works</h2>
    <div className="xp-learn-grid">
      <div>
        <h3>Seven ideas</h3>
        <div className="xp-concepts">{CONCEPTS.map((concept) => <Fold key={concept.id} label={concept.term}><p>{concept.meaning}</p></Fold>)}</div>
      </div>
      <div>
        <h3>Under the hood (optional)</h3>
        {DEEPER_NOTES.map((note) => <details key={note.id} className="xp-deeper" data-testid={`deeper-${note.id}`}>
          <summary><b>{note.title}</b><span>{note.summary}</span></summary>
          {note.body.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          {note.id === "bpr" && <BprWidget />}
        </details>)}
        <Fold className="xp-limits-fold" label="What this model leaves out"><ul className="xp-limits" data-testid="model-limits">{MODEL_LIMITS.map((line) => <li key={line}>{line}</li>)}</ul></Fold>
      </div>
    </div>
  </section>;
}
