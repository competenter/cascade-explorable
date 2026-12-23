const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createMiddleware } = require("../scripts/place-overpass-proxy.cjs");

function call(url, method, body = "{}") {
  return new Promise((resolve) => {
    const request = Object.assign((async function* () { yield Buffer.from(body); })(), { url, method });
    const headers = {};
    const response = { statusCode: 0, setHeader: (k, v) => { headers[k] = v; }, end: (text) => resolve({ handled: true, status: response.statusCode, text }) };
    createMiddleware()(request, response, () => resolve({ handled: false }));
  });
}

test("the local OSM proxy answers at the root path and under a base path, and ignores everything else", async () => {
  for (const url of ["/api/place/overpass", "/Cascade/api/place/overpass", "/api/place/overpass?x=1"]) {
    const out = await call(url, "POST");
    assert.equal(out.handled, true, url);
    assert.equal(out.status, 400, `${url} reaches the handler (no bbox → 400), not a 404`);
    assert.match(out.text, /bounding box is required/);
  }
  assert.equal((await call("/Cascade/api/place/overpass", "GET")).handled, false);
  assert.equal((await call("/api/place/overpass/extra", "POST")).handled, false);
  assert.equal((await call("/Cascade/assets/app.js", "POST")).handled, false);
});

test("no source file hard-codes a root-absolute asset URL that would break under a sub-path", () => {
  const offenders = [];
  const visit = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) visit(full); else if (/\.(ts|tsx)$/.test(entry.name)) {
    const text = fs.readFileSync(full, "utf8");
    for (const [index, line] of text.split("\n").entries()) if (!/^\s*(\*|\/\/|\/\*)/.test(line) && /["'`]\/(cesium|place-fixtures|api\/place)\//.test(line) && !/assetUrl|joinBase/.test(line)) offenders.push(`${full}:${index + 1}`);
  } } };
  visit(path.join(__dirname, "../src"));
  assert.deepEqual(offenders, []);
});

test("the static-hosting build and its Playwright config are separate from the original suite", () => {
  const original = fs.readFileSync(path.join(__dirname, "../playwright.config.ts"), "utf8");
  assert.match(original, /testDir: "\.\/tests\/e2e"/);
  assert.ok(fs.existsSync(path.join(__dirname, "../tests/e2e-subpath/static.spec.ts")));
  assert.ok(!fs.existsSync(path.join(__dirname, "../tests/e2e/static.spec.ts")), "sub-path tests must not run against the root server");
});

test("the licence notices served with the site are the same file as the repository's", () => {
  const root = fs.readFileSync(path.join(__dirname, "..", "THIRD_PARTY_NOTICES.md"), "utf8");
  const served = fs.readFileSync(path.join(__dirname, "..", "public", "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.equal(served, root);
});

test("the Pages workflow builds with the repository-name base and the static flag, and does not deploy on a pull request", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "pages.yml"), "utf8");
  assert.match(workflow, /CASCADE_BASE: \/\$\{\{ github\.event\.repository\.name \}\}\//);
  assert.match(workflow, /VITE_CASCADE_STATIC: "1"/);
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /insteadOf "ssh:\/\/git@github\.com\/"/, "the ssh-resolved git dependency must be fetched over https on a runner");
  assert.match(workflow, /branches: \[main\]/);
  assert.match(workflow, /run: node scripts\/check-public-build\.mjs/, "the built site is checked for Cesium and Esri before upload");
  // Only main is ever uploaded or deployed, the deploy waits for a passing build, and only it may write to Pages.
  assert.equal(workflow.match(/if: github\.ref == 'refs\/heads\/main'/g).length, 2);
  assert.match(workflow, /\n  deploy:\n    if: github\.ref == 'refs\/heads\/main'\n    needs: build\n/);
  assert.match(workflow, /\npermissions:\n  contents: read\n\n/, "the workflow default must stay read-only");
  assert.equal(workflow.match(/pages: write/g).length, 1);
  assert.equal(workflow.match(/id-token: write/g).length, 1);
});
