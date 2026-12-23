/*
 * TUTORIAL WORDING: to be written by the participant (competition rule: visitor-facing text must be your own).
 *
 * Replace every "[WRITE: ...]" string with your own words. The hint inside the brackets says what the step shows.
 * Until ALL of them are replaced, the live site does not show the tutorial or its button, so visitors never see
 * a placeholder. Preview it any time by adding ?tutorial=preview to the address.
 */
export const TUTORIAL_TEXT = {
  openButton: "[WRITE: button that reopens the tutorial]",
  steps: {
    explore: { title: "[WRITE: step 1 title: the city]", body: "[WRITE: step 1: what the map and its roads are]" },
    inspect: { title: "[WRITE: step 2 title: pick a road]", body: "[WRITE: step 2: select a road to see its traffic and capacity]" },
    close: { title: "[WRITE: step 3 title: close it]", body: "[WRITE: step 3: close the road and watch traffic move]" },
    compare: { title: "[WRITE: step 4 title: before and after]", body: "[WRITE: step 4: compare the original and disrupted networks]" },
    guided: { title: "[WRITE: step 5 title: experiments]", body: "[WRITE: step 5: try the six guided experiments]" },
    reset: { title: "[WRITE: step 6 title: start over]", body: "[WRITE: step 6: reset and experiment again]" },
    export: { title: "[WRITE: step 7 title: snapshot]", body: "[WRITE: step 7: optionally export a snapshot, via Network overview then Real place]" }
  }
} as const;

export const isTutorialReady = () => !JSON.stringify(TUTORIAL_TEXT).includes("[WRITE:");
