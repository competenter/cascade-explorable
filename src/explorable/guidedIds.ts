/** Kept separate from guided.ts so routing (loaded with the app shell) does not pull the simulation code into the main chunk. */
export const GUIDED_IDS = ["busiest-road", "road-with-alternative", "the-bridge", "push-past-capacity", "fewer-connections", "rush-hour"] as const;
export type GuidedId = typeof GUIDED_IDS[number];
/** Titles are fixed wording; every road, number and ranking in an experiment comes from the sweeps below. */
export const GUIDED_TITLES: Record<GuidedId, string> = {
  "busiest-road": "Close the busiest road",
  "road-with-alternative": "Close a road that has a way around",
  "the-bridge": "Close the bridge",
  "push-past-capacity": "Push a road past its capacity",
  "fewer-connections": "The same closure in a thinner network",
  "rush-hour": "Double the traffic"
};
