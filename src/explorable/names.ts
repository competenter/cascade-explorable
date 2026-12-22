/** Human-readable labels for the Harbor Loop grid: intersection J-r-c is "A1"-style (column letter, row number). */
const COLUMNS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function intersectionLabel(nodeId: string): string {
  const match = /^J-(\d+)-(\d+)$/.exec(nodeId);
  if (!match) return nodeId;
  const column = COLUMNS[Number(match[2])];
  return column ? `${column}${Number(match[1]) + 1}` : nodeId;
}

const CLASS_LABEL: Record<string, string> = { local: "Local street", arterial: "Arterial road", bridge: "Bridge" };
export const roadClassLabel = (roadClass: string): string => CLASS_LABEL[roadClass] ?? "Road";

/** "B2–C2": the two intersections the road connects, ordered by label. */
export function roadLabel(from: string, to: string): string {
  const [a, b] = [intersectionLabel(from), intersectionLabel(to)].sort();
  return `${a}–${b}`;
}
