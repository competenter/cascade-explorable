import { joinBase } from "./joinBase";

/** Resolve a bundled public asset against the Vite `base` so the app works at `/` and under a sub-path such as `/Cascade/`. */
export function assetUrl(path: string): string {
  return joinBase(import.meta.env.BASE_URL, path);
}

/**
 * True for builds made for static hosting (`VITE_CASCADE_STATIC=1`). Such hosts cannot run the
 * `/api/place/overpass` proxy, so the live OpenStreetMap import is presented as unavailable.
 */
export const STATIC_DEPLOYMENT: boolean = import.meta.env.VITE_CASCADE_STATIC === "1";

export const LIVE_IMPORT_UNAVAILABLE_MESSAGE =
  "Live OpenStreetMap import needs the local CASCADE server, which static hosting does not provide. Use the bundled sample, a saved snapshot, or upload a snapshot file.";
