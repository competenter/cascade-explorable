/*
 * Tutorial wording. Drafted by Claude Code (AI) at the participant's request; see the provenance record.
 * Control names used here must match the buttons on screen.
 */
export const TUTORIAL_TEXT = {
  openButton: "How to use this",
  steps: {
    explore: { title: "Meet the city", body: "Harbor Loop is an invented city. Thicker lines carry more traffic. Orange roads are filling up, and red dashed roads are over capacity." },
    inspect: { title: "Pick a road", body: "Click or tap any road to see its traffic and capacity. One is already selected as an example." },
    close: { title: "Close it", body: "The Close road button shuts the selected road in both directions, and its traffic has to find another way." },
    compare: { title: "Compare", body: "Switch between Before and After. Yellow edges mark roads that gained traffic and blue dots mark roads that lost it. The totals sit under the map." },
    guided: { title: "Try an experiment", body: "In each of the six experiments, make a prediction, run it, and see whether the model agrees." },
    reset: { title: "Start again", body: "Reset reopens every road and brings back the original city, ready for another closure." },
    export: { title: "Save a snapshot (optional)", body: "Open Network overview, choose Real place, accept the notice, then press Export snapshot. It saves real map data, not your road closure." }
  }
} as const;
