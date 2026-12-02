# Nationwide tract + county inputs (data only — DRAFT, do not merge)

Builds county- and tract-level **input tables** so the project scorer can later run outside Georgia.
Nothing here is imported by the server or client; no route behaviour changes. Approved by Daniel on
Dec 1, 2026 (decision 3, option 3) as a separate branch; merge needs his separate approval and an Auditor review.

## Run
```
python3 scripts/data/nationwide/build_nationwide_inputs.py --raw <cache dir> --out <out dir> [--lodes-year 2024]
python3 scripts/data/nationwide/check_outputs.py <out dir> [--ga-indicators ga_tract_indicators.csv]
```
Stdlib Python 3.9+, plus `openpyxl` for the HUD `.xlsx`. No API key (bulk files only). About 1.3 GB of raw downloads, ~7 min.

## Sources (all free, public; retrieval times and sha256 per file are in `data/nationwide/MANIFEST.json`)
| Source | Vintage | Used for |
|---|---|---|
| Census ACS 5-year, table-based summary file (`acsdt5y2024-*.dat`, 21 tables) | 2020–2024 (latest 5-year; the 2025 folder holds 1-year data only as of 2026-12-01) | every ACS indicator, CVs, brackets |
| Census LEHD LODES8 WAC + RAC, S000/JT00 (release 8.5, data vintage 2026-10-14) | 2024 | tract jobs (+ NAICS sectors, earnings bands), resident workers |
| HUD Section 8 Income Limits `Section8-FY26.xlsx` | FY2026 | MFI, 50%/80%/ELI limits by HUD area, keyed by county FIPS (town FIPS in New England) |
| Census Gazetteer 2024 (tracts, counties) | 2024 | land area, internal point lat/lng |

## Rules enforced
* Keys are FIPS / GEOID only. Names are display only (Richmond city VA `51760` ≠ Richmond County GA `13245`).
* 2020 census tracts as tabulated in ACS 2020–2024; Connecticut uses the 2022 planning-region GEOIDs (09110–09190).
  LODES8 CT blocks carry legacy county codes, so CT tracts are re-keyed with LODES `ct_xwalk.csv.gz` (`trct`).
* County-equivalents included: LA parishes, VA/MD/MO/NV independent cities, AK boroughs + census areas, CT planning regions, PR municipios (3,222 rows).
* A missing value stays **null with a reason code** (ACS special values, zero denominators, LODES not published, HUD multi-area county).
  Nothing is copied from Cherokee, a neighbour, a state value, or an older LODES year.
* LODES 2024 not published for **Alaska (WAC; latest AK WAC is 2016)**, **Michigan (WAC; latest MI WAC is 2021)** and **Puerto Rico (WAC + RAC; no LODES8 files)** —
  every tract and county there is `NOT_SCORABLE` with the reason. Zero-population tracts are also `NOT_SCORABLE`.
* 19 New England counties span several HUD town-level areas; their HUD fields stay null with a reason (no area picked) until a tract→county-subdivision crosswalk is added.

## Outputs
Committed here: `data/nationwide/MANIFEST.json` (sources, vintages, retrieval times, sha256 + row counts of every raw file and output)
and `data/nationwide/coverage_by_state.csv`. The generated tables (~9.6 MB gzipped county + tract tables, plus a ~33 MB tract
record file) are **not committed**: they are rebuilt byte-for-byte checkable against the manifest sha256s by the script, and a
built copy is kept on the build box at `/workspace/artifacts/builds/nationwide_data_20261201/out-data/`.
**Reproducibility:** the data files (every `.gz` table and `coverage_by_state.csv`) are bit-reproducible — rows sorted by GEOID,
fixed float formatting, gzip header mtime 0; two offline rebuilds gave identical sha256s. `MANIFEST.json` is **not** bit-reproducible:
it carries build/fetch timestamps, and an `--offline` rebuild records missing LODES files as `ABSENT_FROM_CACHE_OFFLINE` instead of the
online `HTTP_404_NOT_PUBLISHED` check. The committed manifest keeps the online fetch log (`raw_files`) with the output sha256s of the
deterministic rebuild (`outputs`); compare data files by those sha256s, not the manifest file's own hash.

**LODES year:** 2024 (Daniel, Dec 1 2026, t891u) for every state where LEHD publishes it. Where the 2024 file is missing
(AK WAC, MI WAC, PR WAC+RAC) the geography is `NOT_SCORABLE`; no older year is substituted. `check_outputs.py` asserts this.

* `tract_indicators_v04.csv.gz` / `county_indicators_v04.csv.gz` — exactly the column set of the v0.4 scorer's `ga_tract_indicators.csv`
  (`build_tables.py` math ported verbatim; Georgia ACS + CV columns reproduce the existing table byte-for-byte).
* `tract_status.csv.gz` — status, not-scorable reasons, null reasons per tract. `county_reference.csv.gz` — county status + HUD FY26 area/MFI/limits.
* `tract_inputs_forrester.ndjson.gz` / `county_inputs_forrester.ndjson.gz` — `ga_tract_inputs.json` record shape (for `forrester.py`), one per line.
* `hud_income_limits_fy26_areas.csv.gz` — every HUD FY26 row, values untouched.

Differences from the Georgia `ga_tract_inputs.json`: `per_capita_income` is the real ACS B19301 value (the GA file copied median household income),
ACS special values (e.g. `-666666666`) are null with a reason instead of being kept as numbers, LODES year is 2024 (GA file: 2023), and each record adds
`hud_fy26`, `_null_reasons`, `_status`.

US federal data; not endorsed by the Census Bureau or HUD. Educational. Proposed design, not live, not an offer.
