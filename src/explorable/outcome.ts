import type { ClosureFacts } from "./facts";

/** Prediction vocabulary. One outcome per run, chosen from the numbers, most serious first. */
export type Outcome = "stranded" | "overload" | "slower" | "faster" | "unchanged";
/** City travel time must move by at least this many percent to count as "slower" or "faster". */
export const OUTCOME_THRESHOLD_PERCENT = 0.5;

export interface OutcomeChoice { id: Outcome; label: string; detail: string }
export const OUTCOME_CHOICES: readonly OutcomeChoice[] = [
  { id: "unchanged", label: "Almost nothing changes", detail: "City travel time moves by less than 0.5%." },
  { id: "slower", label: "The city gets slower", detail: "Travel time rises by 0.5% or more, and no road newly goes over capacity." },
  { id: "faster", label: "The city gets faster", detail: "Travel time falls by 0.5% or more." },
  { id: "overload", label: "A road goes over capacity", detail: "At least one road that was within capacity now carries more than it was built for." },
  { id: "stranded", label: "Some trips lose every route", detail: "Some vehicles can no longer reach their destination at all." }
];
export const outcomeLabel = (outcome: Outcome): string => OUTCOME_CHOICES.find((choice) => choice.id === outcome)!.label;

/** The single classification used by the reveal, the sweeps and the tests. */
export function classifyOutcome(facts: ClosureFacts): Outcome {
  const change = facts.indicators.travelTime.changePercent;
  if (facts.indicators.stranded.live > 0) return "stranded";
  if (facts.newlyOverloaded.length > 0) return "overload";
  if (change >= OUTCOME_THRESHOLD_PERCENT) return "slower";
  if (change <= -OUTCOME_THRESHOLD_PERCENT) return "faster";
  return "unchanged";
}
