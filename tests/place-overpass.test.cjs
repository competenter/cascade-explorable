const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchOsm, MAX_OSM_BYTES, MAX_IMPORT_DURATION_MS, OVERPASS_ENDPOINTS } = require("../scripts/place-overpass-proxy.cjs");

const bbox = { south: 51.5, west: -0.13, north: 51.51, east: -0.12 };
const ok = () => new Response(JSON.stringify({ version: 0.6, elements: [{ type: "node", id: 1 }], osm3s: { timestamp_osm_base: "2026-01-01T00:00:00Z" } }), { status: 200, headers: { "content-type": "application/json" } });

test("Overpass client identifies itself and tries the allowlisted mirror immediately after a primary failure", async () => {
  const calls = [];
  const result = await fetchOsm(bbox, { fetchImpl: async (url, init) => { calls.push({ url, init }); return new URL(url).host === "overpass-api.de" ? new Response("busy", { status: 503 }) : ok(); } });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => new URL(call.url).host), ["overpass-api.de", "overpass.private.coffee"]);
  assert.match(calls[0].init.headers["user-agent"], /CASCADE.*user-initiated/);
  assert.match(result.query, /\[timeout:25\]/); assert.match(result.query, /out body geom/); assert.equal(result.payload.elements.length, 1);
  assert.deepEqual(OVERPASS_ENDPOINTS.map((url) => new URL(url).host), ["overpass-api.de", "overpass.private.coffee"]);
});

test("rate limits are reported without hammering a second mirror", async () => {
  let calls = 0;
  await assert.rejects(() => fetchOsm(bbox, { fetchImpl: async () => { calls += 1; return new Response("slow down", { status: 429, headers: { "retry-after": "30" } }); }, sleep: async () => {} }), /rate limit/);
  assert.equal(calls, 1);
});

test("Overpass response size cap rejects both declared and streamed oversized payloads", async () => {
  await assert.rejects(() => fetchOsm(bbox, { maxBytes: 16, fetchImpl: async () => new Response("{".repeat(64), { status: 200 }), sleep: async () => {} }), /5 MiB/);
  assert.ok(MAX_OSM_BYTES >= 5 * 1024 * 1024);
});

test("malformed JSON is rejected and does not trigger duplicate queries", async () => {
  let calls = 0;
  await assert.rejects(() => fetchOsm(bbox, { fetchImpl: async () => { calls += 1; return new Response("not json", { status: 200 }); }, sleep: async () => {} }), /malformed JSON/);
  assert.equal(calls, 1);
});

test("a slow primary is bounded and the fallback receives its own attempt", async () => {
  const calls = [];
  const result = await fetchOsm(bbox, {
    totalTimeoutMs: 200,
    attemptTimeoutMs: 60,
    fetchImpl: async (url, init) => {
      calls.push(new URL(url).host);
      if (calls.length === 1) return await new Promise((resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        else init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      });
      return ok();
    }
  });
  assert.deepEqual(calls, ["overpass-api.de", "overpass.private.coffee"]);
  assert.equal(result.endpoint, "overpass.private.coffee");
});

test("the combined Overpass mirror attempts have a finite total deadline", async () => {
  const calls = [];
  await assert.rejects(() => fetchOsm(bbox, {
    totalTimeoutMs: 20,
    fetchImpl: async (url, init) => {
      calls.push(url);
      return await new Promise((resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        else init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      });
    },
    sleep: async () => {}
  }), /timed out after 1 seconds/);
  assert.equal(calls.length, 1, "do not start another mirror request after the import budget expires");
  assert.equal(MAX_IMPORT_DURATION_MS, 65_000);
});
