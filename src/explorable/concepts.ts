/**
 * Plain-language definitions and the optional "under the hood" notes. These state rules and definitions only:
 * no sentence here claims a result, so none of it can contradict an engine output.
 */
export interface Concept { id: string; term: string; meaning: string }

export const CONCEPTS: readonly Concept[] = [
  { id: "capacity", term: "Road capacity", meaning: "How many vehicles per hour a road can carry in one direction before delays start to grow quickly." },
  { id: "congestion", term: "Congestion", meaning: "Delay caused by too many vehicles sharing a road. In this model it grows slowly at first and then sharply as a road passes its capacity." },
  { id: "bottleneck", term: "Bottleneck", meaning: "A road that many trips depend on. If it fills up or closes, the delay spreads to the roads around it." },
  { id: "redistribution", term: "Traffic redistribution", meaning: "When a road closes or fills up, drivers switch to routes that are now quicker, so traffic moves onto other roads." },
  { id: "redundancy", term: "Redundancy", meaning: "More than one route between two places, so that losing a road does not cut anyone off." },
  { id: "accessibility", term: "Accessibility", meaning: "Whether people can still reach where they need to go. Here it is the indicator Trips cut off: trips with no route at all." },
  { id: "resilience", term: "Network resilience", meaning: "How well a network keeps working when part of it fails. It comes from the design: spare routes and spare capacity." }
];

/** Formula constants as the model uses them. A test checks these against the engine's own output. */
export const BPR = { alpha: 0.15, beta: 4 } as const;
export const MSA_ROUNDS = 30;

/** How many times longer than an empty road a trip takes when the road carries `load` times its capacity (BPR). */
export const bprMultiplier = (load: number): number => 1 + BPR.alpha * Math.pow(load, BPR.beta);

export interface DeeperNote { id: "bpr" | "dijkstra" | "msa"; title: string; summary: string; body: string[] }

export const DEEPER_NOTES: readonly DeeperNote[] = [
  { id: "bpr", title: "How the model slows a road down (BPR)", summary: "Travel time rises slowly, then steeply, as a road fills.",
    body: [
      `Each road has an empty-road travel time t₀ and a capacity c. When x vehicles per hour use it, the model uses the Bureau of Public Roads (BPR) formula: t = t₀ × (1 + ${BPR.alpha} × (x / c)^${BPR.beta}).`,
      "Because of the fourth power, a road at half its capacity is barely slower than an empty one, while a road beyond its capacity slows down quickly. That is why moving a few extra vehicles onto an already busy road costs more than moving them onto a quiet one."
    ] },
  { id: "dijkstra", title: "How drivers choose a route (Dijkstra)", summary: "Every driver takes the quickest route for the current delays.",
    body: [
      "Dijkstra's algorithm finds the quickest route from a starting intersection to every other intersection. It repeatedly takes the nearest intersection it has not finished with, then checks whether going through it shortens the route to its neighbours.",
      "A closed road is simply left out of the graph, so the algorithm can only find routes over roads that are open. If no route exists, those trips are counted as cut off."
    ] },
  { id: "msa", title: "How the traffic settles (method of successive averages)", summary: `Thirty rounds of drivers adjusting, averaged.`,
    body: [
      "Delays depend on traffic, and traffic depends on which routes drivers choose, so the model repeats a simple loop. It starts with an empty network. Each round, every trip takes the quickest route for the delays so far; the new pattern is then blended into the running pattern with weight 1/k in round k.",
      `The model runs a fixed ${MSA_ROUNDS} rounds. It does not test whether the pattern has fully settled, so the flows are close approximations of a steady pattern, not exact values.`
    ] }
];

/** What the model deliberately leaves out. Shown so visitors do not mistake it for a forecast. */
export const MODEL_LIMITS: readonly string[] = [
  "The city and every number in it are invented. Nothing is measured or calibrated against a real place.",
  "Traffic is an hourly average. The model has no queues spilling back, no gridlock, and no signal timing.",
  "Only cars are modelled: no buses, walking, cycling, or drivers who change when they travel.",
  "A closure shuts a whole road in both directions. Partial closures and one-way streets are not modelled.",
  "The results come from a fixed number of rounds of route-choice adjustment, so they are approximate."
];
