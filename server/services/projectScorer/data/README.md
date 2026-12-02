# Project-scorer data (Georgia only)

Built 2026-12-01 from the workspace research copies of public Census / EIA / HUD-secondary files. Every source, vintage, retrieval date, and expiry is in `sources_manifest.json`.

- `ga_tract_indicators.json` — 2,796 Georgia 2020 census tracts (ACS 2020–2024 5-year indicators and CVs, plus LODES **2024** jobs and resident workers). ACS fields come from `revitascore_work/ga_tract_indicators.csv`; LODES fields were updated to LEHD LODES8 release 8.5 (vintage 20261014_0725).
- `ga_county_indicators.json` — same-county fallback figures, keyed by 5-digit FIPS. Cherokee County (13057) uses the official pinned county file. Every other county is a labeled aggregate of that county's own tracts. **Never used for a different county.**
- `ga_bps_2025.json` — Census Building Permits Survey 2025, Georgia counties in `co2025a.txt`.
- `cbecs_sf_per_worker.json` — EIA CBECS 2018 Table B16, national median square feet per worker.
- `ga_hud_mfi.json` — HUD FY2026 MFI for the Atlanta-Sandy Springs-Roswell area, only for listed county FIPS. Other Georgia counties must supply a cited MFI on intake.
- `sources_manifest.json` — vintages and freshness windows (Decision 5). LODES **2024** expires **2027-12-31**; QCEW expires 2027-06-30; PMMS seed expires 2026-12-05; live auto-updated values expire as-of + 14 days (t922u); others are `vintage_end + MAX_AGE_MONTHS` from `pinned_reference.json` / `revitascore_ref.py`.

These files are research extracts for this branch. They are not a nationwide dataset (pending a separate decision).
- `ga_qcew_2025.json` — BLS QCEW CY2025 average annual pay, only for county FIPS present in the file (currently 13057). Other counties are not filled from Cherokee.
- `ga_assessor_urls.json` — Georgia county FIPS → official county or qPublic assessor search URL (Decision 8). Built from the GA DOR Property Records Online list (retrieved 2026-12-01) plus the official qPublic GA assessors directory for White County (omitted from the DOR table). A sample was curl-checked. DeKalb and Paulding are left `url: null` with a note because their DOR-listed URLs failed verification; no replacement was guessed.

## Added in the r2 backlog (Dec 1, 2026)

- `ga_assessor_urls.json` — official county / qPublic assessor search URLs by FIPS (GA DOR, retrieved 2026-12-01). 157/159 have a URL; DeKalb 13089 and Paulding 13223 are null with a note.
- `ga_county_tax_rates.json` — ACS 2020–2024 B25103/B25077 official county medians; effective rate = median taxes / median value. Quitman 13239 omitted.
- `ga_housing_bands.json` — ACS B25075 / B25063 interval counts and B25002 vacancy, for demolition scarcity and premium-housing work.
- `ga_premium_housing.json` — county 80th-percentile top bands and tract premium shares (cutoff is JUDGMENT).
- `pmms_rate.json` — bootstrap seed for the Freddie Mac PMMS 30-year rate (7.21% as of 2026-11-25, expires 2026-12-05). With `PROJECT_SCORER_ENABLED=1` the server auto-updates from https://www.freddiemac.com/pmms/docs/PMMS_history.csv at startup and weekly (`pmmsLive.ts`, Daniel t922u). Never fetched on the request path.
- `ga_tract_indicators.json` / `ga_county_indicators.json` — LODES fields only updated to 2024 (LEHD LODES8 8.5, vintage 20261014_0725). ACS 2020–2024 indicators unchanged.
- `ga_qcew_2025.json` — Cherokee 13057 own_code 5 only, now including NAICS 445 and 31-33 with emp/estabs. Other counties are not filled from Cherokee.
- `sources_manifest.json` — LODES 2024 expires 2027-12-31; PMMS expires 2026-12-05; ACS_TAX follows ACS5.


## Added for Auditor R3-2 (Dec 1, 2026)

- `ga_county_median_rents.json` — official ACS 2020–2024 B25064 county median monthly gross rent (SUMLEVEL 050) for all 159 Georgia counties, from `acsdt5y2024-b25064.dat`. Used as the fallback basis for the implausible-value rent floor (10% of the own-county median, JUDGMENT) when a county HUD FMR is not on file. No FMR file is committed in this pass. Sale-price floors use official B25077 medians already stored on `ga_county_tax_rates.json` (Quitman 13239 omitted — sale floors there fail closed). Tract-weighted county-indicator `medval` is not used as a floor basis.
