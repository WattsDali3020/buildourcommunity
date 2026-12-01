# Project-scorer data (Georgia only)

Built 2026-12-01 from the workspace research copies of public Census / EIA / HUD-secondary files. Every source, vintage, retrieval date, and expiry is in `sources_manifest.json`.

- `ga_tract_indicators.json` — 2,796 Georgia 2020 census tracts (ACS 2020–2024 5-year indicators and CVs, plus LODES 2023 jobs and resident workers). Origin: `revitascore_work/ga_tract_indicators.csv`.
- `ga_county_indicators.json` — same-county fallback figures, keyed by 5-digit FIPS. Cherokee County (13057) uses the official pinned county file. Every other county is a labeled aggregate of that county's own tracts. **Never used for a different county.**
- `ga_bps_2025.json` — Census Building Permits Survey 2025, Georgia counties in `co2025a.txt`.
- `cbecs_sf_per_worker.json` — EIA CBECS 2018 Table B16, national median square feet per worker.
- `ga_hud_mfi.json` — HUD FY2026 MFI for the Atlanta-Sandy Springs-Roswell area, only for listed county FIPS. Other Georgia counties must supply a cited MFI on intake.
- `sources_manifest.json` — vintages and freshness windows (Decision 5). LODES 2023 expires 2027-01-30; QCEW expires 2027-06-30; others are `vintage_end + MAX_AGE_MONTHS` from `pinned_reference.json` / `revitascore_ref.py`.

These files are research extracts for this branch. They are not a nationwide dataset (pending a separate decision).
- `ga_qcew_2025.json` — BLS QCEW CY2025 average annual pay, only for county FIPS present in the file (currently 13057). Other counties are not filled from Cherokee.
