# Stage 8 license and provider review — 2026-10-25

This is an engineering inventory, not legal advice or a legal clearance. Review rights for the actual distribution, customer, use and geography before publication.

## Code and bundled assets

- `gods-eye-view` is pinned to `5b8e6fbc38efec15e520a4f6f24403078efd6ecf`; its root source license is MIT. CASCADE imports its application lifecycle/viewer factory and bundled local scene assets, not the full upstream application/data feeds. MIT permission and notice remain in `THIRD_PARTY_NOTICES.md`.
- CesiumJS 1.146.0 is Apache-2.0; its package notices are preserved in `docs/third-party-licenses/CesiumJS-Apache-2.0.txt` and the generated `dist/web/cesium/ThirdParty` bundle.
- GEV's bundled Yale Bright Star Catalogue data is public-domain with requested acknowledgment; its Milky Way image is ESO/S. Brunier under CC BY 4.0 with upstream modifications/attribution. Their displayed upstream credit is retained. GEV's unrelated data collections, aircraft GLBs, live feeds, Google Street View/tiles and non-commercial datasets are not intentionally used as CASCADE data.
- OSM snapshot/fixture data carries `© OpenStreetMap contributors` and ODbL 1.0 attribution. Exported snapshots preserve attribution; redistribution of a derivative database can invoke ODbL share-alike obligations. This is not a claim that every rendered map view is itself a database; check the applicable ODbL terms.

## External place providers

- Place 3D uses the public Esri World Imagery service (`services.arcgisonline.com`) and Esri World Elevation 3D (`elevation3d.arcgis.com`) without an API key in this prototype. Cesium displays provider credits; CASCADE also shows the provider name/attribution row and link. Esri source and third-party imagery rights may differ by content. The application does not intentionally persist imagery, but this is not a blanket statement that browser caching or redistribution is contractually permitted.
- Current reference points reviewed: [Esri Web/Site Services Terms](https://www.esri.com/en-us/legal/terms/web-site-service), [Esri imagery attribution guidance](https://support.esri.com/en-us/knowledge-base/what-is-the-correct-way-to-cite-an-arcgis-online-basema-000012040), [Esri CesiumJS terrain tutorial](https://developers.arcgis.com/cesiumjs/scenes/satellite-basemap-tiles/change-the-base-layer/), [Cesium ion Terms](https://cesium.com/legal/terms-of-service), [Cesium Third-Party Terms](https://cesium.com/legal/third-party-terms/), [Google Map Tiles API policies](https://developers.google.com/maps/documentation/tile/policies), and [Google billing/usage](https://developers.google.com/maps/documentation/tile/usage-and-billing).
- This build does not call Cesium ion or Google Maps. No user key field or key is present. Ion provider eligibility/commercial rights depend on current subscription and content terms; Google 3D Tiles are metered and impose provider, attribution, and caching/display restrictions. Do not infer authorization to add either provider from this engineering review.
- Overpass is a public OSM-derived API, not an asset license grant. The snapshot data remains ODbL. Service availability/acceptable use is separate from copyright terms.

## Production package-license triage

Commands: `npm run licenses:triage` (invokes the metadata inventory then reads package-root LICENSE/LICENCE/COPYING/NOTICE files). Result: **92 production packages**, **56 scanner `UNKNOWN` metadata entries**, **56 packages located**, **40 license texts recognized**, **16 manifest-only declarations**, **0 unresolved**, **0 forced-copyleft license texts**, **1 reciprocal option**. DOMPurify declares dual `MPL-2.0 OR Apache-2.0`; choose and comply with one permitted alternative. The 16 manifest-only cases rely on package metadata rather than a root license file; retain the exact dependency manifests/notices and seek redistribution review. “0 unresolved” is a scan outcome, not a legal conclusion. See `docs/dependency-audit/production-dependency-inventory.json` and `docs/dependency-audit/production-dependency-file-review.json` for package-by-package records.
