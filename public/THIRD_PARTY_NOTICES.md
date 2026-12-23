# Third-Party Notices for CASCADE Stage 6

CASCADE's 3D production bundle contains code and data from the following sources. The licenses below apply to those works; they do not change CASCADE's product or simulation-data terms.

## God's Eye View

Source: [bilawalsidhu/gods-eye-view](https://github.com/bilawalsidhu/gods-eye-view), pinned to commit `5b8e6fbc38efec15e520a4f6f24403078efd6ecf` (package version 0.2.1). CASCADE uses its embeddable application lifecycle, Cesium viewer factory, and bundled local sky assets.

Copyright (c) 2026 Bilawal Sidhu

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

The MIT license applies to GEV source only, not its third-party data or assets.

## CesiumJS

Package `cesium` 1.146.0, Copyright © 2011–2026 Cesium GS, Inc. License: Apache License 2.0. The complete license and bundled Cesium license notices from the package are preserved in [`docs/third-party-licenses/CesiumJS-Apache-2.0.txt`](docs/third-party-licenses/CesiumJS-Apache-2.0.txt). The version and resolved dependency graph are recorded in `package-lock.json`.

## Bundled GEV sky data

- Yale Bright Star Catalogue, 5th Revised Edition / CDS V/50: public domain; CDS requests acknowledgement. Source: [CDS catalogue V/50](https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50).
- ESO image eso0932a by S. Brunier, adapted into Milky Way cube faces by GEV: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes include resampling, star removal, removal/painting over Jupiter, blur, reprojection, and WebP conversion. Source: [ESO/S. Brunier image](https://www.eso.org/public/images/eso0932a/). Attribution is also shown in CASCADE's 3D scene.

## Excluded upstream assets and services

GEV aircraft GLBs are listed individually in its [`public/models/README.md`](https://github.com/bilawalsidhu/gods-eye-view/blob/5b8e6fbc38efec15e520a4f6f24403078efd6ecf/public/models/README.md) and are credited there under CC BY 4.0, but CASCADE does not copy or bundle them. Google Photorealistic 3D Tiles, live data feeds, and other provider content are not used by CASCADE.

## Stage 7 dependency inventory

`npm run licenses:production` inventories the production dependency graph into `docs/dependency-audit/production-dependency-inventory.json`. This is an initial metadata scan; package entries lacking a declared SPDX expression still require manual review of their own license files before redistribution. `docs/third-party-licenses/CesiumJS-Apache-2.0.txt` contains Cesium's bundled license notice document.

## Stage 8 real-place data/services (engineering review, not legal advice)

- **OpenStreetMap** snapshot data: © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/). The application shows attribution in place mode and saves it into exported snapshots. ODbL share-alike obligations may apply when distributing a derivative database; review the license and intended distribution.
- **Esri World Imagery** and **Esri World Elevation 3D** are loaded from Esri-hosted public services only after the user opens Place 3D. Cesium's provider credits and the visible CASCADE attribution link/row remain enabled. CASCADE does not intentionally persist provider imagery. Access, caching, redistribution and commercial rights depend on current [Esri web/site service terms](https://www.esri.com/en-us/legal/terms/web-site-service), service-specific third-party terms, and applicable licenses. Do not infer commercial redistribution rights from the fact that a keyless endpoint responds; obtain the appropriate license/confirmation for a commercial deployment. Current imagery attribution guidance: [Esri support](https://support.esri.com/en-us/knowledge-base/what-is-the-correct-way-to-cite-an-arcgis-online-basema-000012040).
- **Cesium ion** and **Google Maps Platform 3D Tiles** are not enabled or called by this application. No ion token or Google key is bundled or required. Their terms/price tiers are therefore not an authorization to add either provider later: review [Cesium terms](https://cesium.com/legal/terms-of-service), [Cesium third-party terms](https://cesium.com/legal/third-party-terms/), and [Google tile policies](https://developers.google.com/maps/documentation/tile/policies) before implementation. Google tile access is metered/billing-enabled and imposes display, caching, and attribution conditions; do not persist tile content unless a current agreement expressly permits it.
- **Overpass API** is used only for explicit, bounded OSM ingestion through a local development proxy. It returns OSM-derived content under ODbL; no live response is used as engine state until it is validated, hashed, and converted into a local snapshot. Public instance availability and policy can change.

Production dependency inventory was extended with a root license-file triage. See `docs/third-party-provider-review.md`, `docs/dependency-audit/production-dependency-inventory.json`, and `docs/dependency-audit/production-dependency-file-review.json` for the generated counts and manifest-only cases. The scan is not a legal clearance. Preserve the upstream `gods-eye-view` MIT notice and Cesium Apache-2.0 notices above; unrelated GEV datasets/services and aircraft assets are not product data sources in CASCADE.

## Stage 5 review addendum (2026-12-20; engineering inventory, not legal advice)

- `npm run licenses:triage` was re-run on the patched dependency tree: 92 production packages, 56 whose package metadata declares no license field (all 56 located; 40 license texts recognized, 16 declared only in their manifests), no copyleft license text found, and one package with a reciprocal alternative: `dompurify` 3.5.1 is offered as `(MPL-2.0 OR Apache-2.0)`; CASCADE relies on the Apache-2.0 option. Generated reports: `docs/dependency-audit/production-dependency-inventory.json`, `docs/dependency-audit/production-dependency-file-review.json`.
- `dompurify` is a transitive dependency of `@cesium/engine`. It is part of the 3D (Cesium) code path, which the default explorable page does not load.
- The explorable itself loads no images, audio, fonts or outside data. Its graphics are drawn in code.
- `public/place-fixtures/london-westminster.snapshot.json` is OpenStreetMap-derived data under ODbL 1.0 (© OpenStreetMap contributors). It is data, not code, and is not covered by any license chosen for CASCADE's source.
- Place 3D (optional, opened by the visitor) requests Esri-hosted imagery and elevation without a key. Whether a public deployment may do that under Esri's terms has not been confirmed; see `docs/third-party-provider-review.md`.
- No license has been chosen for CASCADE's own source.
