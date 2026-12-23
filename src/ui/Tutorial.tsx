import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TUTORIAL_TEXT } from "./tutorialText";

export const TUTORIAL_KEY = "cascade.tutorial";
export const tutorialSeen = () => { try { return localStorage.getItem(TUTORIAL_KEY) === "done"; } catch { return false; } };
const remember = () => { try { localStorage.setItem(TUTORIAL_KEY, "done"); } catch { /* private mode: it will simply offer itself again */ } };

export const DEMO_ROAD = "SEG-H-2-3";

/** What each step points at, and the state it sets up so there is something to point at. */
const STEPS: ReadonlyArray<{ id: keyof typeof TUTORIAL_TEXT.steps; mode?: "free" | "guided"; select?: boolean; closed?: boolean; target: string }> = [
  { id: "explore", target: "[data-testid=explorer-map]" },
  { id: "inspect", mode: "free", select: true, target: "[data-testid=road-card]" },
  { id: "close", mode: "free", select: true, target: "[data-testid=toggle-closure]" },
  { id: "compare", mode: "free", select: true, closed: true, target: ".xp-viewswitch" },
  { id: "guided", mode: "guided", target: "[data-testid=guided-panel]" },
  { id: "reset", mode: "free", select: true, closed: true, target: "[data-testid=reset]" },
  { id: "export", mode: "free", target: ".xp-workshop-link" }
];

export interface TutorialProps {
  mode: "free" | "guided";
  selected: string | null;
  closed: readonly string[];
  onMode: (mode: "free" | "guided") => void;
  onSelect: (id: string) => void;
  onCloseRoad: (id: string) => void;
  onDone: () => void;
  /** True when the visitor asked for the tutorial: focus may then move to it. A first visit never steals focus. */
  takeFocus: boolean;
}

type Box = { top: number; left: number; width: number; height: number };

export function Tutorial(p: TutorialProps) {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const prepared = useRef(-1);
  const moved = useRef(false);
  const step = STEPS[index]!;
  const text = TUTORIAL_TEXT.steps[step.id];
  const last = index === STEPS.length - 1;

  // Set the scene once per step. Afterwards the visitor is free to change anything; nothing is forced back.
  useEffect(() => {
    if (prepared.current === index) return;
    const timer = window.setTimeout(() => {
      if (step.mode && p.mode !== step.mode) { p.onMode(step.mode); return; }
      if (step.select && !p.selected) { p.onSelect(DEMO_ROAD); return; }
      if (step.closed && !p.closed.length) { p.onCloseRoad(p.selected ?? DEMO_ROAD); return; }
      prepared.current = index;
      const target = document.querySelector(step.target);
      if (!target) return;
      const panel = panelRef.current?.offsetHeight ?? 0;
      const rect = target.getBoundingClientRect();
      const room = window.innerHeight - (window.innerWidth <= 700 ? panel : 0);
      const top = window.scrollY + rect.top - Math.max(12, (room - rect.height) / 2);
      if (index > 0 || rect.top < 0 || rect.bottom > room) window.scrollTo({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [index, p.mode, p.selected, p.closed.length]);

  // Keep the highlight on the target while the page scrolls, resizes or re-renders.
  useLayoutEffect(() => {
    let frame = 0;
    const follow = () => {
      const rect = document.querySelector(step.target)?.getBoundingClientRect();
      setBox((old) => !rect ? null : old && old.top === rect.top && old.left === rect.left && old.width === rect.width && old.height === rect.height ? old : { top: rect.top, left: rect.left, width: rect.width, height: rect.height });
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [step.target]);

  // Reaching the last step counts as finished, even if the visitor follows the link it points at.
  useEffect(() => { if (last) remember(); }, [last]);
  useEffect(() => { if (p.takeFocus || moved.current) titleRef.current?.focus({ preventScroll: true }); }, [index]);

  const go = (next: number) => { moved.current = true; setIndex(next); };
  const finish = () => { remember(); p.onDone(); };
  // The panel sits on the side away from what it is pointing at.
  // Step 1 points at the map but leaves the experiment panel on the right fully usable.
  const onLeft = index === 0 || (!!box && box.left + box.width / 2 > window.innerWidth / 2);

  return <>
    {box && <div className="xp-spot" aria-hidden="true" data-testid="tutorial-spot" data-target={step.id} style={{ top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 }}><i /></div>}
    <section ref={panelRef} className={`xp-tour${onLeft ? " on-left" : ""}`} role="dialog" aria-modal="false" aria-labelledby="xp-tour-title" aria-describedby="xp-tour-body" data-testid="tutorial" data-step={step.id}
      onKeyDown={(event) => { if (event.key === "Escape") finish(); }}>
      <ol className="xp-tour-dots" aria-hidden="true">{STEPS.map((s, i) => <li key={s.id} className={i === index ? "on" : i < index ? "past" : ""} />)}</ol>
      <p className="xp-tour-count">{index + 1} / {STEPS.length}</p>
      <h2 id="xp-tour-title" ref={titleRef} tabIndex={-1}>{text.title}</h2>
      <p id="xp-tour-body" aria-live="polite">{text.body}</p>
      <div className="xp-tour-actions">
        <button type="button" className="xp-tour-skip" onClick={finish} data-testid="tutorial-skip">Skip</button>
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} data-testid="tutorial-back">Back</button>
        <button type="button" className="xp-tour-next" onClick={() => last ? finish() : go(index + 1)} data-testid="tutorial-next">{last ? "Finish" : "Next"}</button>
      </div>
    </section>
  </>;
}
