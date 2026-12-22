import { compareScenarios, runSensitivitySweep, simulate } from "../engine";
import { scenarioInputSchema } from "../data/scenario";
import type { ScenarioComparison, ScenarioInput, ScenarioOverrides, SensitivityCase, SimulationResult } from "../types";

export type SimulationFailure = {
  code: "INVALID_SCENARIO" | "SIMULATION_FAILED";
  message: string;
  issues: string[];
};

export type SimulationOutcome =
  | { ok: true; result: SimulationResult }
  | { ok: false; error: SimulationFailure };

export type ComparisonOutcome =
  | { ok: true; result: ScenarioComparison }
  | { ok: false; error: SimulationFailure };

export type SensitivityOutcome =
  | { ok: true; result: SensitivityCase[] }
  | { ok: false; error: SimulationFailure };

function validateInput(rawInput: unknown): { input: ScenarioInput } | { error: SimulationFailure } {
  const parsed = scenarioInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.length ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    });
    return { error: { code: "INVALID_SCENARIO", message: "The scenario data did not pass validation.", issues } };
  }
  return { input: parsed.data as ScenarioInput };
}

/** Validate at the application boundary, then delegate every result to the authoritative engine. */
export function runScenario(rawInput: unknown, scenarioId?: string): SimulationOutcome {
  const checked = validateInput(rawInput);
  if ("error" in checked) return { ok: false, error: checked.error };

  try {
    const input = checked.input;
    const scenario: ScenarioOverrides | undefined = scenarioId
      ? input.scenarios?.find((item) => item.id === scenarioId)
      : undefined;
    if (scenarioId && !scenario) return { ok: false, error: { code: "INVALID_SCENARIO", message: `Unknown scenario '${scenarioId}'.`, issues: [] } };
    return { ok: true, result: simulate(input, {}, scenario) };
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: "SIMULATION_FAILED",
        message: cause instanceof Error ? cause.message : "The simulation could not be completed.",
        issues: []
      }
    };
  }
}

export function runScenarioComparison(rawInput: unknown): ComparisonOutcome {
  const checked = validateInput(rawInput);
  if ("error" in checked) return { ok: false, error: checked.error };
  try {
    return { ok: true, result: compareScenarios(checked.input) };
  } catch (cause) {
    return { ok: false, error: { code: "SIMULATION_FAILED", message: cause instanceof Error ? cause.message : "Scenario comparison failed.", issues: [] } };
  }
}

export function runScenarioSensitivity(rawInput: unknown, scenarioId: string): SensitivityOutcome {
  const checked = validateInput(rawInput);
  if ("error" in checked) return { ok: false, error: checked.error };
  try {
    return { ok: true, result: runSensitivitySweep(checked.input, scenarioId) };
  } catch (cause) {
    return { ok: false, error: { code: "SIMULATION_FAILED", message: cause instanceof Error ? cause.message : "Sensitivity analysis failed.", issues: [] } };
  }
}
