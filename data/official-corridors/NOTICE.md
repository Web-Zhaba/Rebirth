# Official aggregate-only geographic corridor data

The standalone `lakes.v1.json` geographic dataset and its OSM-derived geometry, node/way identifiers and route attributes are made available under the **Open Data Commons Open Database License (ODbL) v1.0**. © OpenStreetMap contributors. See [OpenStreetMap copyright and attribution](https://www.openstreetmap.org/copyright) and [ODbL text](https://opendatacommons.org/licenses/odbl/1-0/).

The license covers the database and applicable derived data, not Rebirth simulation logic. US government bridge and elevation records are separately public domain/unrestricted; see sources below. This geographically derived data file is intentionally separate from commercial software. The distribution must include a downloadable unmodified copy of the JSON and this notice.

## Survey

Observed 2026-12-24. Exact canonical anchors: community.lakes.01 (-86.375, 42.175), settlement.lakes.01 (-86.625, 41.825).
Length 55,546 m. 1,004 original mapped ground edges and five whole tagged existing mapped bridge ways. 1,010 distinct original OSM nodes; two separately surveyed dry approaches (318.71 m and 344.47 m in the survey local frame). No generated bridge or constructed road. Ground hydro checked at z12 and z14, mapped river spans checked at both levels, dry banks measured. One existing grade-separated Three Oaks Road overpass is independently supported by NBI and direct LiDAR. It is not a local 3D terrain/bridge model; no at-grade junction on I-94. This data is intentionally restricted to aggregate-to-aggregate transport.

Source manifest hashes are in the JSON: 18 original OSM map responses, exact normalized road specialist sidecar, NBI response, original LAZ and extracted profile/returns; exact normalized sidecar SHA-256 `e25dfd133379837b9974a54eb3f8f7ac62f2f4c42da3efec08356de829b20d54`. Derived JSON SHA-256 `dabc7f95f350f2341f29db71e652f1800c46d526ec1fadc310ee0f34393f078b`. Original public source archives are not redistributed here.

* OpenStreetMap: [public map API](https://api.openstreetmap.org/api/0.6/map), © OpenStreetMap contributors, ODbL 1.0.
* OpenFreeMap: [vector tiles and attribution](https://openfreemap.org/), derived from OpenStreetMap data. Both vector hydro zoom levels were checked; 472 successful tile requests, zero failures.
* Terrarium via [AWS Open Data Terrain Tiles](https://registry.opendata.aws/terrain-tiles/); provider/source attributions remain as applicable. Four successful height tile requests, zero failures.
* Federal Highway Administration / Bureau of Transportation Statistics, [National Bridge Inventory](https://www.fhwa.dot.gov/bridge/nbi/) and [NTAD feature service](https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Bridge_Inventory/FeatureServer/0). US government data. NBI 2025 publication, bridge 000000000000805, inspected July 2024, open status A, 4.98 m measured underclearance; 78.9 m recorded structural length, 10.6 m width.
* US Geological Survey, 3DEP 2015 Michigan Berrien County LiDAR, public-domain [USGS data catalog](https://data.usgs.gov/datacatalog/data/USGS:b7e353d2-325f-4fc6-8d95-01254705638a) and [NOAA metadata](https://www.fisheries.noaa.gov/inport/item/52371). Original LAZ URL and exact SHA in JSON. Direct surface returns at 37 successive stations indicate a genuinely elevated deck, but the NAVD88 evidence is not substituted into local renderer elevation.

To repeat source topology/data verification with the original survey and original raw public OSM response directories:
`python scripts/import-lakes-mapped-proof.py RAW_OSM_DIR ROAD_SURVEY_DIR`. The output is bit-for-bit deterministic. Runtime admission requires structural validation and equality to this exact audited record; an arbitrary claim of surveying does not create a route. Local materialization must block this special edge until a separately validated physical local path is available.
