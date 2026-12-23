import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ScenarioInput } from "../types";
import { listSegments, type Segment } from "../explorable/closures";
import type { ClosureFacts } from "../explorable/facts";
import { roadLoads, SIGNIFICANT_FLOW_CHANGE, type RoadLoad } from "../explorable/indicators";
import { roadClassLabel, roadLabel, intersectionLabel } from "../explorable/names";
import type { ClosureResult } from "../explorable/runClosure";

type Point = { x: number; y: number };
const widthFor = (flow: number) => (flow < 1 ? 0 : Math.min(11, 2.5 + Math.sqrt(flow) / 4));
const loadState = (load: number) => (load > 1 + 1e-9 ? "over" : load > 0.7 ? "busy" : "ok");
/** Every road's invisible hit area is this many CSS pixels tall, at any screen size (WCAG 2.2 asks 24, we aim for 44). */
const HIT_PX = 44;
/** Smallest rendered text, in CSS pixels, for labels drawn inside the map. */
const MIN_TEXT_PX = 12;
const VIEWBOX_WIDTH = 690;
const whole = (value: number) => Math.round(value).toLocaleString("en");

export interface ClosureMapProps {
  input: ScenarioInput;
  positions: Record<string, Point>;
  result: ClosureResult;
  facts: ClosureFacts;
  selected: string | null;
  showGhost: boolean;
  /** "after" draws the disrupted network; "before" draws the baseline so the visitor can flip between them. */
  view?: "before" | "after";
  /** Roads of the original city that this (hypothetical) network does not have. */
  removed?: Segment[];
  hypothetical?: boolean;
  onSelect: (segmentId: string) => void;
}

/** Spatial reading order (top to bottom, left to right) so arrow keys move the way the eye does. */
function readingOrder(input: ScenarioInput, positions: Record<string, Point>) {
  return listSegments(input).map((segment) => {
    const a = positions[segment.from]; const b = positions[segment.to];
    return { segment, a: a ?? { x: 0, y: 0 }, b: b ?? { x: 0, y: 0 } };
  }).sort((p, q) => (p.a.y + p.b.y) - (q.a.y + q.b.y) || (p.a.x + p.b.x) - (q.a.x + q.b.x));
}

type Anchor = "start" | "middle" | "end";
type Spot = { x: number; y: number; anchor: Anchor };
type Box = { x0: number; x1: number; y0: number; y1: number };
const VIEW: Box = { x0: 60, x1: 750, y0: 70, y1: 520 }; // the svg viewBox below

const textBox = ({ x, y, anchor }: Spot, chars: number, size: number): Box => {
  const width = chars * size * 0.62;
  const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  return { x0, x1: x0 + width, y0: y - size * 0.9, y1: y + size * 0.25 };
};
const around = (x: number, y: number, r: number): Box => ({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
const collides = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inView = (b: Box) => b.x0 >= VIEW.x0 && b.x1 <= VIEW.x1 && b.y0 >= VIEW.y0 && b.y1 <= VIEW.y1;

export function ClosureMap({ input, positions, result, facts, selected, showGhost, view = "after", removed = [], hypothetical = false, onSelect }: ClosureMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const roads = useMemo(() => readingOrder(input, positions), [input, positions]);
  const before = useMemo(() => roadLoads(input, result.baseline), [input, result.baseline]);
  const after = useMemo(() => roadLoads(input, result.live), [input, result.live]);
  const closed = new Set(result.closed);
  const gain = new Map(facts.gainers.map((item) => [item.segmentId, item.delta]));
  const loss = new Map(facts.losers.map((item) => [item.segmentId, item.delta]));
  const showAfter = view === "after";
  // City blocks fill the gaps between streets. They are scenery: nothing in the model depends on them.
  const blocks = useMemo(() => {
    const xs = [...new Set(input.nodes.map((node) => positions[node.id]?.x).filter((v): v is number => v !== undefined))].sort((a, b) => a - b);
    const ys = [...new Set(input.nodes.map((node) => positions[node.id]?.y).filter((v): v is number => v !== undefined))].sort((a, b) => a - b);
    return xs.slice(1).flatMap((right, i) => ys.slice(1).map((bottom, j) => ({ x: xs[i]! + 13, y: ys[j]! + 13, w: right - xs[i]! - 26, h: bottom - ys[j]! - 26, key: `${i}-${j}` })));
  }, [input, positions]);
  const overloaded = new Set(showAfter ? facts.indicators.overloaded.live : facts.indicators.overloaded.baseline);
  const shown = showAfter ? after : before;
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const svg = svgRef.current; if (!svg) return;
    const measure = () => { const width = svg.getBoundingClientRect().width; if (width > 0) setScale(width / VIEWBOX_WIDTH); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure); observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  /** Font size and hit height in map units, chosen so they render at a fixed size in CSS pixels. */
  const fontSize = Math.min(28, MIN_TEXT_PX / scale);
  // On narrow screens the labels are large in map units, so they move out of the way of the intersection names.
  const compact = fontSize > 18;

  /** Each traffic-change number takes the first spot that stays on the map and clear of names, markers and other numbers. */
  const spots = new Map<string, Spot>();
  const taken: Box[] = input.nodes.flatMap((node) => { const p = positions[node.id]; return p ? [textBox({ x: p.x - 10, y: p.y - 11, anchor: "end" }, 2, fontSize), around(p.x, p.y, 7)] : []; });
  for (const { segment, a, b } of roads) {
    const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
    if (closed.has(segment.id)) taken.push(around(mx, my, 11));
    else if (overloaded.has(segment.id)) taken.push(Math.abs(a.y - b.y) < 1 ? around(mx, my + 14, 9) : around(mx - 14, my, 9));
  }
  /** The selected road's name, drawn on wider screens only: the panel beside the map names it too. */
  const tag = (() => {
    const item = compact ? undefined : roads.find((road) => road.segment.id === selected); if (!item) return null;
    const text = roadLabel(item.segment.from, item.segment.to);
    const mx = (item.a.x + item.b.x) / 2; const my = (item.a.y + item.b.y) / 2;
    const w = text.length * fontSize * 0.66 + fontSize; const h = fontSize * 1.6;
    const horizontal = Math.abs(item.a.y - item.b.y) < 1;
    const dx = horizontal ? 0 : mx + w + 18 > VIEW.x1 ? -(w / 2 + 18) : w / 2 + 18; const dy = horizontal ? -(h / 2 + 18) : 0;
    return { text, w, h, x: mx + dx, y: my + dy };
  })();
  if (tag) taken.push({ x0: tag.x - tag.w / 2, x1: tag.x + tag.w / 2, y0: tag.y - tag.h / 2, y1: tag.y + tag.h / 2 });
  for (const { segment, a, b } of showAfter ? roads : []) {
    const delta = gain.get(segment.id) ?? loss.get(segment.id);
    if (delta === undefined || closed.has(segment.id)) continue;
    const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
    const above: Spot = { x: mx, y: my - 14, anchor: "middle" }; const below: Spot = { x: mx, y: my + fontSize + 2, anchor: "middle" };
    const beside = (dy: number): Spot[] => [{ x: mx + 15, y: my + dy, anchor: "start" }, { x: mx - 15, y: my + dy, anchor: "end" }];
    const level = compact ? fontSize / 2 : 0;
    const options = Math.abs(a.y - b.y) < 1
      ? [...(compact ? [below, above] : [above, below]), ...[-24, 24].flatMap((dx) => [{ ...below, x: mx + dx }, { ...above, x: mx + dx }]), { ...below, y: below.y + fontSize * 1.2 }, { ...above, y: above.y - fontSize * 1.2 }]
      : [...beside(level), ...beside(level - fontSize * 1.2), ...beside(level + fontSize * 1.2)];
    const chars = whole(Math.abs(delta)).length + 3;
    const covered = (option: Spot) => {
      const box = textBox(option, chars, fontSize);
      return taken.reduce((sum, other) => sum + Math.max(0, Math.min(box.x1, other.x1) - Math.max(box.x0, other.x0)) * Math.max(0, Math.min(box.y1, other.y1) - Math.max(box.y0, other.y0)), inView(box) ? 0 : 1e9);
    };
    const spot = options.reduce((best, option) => (covered(option) < covered(best) ? option : best));
    // On phones a tiny change with no clear spot keeps its highlight but loses its number, so labels never pile up.
    if (compact && Math.abs(delta) < 10 && covered(spot) > 0) continue;
    spots.set(segment.id, spot);
    taken.push(textBox(spot, chars, fontSize));
  }
  const hitHeight = HIT_PX / scale;
  const tabStop = focusId ?? selected ?? roads[0]?.segment.id;

  function move(from: string, step: number | "first" | "last") {
    const index = roads.findIndex((item) => item.segment.id === from);
    const target = step === "first" ? 0 : step === "last" ? roads.length - 1 : (index + step + roads.length) % roads.length;
    const id = roads[target]?.segment.id;
    if (!id) return;
    setFocusId(id);
    svgRef.current?.querySelector<SVGGElement>(`[data-segment="${id}"]`)?.focus();
  }
  function onKey(event: React.KeyboardEvent<SVGGElement>, id: string) {
    const key = event.key;
    if (key === "Enter" || key === " ") { event.preventDefault(); onSelect(id); }
    else if (key === "ArrowRight" || key === "ArrowDown") { event.preventDefault(); move(id, 1); }
    else if (key === "ArrowLeft" || key === "ArrowUp") { event.preventDefault(); move(id, -1); }
    else if (key === "Home") { event.preventDefault(); move(id, "first"); }
    else if (key === "End") { event.preventDefault(); move(id, "last"); }
  }
  const describe = (id: string, load: RoadLoad | undefined, base: RoadLoad | undefined, from: string, to: string, roadClass: string) => {
    const state = closed.has(id) ? (showAfter ? "closed" : "open, shown before closing") : overloaded.has(id) ? "over capacity" : "open";
    const flow = load ? whole(load.flow) : "0";
    const cap = load && load.capacity > 0 && !(showAfter && closed.has(id)) ? `, ${Math.round(load.load * 100)}% of capacity` : "";
    const was = showAfter && closed.size && base ? `, was ${whole(base.flow)} before` : "";
    return `Road ${roadLabel(from, to)}, ${roadClassLabel(roadClass).toLowerCase()}, ${state}, ${flow} vehicles per hour${cap}${was}`;
  };

  return <svg ref={svgRef} className={`xp-map${hypothetical ? " is-hypothetical" : ""}`} viewBox="60 70 690 450" role="group" aria-label={`${hypothetical ? "Hypothetical network with fewer connections" : "Harbor Loop"} road map. Roads are buttons; use the arrow keys to move between roads and Enter to select one.`} data-testid="explorer-map" data-closed={result.closed.join(",")} data-ghost={showGhost ? "on" : "off"} data-view={view} data-hit-px={HIT_PX}>
    <defs>
      <pattern id="xp-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V12" stroke="#e2c98c" strokeWidth="3" /></pattern>
    </defs>
    <rect x="0" y="0" width="820" height="560" className="xp-ground" />
    <g className="xp-blocks" aria-hidden="true">{blocks.map((block) => <rect key={block.key} x={block.x} y={block.y} width={block.w} height={block.h} rx="4" />)}</g>
    {hypothetical && <rect x="0" y="0" width="820" height="560" fill="url(#xp-hatch)" opacity=".55" />}
    <g aria-hidden="true" className="xp-removed-layer">
      {removed.map((segment) => { const a = positions[segment.from]; const b = positions[segment.to]; return a && b ? <path key={segment.id} data-removed={segment.id} d={`M${a.x} ${a.y}L${b.x} ${b.y}`} className="xp-removed" /> : null; })}
    </g>
    <g aria-hidden="true">
      {roads.map(({ segment, a, b }) => {
        const base = before.get(segment.id); const live = shown.get(segment.id);
        const isClosed = showAfter && closed.has(segment.id);
        const closing = !showAfter && closed.has(segment.id);
        const line = `M${a.x} ${a.y}L${b.x} ${b.y}`;
        const ghostW = showAfter && showGhost && base ? widthFor(base.flow) : 0;
        const liveW = live && !isClosed ? widthFor(live.flow) : 0;
        const state = isClosed ? "closed" : loadState(live?.load ?? 0);
        const change = showAfter && live && base && !isClosed && closed.size > 0 ? live.flow - base.flow : 0;
        const big = Math.abs(change) >= SIGNIFICANT_FLOW_CHANGE;
        return <g key={segment.id} data-seg={segment.id} className={`xp-seg xp-${state}${selected === segment.id ? " is-selected" : ""}`}>
          <path d={line} className="xp-asphalt" />
          {state === "over" && <path d={line} className="xp-over-glow" />}
          {big && <path d={line} className={`xp-change-band ${change > 0 ? "up" : "down"}`} style={{ strokeWidth: Math.max(liveW, widthFor(base?.flow ?? 0)) + 8 }} />}
          {ghostW > 0 && <path d={line} className="xp-ghost" style={{ strokeWidth: ghostW + (isClosed ? 0 : 3) }} />}
          {selected === segment.id && <path d={line} className="xp-selected-ring" />}
          {liveW > 0 && <path d={line} className="xp-flow" style={{ strokeWidth: liveW }} />}
          {closing && <path d={line} className="xp-closing-line" />}
          {isClosed && <path d={line} className="xp-closed-line" />}
        </g>;
      })}
    </g>
    <g aria-hidden="true" className="xp-markers">
      {roads.map(({ segment, a, b }) => {
        const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
        const horizontal = Math.abs(a.y - b.y) < 1;
        if (closed.has(segment.id)) return showAfter ? <g key={segment.id} className="xp-x" transform={`translate(${mx} ${my})`}><circle r="11" /><path d="M-5 -5L5 5M5 -5L-5 5" /></g> : <g key={segment.id} className="xp-x xp-x-pending" transform={`translate(${mx} ${my})`}><circle r="11" /><text y="4" textAnchor="middle" style={{ fontSize: 11 }}>?</text></g>;
        const delta = showAfter ? gain.get(segment.id) ?? loss.get(segment.id) : undefined;
        const spot = spots.get(segment.id);
        const over = overloaded.has(segment.id);
        return <g key={segment.id}>
          {over && <g className="xp-over-badge" transform={`translate(${mx + (horizontal ? 0 : -14)} ${my + (horizontal ? (spot && spot.y > my ? -14 : 14) : 0)})`}><circle r="9" /><text y="4" textAnchor="middle">!</text></g>}
          {delta !== undefined && spot && <text className={`xp-delta ${delta > 0 ? "up" : "down"}`} style={{ fontSize }} x={spot.x} y={spot.y} textAnchor={spot.anchor}>{delta > 0 ? "▲ +" : "▼ −"}{whole(Math.abs(delta))}</text>}
        </g>;
      })}
    </g>
    <g className="xp-nodes" aria-hidden="true">
      {input.nodes.map((node) => { const p = positions[node.id]; return p ? <g key={node.id}><circle cx={p.x} cy={p.y} r="6.5" className="xp-node" /><text x={p.x - 10} y={p.y - 11} textAnchor="end" className="xp-node-label" style={{ fontSize }}>{intersectionLabel(node.id)}</text></g> : null; })}
    </g>
    {tag && <g className="xp-sel-label" aria-hidden="true" transform={`translate(${tag.x} ${tag.y})`}><rect x={-tag.w / 2} y={-tag.h / 2} width={tag.w} height={tag.h} rx="3" /><text y={fontSize * 0.36} textAnchor="middle" style={{ fontSize }}>{tag.text}</text></g>}
    <g className="xp-targets">
      {roads.map(({ segment, a, b }) => {
        const id = segment.id; const len = Math.hypot(b.x - a.x, b.y - a.y); const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        const line = `M${a.x} ${a.y}L${b.x} ${b.y}`;
        /** Trim the ends so neighbouring roads' hit areas do not overlap at an intersection. */
        const hitLength = Math.max(len * 0.5, len - hitHeight * 0.25);
        return <g key={id} className="xp-road" role="button" tabIndex={id === tabStop ? 0 : -1} data-segment={id} data-state={closed.has(id) ? "closed" : overloaded.has(id) ? "over" : "open"} aria-pressed={selected === id} aria-label={describe(id, shown.get(id), before.get(id), segment.from, segment.to, segment.roadClass)} onClick={() => { setFocusId(id); onSelect(id); }} onKeyDown={(event) => onKey(event, id)} onFocus={() => setFocusId(id)}>
          <path d={line} className="xp-halo" />
          <rect className="xp-hit" x={-hitLength / 2} y={-hitHeight / 2} width={hitLength} height={hitHeight} transform={`translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${angle})`} />
        </g>;
      })}
    </g>
  </svg>;
}
