import { GUIDED_IDS, type GuidedId } from "./guidedIds";

/**
 * Where the app is, encoded in the URL hash so links and refreshes land in the same place.
 * Hash routing needs no server support, so it works at the site root and under a sub-path.
 *
 *   (empty), #, #close-a-road   the explorable, first guided experiment (the default entry)
 *   #experiment/<id>             the explorable at a guided experiment
 *   #free-play                   the explorable in free play
 *   #workshop, #overview         the original network overview and power-outage workshop
 */
export type Route =
  | { view: "explorer"; mode: "guided"; experiment: GuidedId | null }
  | { view: "explorer"; mode: "free" }
  | { view: "workshop" };

export type ExplorerRoute = Extract<Route, { view: "explorer" }>;

export const DEFAULT_ROUTE: ExplorerRoute = { view: "explorer", mode: "guided", experiment: null };

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, "").trim().toLowerCase();
  if (clean === "workshop" || clean === "overview") return { view: "workshop" };
  if (clean === "free-play") return { view: "explorer", mode: "free" };
  const match = /^experiment\/([a-z0-9-]+)$/.exec(clean);
  if (match) {
    const id = (GUIDED_IDS as readonly string[]).includes(match[1]!) ? (match[1] as GuidedId) : null;
    return { view: "explorer", mode: "guided", experiment: id };
  }
  return DEFAULT_ROUTE;
}

/** Inverse of parseHash for canonical routes. The default route has no hash. */
export function formatHash(route: Route): string {
  if (route.view === "workshop") return "#workshop";
  if (route.mode === "free") return "#free-play";
  return route.experiment ? `#experiment/${route.experiment}` : "";
}

export const sameRoute = (a: Route, b: Route): boolean => formatHash(a) === formatHash(b);
