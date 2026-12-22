const OVERPASS_ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
const MAX_OSM_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_DURATION_MS = 65_000;
const MAX_ATTEMPT_DURATION_MS = 30_000;

function buildQuery(bbox) {
  if (!bbox || ![bbox.south, bbox.west, bbox.north, bbox.east].every(Number.isFinite) || bbox.south < -90 || bbox.north > 90 || bbox.west < -180 || bbox.east > 180 || bbox.south >= bbox.north || bbox.west >= bbox.east) throw new Error("Choose a valid latitude/longitude bounding box.");
  const midLat = (bbox.south + bbox.north) / 2;
  const height = (bbox.north - bbox.south) * 111_320;
  const width = (bbox.east - bbox.west) * 111_320 * Math.cos(midLat * Math.PI / 180);
  if (Math.max(height, width) / 2 > 1500) throw new Error("Analysis radius is limited to 1500 m.");
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  return `[out:json][timeout:25];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road)$"](${box});node["highway"="traffic_signals"](${box});node["amenity"~"^(hospital|fire_station)$"](${box});way["amenity"~"^(hospital|fire_station)$"](${box});node["healthcare"~"^(hospital|clinic)$"](${box});way["healthcare"~"^(hospital|clinic)$"](${box});node["power"~"^(substation|transformer)$"](${box});way["power"~"^(substation|transformer)$"](${box}););out body geom qt;`;
}

async function readLimited(response, limit, onChunk) {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > limit) throw new Error("OSM response exceeds the 5 MiB safety cap.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Overpass returned an empty response.");
  const buffers = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new Error("OSM response exceeds the 5 MiB safety cap."); }
    buffers.push(value); if (onChunk) onChunk(value, total);
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of buffers) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

async function fetchOsm(bbox, options = {}) {
  const query = buildQuery(bbox);
  const endpoints = options.endpoints || OVERPASS_ENDPOINTS;
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.totalTimeoutMs ?? MAX_IMPORT_DURATION_MS;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? MAX_ATTEMPT_DURATION_MS;
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastFailure = new Error("No Overpass mirror responded.");
  let timedOut = false;
  const failures = [];
  // Give each allowlisted public mirror one full bounded attempt before retrying
  // anything. A slow primary must not consume the entire import window first.
  for (const endpoint of endpoints) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    try {
      const upstream = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "CASCADE/0.1.0 (user-initiated OpenStreetMap snapshot import; no unattended polling)", accept: "application/json" },
        body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(Math.min(attemptTimeoutMs, remainingMs))
      });
      if (!upstream.ok) {
        const failure = new Error(upstream.status === 429 ? "Overpass rate limit reached; wait before trying again." : `Overpass ${new URL(endpoint).host} returned HTTP ${upstream.status}.`);
        failure.status = upstream.status;
        if (upstream.status === 429 || upstream.status < 500) throw Object.assign(failure, { stop: true });
        throw failure;
      }
      const text = await readLimited(upstream, options.maxBytes || MAX_OSM_BYTES);
      let payload;
      try { payload = JSON.parse(text); } catch { throw Object.assign(new Error("Overpass returned malformed JSON."), { stop: true }); }
      if (!payload || !Array.isArray(payload.elements)) throw Object.assign(new Error("Overpass returned malformed JSON."), { stop: true });
      return { payload, query, endpoint: new URL(endpoint).host };
    } catch (error) {
      lastFailure = error instanceof Error ? error : new Error("Overpass request failed.");
      const host = new URL(endpoint).host;
      if (lastFailure.name === "TimeoutError" || lastFailure.name === "AbortError" || lastFailure.cause?.name === "TimeoutError") {
        timedOut = true;
        failures.push(`${host} timed out`);
      } else if (lastFailure instanceof TypeError && lastFailure.message === "fetch failed") {
        const reason = lastFailure.cause?.code;
        failures.push(`${host} could not be reached${reason ? ` (${reason})` : ""}`);
      } else failures.push(`${host}: ${lastFailure.message}`);
      if (lastFailure.stop || /5 MiB/.test(lastFailure.message)) throw lastFailure;
    }
  }
  if (Date.now() >= deadline) throw new Error(`OpenStreetMap import timed out after ${Math.ceil(timeoutMs / 1000)} seconds across the configured public mirrors (${failures.join("; ")}). Coordinates were accepted; the public service/network did not respond in time. Retry later or load an offline snapshot.`);
  if (timedOut) {
    const elapsedSeconds = Math.ceil((Date.now() - startedAt) / 1000);
    const elapsed = elapsedSeconds === 1 ? "1 second" : `${elapsedSeconds} seconds`;
    throw new Error(`The public OpenStreetMap mirrors did not respond within ${elapsed} (${failures.join("; ")}). Your coordinates were accepted; this is an upstream/network timeout. Retry later or load an offline snapshot.`);
  }
  if (failures.length) throw new Error(`Could not reach the public OpenStreetMap mirrors (${failures.join("; ")}); check your connection or retry later.`);
  throw lastFailure;
}

function createMiddleware() {
  return async (request, response, next) => {
    // Match with or without the Vite base prefix: the app requests `${base}api/place/overpass`.
    if (!/(?:^|\/)api\/place\/overpass$/.test((request.url ?? "").split("?")[0] ?? "") || request.method !== "POST") return next();
    try {
      const chunks = []; let size = 0;
      for await (const chunk of request) { const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length; if (size > 2048) throw new Error("Request body is too large."); chunks.push(bytes); }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body.bbox) throw new Error("A bounding box is required.");
      const result = await fetchOsm(body.bbox);
      response.statusCode = 200; response.setHeader("content-type", "application/json; charset=utf-8"); response.setHeader("cache-control", "no-store");
      response.end(JSON.stringify({ ...result.payload, cascadeQuery: result.query, cascadeEndpoint: result.endpoint }));
    } catch (error) {
      const status = error?.status === 429 ? 429 : error?.status === 400 ? 400 : /bounding box|radius|too large|valid latitude/.test(error?.message || "") ? 400 : 502;
      response.statusCode = status; response.setHeader("content-type", "application/json; charset=utf-8"); response.end(JSON.stringify({ error: error instanceof Error ? error.message : "Invalid place request." }));
    }
  };
}

module.exports = { OVERPASS_ENDPOINTS, MAX_OSM_BYTES, MAX_IMPORT_DURATION_MS, buildQuery, fetchOsm, createMiddleware };
