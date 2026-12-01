# Project-level RevitaScore (Georgia)

Educational. Proposed design, not live, not an offer.

This module is a TypeScript port of Daniel’s workspace v0.4 scorer (`revitascore_ref.py` + `v03_worked_example.py` alignment). It scores one **proposed project** from a filled intake, using that project’s own county FIPS, not a name lookup and never another county’s figures.

Entry points:
- `scoreProject(intake, { now })` — fail-closed; returns `OK` or `NOT_SCORABLE` with a list of reasons
- `POST /api/project-score` — mounted only when `PROJECT_SCORER_ENABLED=1`. Existing `/api/revitascore/:county/:projectType` is unchanged.

Intake is rebuilt into a record field-by-field. There is no fixture copy.

Approved branch rules (Dec 1, 2026):
- Decision 4 option 1: same-county fallback, labeled per field (`county figure used` / missing or high MOE). If the county figure is also missing → `NOT_SCORABLE`.
- Decision 5 option 3: freshness vs an injectable date. Expired sources set `data outdated: <source label>` and `current: false`. LODES 2023 expires 2027-01-30; QCEW expires 2027-06-30; others follow `data/sources_manifest.json`.
- Decision 6: for-sale units need no rent roll. Each sale-price band is classified into UH / H / PH by mortgage affordability versus the project's own HUD MFI. `MORTGAGE_AFFORDABILITY` is `[NEW-METHOD]`, pending Daniel's approval (Freddie Mac PMMS 7.21% as of 2026-11-25; HUD 30% housing-cost convention reused from v0.4). No sale price → `sale price needed`.
- Decision 7 option 1: demolished existing homes subtract from the housing effect using `DEMOLITION_LOSS_WEIGHTS` (`[NEW-METHOD]`, pending Forrester review). v0.4 has no equivalent unit-loss term. Unknown existing homes → `existing homes unknown`.

Display output never includes returns, ROI, “invest”, or token language.

Tests: `npm run test:project-scorer`
