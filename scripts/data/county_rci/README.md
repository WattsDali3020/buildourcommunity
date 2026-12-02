# County R/C/I demand bars (static data build)

Educational. Proposed design, not live, not an offer. Draft; merge needs Daniel's approval and an Auditor review.

Builds the static files behind the `/map` page for all 3,222 US county-equivalents. No database, no `db:push`, no network at run time, no secrets.

* `engine/forrester.py` is Daniel's scoring engine, **unmodified** (sha256 `5b40dbf9...364d`, checked on every run). It was outside the repo; it is committed here so the nine bars are the same code that produced `urban-dynamics/data/scores.json`.
* `build_county_rci.py` implements the Forrester Systems Modeler's county spec v1.3-r02 (`equation_spec.md` sections 3-4 incl. AP-8 sub-bars, AP-18/19 sector split and worker coverage, AP-21 floor of 50, AP-23 no transport/utility fill and z-pool, AP-28 job-center gate; sha256 `ea1f4855...1c37`, frozen Dec 1, 2026; build run ID `county-rci-20261201-r02`). Read the docstring for the equations and the missing-data rules.
* `pins.json` holds the sha256 of every input. `golden_v1_2_test_output_lines.txt` (authority; v1 lines for R and housing; v1.1 lines superseded, kept for history) hold the Modeler's expected values for FIPS 13057, 26163, 54047 and 13121.

```
python3 -m venv --system-site-packages .venv && .venv/bin/pip install pyshp      # build time only
.venv/bin/python scripts/data/county_rci/build_county_rci.py --acs-dir <ACS .dat dir> --cbp-zip cbp23co.zip --cbp19-zip cbp19co.zip --c24070 acsdt5y2024-c24070.dat --boundaries-zip cb_2024_us_county_20m.zip
.venv/bin/python -m unittest scripts/data/county_rci/test_county_rci.py -v        # golden + integrity + byte-identical rebuild
npx tsx scripts/county-rci/test_ui.tsx                                            # rendered copy, banned words, fail-closed states
npx tsc --noEmit
```
Inputs (public): ACS 2020-2024 table-based summary files `acsdt5y2024-*.dat` (https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/), CBP 2023 (https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip), cartographic boundaries (https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_20m.zip).

Outputs in `client/public/data/county-rci/` (served as static assets by the existing Vite build): `county_rci.json` (1.5 MB), `county_rci_detail.json` (2.0 MB, loaded only when a county is selected), `counties.geojson` (1.4 MB), `MANIFEST.json`.

Refresh: ACS each December, CBP when Census publishes a new year. Each source carries `expires_on`; the page shows a stale label after it.
US federal data; not endorsed by the Census Bureau.
