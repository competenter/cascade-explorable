import React from "react";
import type { ExperimentRun } from "../explorable/guided";
import { outcomeLabel } from "../explorable/guided";
import { formatPercentChange } from "../explorable/indicators";

export interface CompareRow { label: string; hypothetical: boolean; run: ExperimentRun; /** Closed roads that do not exist in this network and were left out. */ skipped: number; current: boolean }

const whole = (value: number) => Math.round(value).toLocaleString("en");

/** The same closure in two networks, side by side. Every cell is read from an engine run. */
export function NetworkCompare({ rows, labelOf }: { rows: CompareRow[]; labelOf: (id: string) => string }) {
  const roads = rows[0]?.run.result.closed.map(labelOf).join(", ") ?? "";
  return <section className="xp-card xp-compare" aria-labelledby="xp-cmp-title" data-testid="network-compare">
    <h2 id="xp-cmp-title" className="xp-eyebrow">Same closure, two designs</h2>
    <p className="xp-hint">Closing {roads || "the same roads"} in each network, at the same traffic level. Each network is compared with its own baseline.</p>
    <div className="xp-table-wrap"><table>
      <caption className="xp-sr">Comparison of the same road closure in two networks</caption>
      <thead><tr><th scope="col">Network</th><th scope="col">City travel time</th><th scope="col">Roads over capacity</th><th scope="col">Trips cut off</th><th scope="col">Result</th></tr></thead>
      <tbody>{rows.map((row) => {
        const { indicators } = row.run.facts;
        return <tr key={row.label} data-testid={`compare-${row.hypothetical ? "reduced" : "original"}`} className={row.hypothetical ? "is-hypothetical" : ""}>
          <th scope="row">{row.label}{row.hypothetical && <small> · hypothetical</small>}{row.skipped > 0 && <small> · {row.skipped} closed {row.skipped === 1 ? "road" : "roads"} not in this network</small>}</th>
          <td>{formatPercentChange(indicators.travelTime.changePercent)}{indicators.stranded.live > 0 && indicators.travelTime.changePercent < 0 && <small>lower only because trips are cut off</small>}</td>
          <td>{indicators.overloaded.baseline.length} → {indicators.overloaded.live.length}</td>
          <td>{indicators.stranded.live > 0 ? `${whole(indicators.stranded.live)} veh/h (${Math.round(indicators.stranded.share * 100)}%)` : "None"}</td>
          <td>{outcomeLabel(row.run.outcome)}</td>
        </tr>;
      })}</tbody>
    </table></div>
  </section>;
}
