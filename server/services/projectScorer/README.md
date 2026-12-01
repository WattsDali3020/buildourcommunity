# Project-level RevitaScore (Georgia)

Educational. Proposed design, not live, not an offer.

This module is a TypeScript port of Daniel’s workspace v0.4 scorer (`revitascore_ref.py` + `v03_worked_example.py` alignment). It scores one **proposed project** from a filled intake, using that project’s own county FIPS, not a name lookup and never another county’s figures.

Official decision log: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`. See `NOTES.md` and `MATH_REVIEW.md` for the Dec 1, 2026 backlog.

Entry points:
- `scoreProject(intake, { now })` — fail-closed; returns `OK` or `NOT_SCORABLE` with a list of reasons
- `POST /api/project-score` — mounted only when `PROJECT_SCORER_ENABLED=1`. Existing `/api/revitascore/:county/:projectType` is unchanged. The public body cannot supply `now`. Validation failures return HTTP 400. **Keep this flag off in production** until the run-id registry is backed by Postgres (needs Daniel's DB go-ahead) or other durable storage. The default file store at `server/services/projectScorer/var/run_registry` is not durable on Replit or redeploys. If the flag is on in `NODE_ENV=production` with the file store, the scorer fails closed (`RUN_REGISTRY_NOT_DURABLE`) unless `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1` is set. `PROJECT_SCORER_RUN_REGISTRY=memory` is always refused in production.

Intake is rebuilt into a record field-by-field. There is no fixture copy.

Every output (scorable or not) carries:
- `run_id` — `<project_id>-<YYYYMMDD>-r<NN>` (t910u / t913u). `project_id` is a required intake slug, never inferred. The `YYYYMMDD` is the America/New_York civil date, not server UTC (a date-only `YYYY-MM-DD` is that date; `2026-12-02T03:30Z` → `20261201`). The rNN counter is allocated so a restart or a second instance cannot reuse a run ID. The default file store at `server/services/projectScorer/var/run_registry` is **not durable on Replit or redeploys**; optional Postgres `run_registry` needs Daniel's DB go-ahead (the generated migration must not be applied to production from this pass). In `NODE_ENV=production` the file store fails closed unless `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1`, and `memory` is always refused (`RUN_REGISTRY_NOT_DURABLE`). A collision also fails closed. Hashes and the per-call nonce are in `trace_id` / `run_trace`, not in `run_id`.
- `label` — `PROJECT` or `ANALOG`, taken from the explicit intake field `run_kind` (never inferred)
- `figures[]` — each figure has `source`, `county` (FIPS, or `national`), and `estimate` (with `judgment` or `county figure used` where that applies)
- `claims_check` — `pass`, or the output becomes `CLAIMS_CHECK_FAILED`

Approved branch rules (Dec 1, 2026):
- Decision 4: same-county fallback, labeled (`county figure used`). ACS sentinels such as -666666666 are missing. If the county figure is also missing → `NOT_SCORABLE`. Never Cherokee for another county.
- Decision 5: freshness vs an injectable date. Expired sources set `data outdated: <source label>` and `current: false`. A missing manifest entry or expiry fails closed (`data outdated: vintage unknown`). LODES 2024 expires 2027-12-31; PMMS expires 10 days after the pinned rate date.
- Decision 8: missing assessed value is `AV_MISSING` with the exact text `assessed value needed`. The output includes that county’s assessor URL from `data/ga_assessor_urls.json` (null + note when unverified; never guessed).
- Decision 6 + A: for-sale units need no rent roll. Each sale-price band is classified into UH / H / PH by mortgage affordability versus the project’s own HUD MFI (pinned county MFI is not overridden by intake). Freddie Mac PMMS (pinned file, expires 2026-12-05, manual refresh script; not an auto-update), 10% down, 30-year, HUD 30%, county ACS tax rate. Homeowners insurance is a judgment line. PMI is excluded at 10% down, pending Daniel. No sale price → `sale price needed`.
- Decision D: demolished homes subtract as net loss per affordability tier, weighted by local scarcity (BOC policy `[NEW-METHOD]`). Adaptive reuse is flagged and not numerically applied until Daniel decides.
- Decision 9 / M: storefront, office, grocery, and manufacturing are mapped. Grocery uses QCEW 445 and CBECS grocery 1,113 sf/worker. Manufacturing has no CBECS row; a sourced job count is required or the result is `JOB_COUNT_NEEDED`. Data centers and solar are `OUT_OF_SCOPE`.
- Decision T: a site may list `{geoid, share}` tracts. The largest share is scored (lexicographically smallest GEOID on a tie) and disclosed. Area-weighted split comes later, once parcel boundaries load.
- Decision P: premium housing is the county top value/rent band (ACS B25075 / B25063), any building type. The 80th-percentile cutoff is judgment.
- Implausible-value floor (judgment): a rent below 10% of own-county HUD FMR for the bedroom count, or official ACS median gross rent (B25064) if FMR is missing, is `IMPLAUSIBLE_VALUE` (not UH). A sale price below 10% of official own-county ACS median home value (B25077) is the same. If neither source exists, fail closed. Flagged `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT`. $0 rent stays `RENT_NEEDED`.

Display output never includes returns, ROI, “invest”, or token language.

Tests: `npx tsx server/services/projectScorer/runTests.ts <evidence-outdir>` (or `PROJECT_SCORER_EVIDENCE_DIR`). The test runner will not write to a hardcoded path. PMMS: pinned file, expires 2026-12-05, manual refresh script `npx tsx server/services/projectScorer/scripts/refresh_pmms.ts` (not used on the request path; not an auto-update).
