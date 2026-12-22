# Contributing to CASCADE

Thanks for helping improve CASCADE. Changes should preserve its role as an educational sandbox and keep measured facts separate from modeled assumptions.

## Before you start

- Open an issue or discussion for substantial changes so the intended behavior is clear.
- Keep changes focused and explain the user-facing reason in the pull request.
- Do not include private data, credentials, or real-world infrastructure vulnerability details.
- Preserve OpenStreetMap, Cesium, imagery-provider, and other third-party license and attribution requirements.

## Local checks

```sh
npm ci
npm run typecheck
npm test
npm run test:e2e
npm run secrets:scan
```

If your change affects external data services, also describe what data is sent, when requests occur, and how offline/failure behavior works. Live-provider tests are optional and may be unavailable; do not make the deterministic suite depend on public services.

## Simulation and visualization boundaries

- Treat the deterministic engine as the sole source of routes, flows, scenario outcomes, causal traces, and intervention results.
- Keep renderers as typed projections of canonical data; do not hard-code simulated outcomes in a visual layer.
- Do not silently fill missing OSM features or present modeled assumptions as observations.
- Preserve the offline 2D fallback, keyboard access, readable mobile layouts, and visible attribution.

## Pull requests

Include a concise summary, the checks you ran, relevant screenshots for visual changes, and any remaining limitations. Avoid committing generated dependency folders, build output, browser-test output, credentials, or machine-specific performance claims.
