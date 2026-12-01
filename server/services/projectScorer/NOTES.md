# Project scorer (feat/project-scorer-ga) — build notes

Educational. Proposed design, not live, not an offer. Not merge or deploy approval.

Official decision log: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`.
Modeler r2 review: `/workspace/artifacts/research/ga_scorer_review_20261201/r2/modeler_review_r2.md` (run ID MR2-0de6337-20261201).
Auditor r2 review: `/workspace/artifacts/audits/project_scorer_ga_20261201/auditor_review.md` (sha256 `f057300db73a0d6640170fe9b0715bf216b12c4930e0fe3b21ecdd6be4d95e12`), tip `0de6337`. Round 3 is the last review round.

This notes file covers **r3** on `feat/project-scorer-ga`. Evidence is in `/workspace/artifacts/builds/project_scorer_20261201_r3/` and does not overwrite the Decision 6 or r2 evidence folders.

## Tests and checks (2026-12-01, America/New_York)

- `npx tsx server/services/projectScorer/runTests.ts /workspace/artifacts/builds/project_scorer_20261201_r3`: **58 passed, 0 failed**.
- `npx tsc` / `npm run check`: exit 0. The typecheck log is non-empty and records the exit code.
- `npm run build`: exit 0. Scorer data is copied into `dist/`.

## Run ID format (t910u / t913u, Auditor R3-1)

Official `run_id` is `<project_id>-<YYYYMMDD>-r<NN>`, e.g. `angier-ave-20261201-r01`. Intake `project_id` is a required slug (never inferred). Missing or invalid → `PROJECT_ID_REQUIRED`. The hash/nonce trace is a separate `trace_id` (and `run_trace`); hashes are not part of `run_id`. The 200-scenario tally is ANALOG with batch run ID `ga-scorer-tally200-20261201-r01`; every saved row also has its own `run_id` and `trace_id`.

## r3 changes (bug fixes and labeling; no new scoring method)

Held for Daniel and **not changed**: demolition scaling (scale-free L_frac, UH not offsetting H, vacant units not netted, band-edge vs interpolation — Modeler r2 and Auditor R2-2 / R2-5); the premium-housing sign / ln(MP / premium share) formula and the 27 all-owner or all-renter null tracts if the fix depends on that formula (Modeler r2); the manufacturing job cutoff at 443 and the cliff at 442 (Modeler r2); commercial/permit coverage (Auditor R2-4).

1. **NONRES_CAP_PER_SF = 200** is flagged as a v0.2.2 placeholder in `pending_methods[]` (`NONRES_CAP_PER_SF_PLACEHOLDER`) whenever nonresidential square footage is used, and in the docs.
2. **Office QCEW is own-county.** Preferred industry is NAICS **54**. If the project's own county does not disclose 54 but does disclose supersector **1024**, 1024 is used and labeled (Cherokee today: 54 is omitted from the pinned file, 1024 is disclosed). If neither can be derived from that county's data, the result is `OFFICE_QCEW_UNDISCLOSED`. Another county's code is never copied. This is a lookup rule, not a guessed rate.
3. **Suppressed QCEW/LODES cells** in the jobs plausibility check fail closed with `JOB_DATA_SUPPRESSED` (disclosure code in the detail). They are not skipped silently.
4. **Claims / docs:** `ga_tract_indicators.json` `source.acs` no longer says LODES 2023. Scarcity-weight docs now state that H cannot go below ≈ 0.167 (a tier at target gets 0.5). The Fulton UH ceiling is **$205,053.64**, rounded **half-up to the nearest cent**; the earlier $205,053.63 was `Frac.toDec(2)` truncation. Classification uses exact rationals.
5. **Auditor R2-1:** rent-band counts are integers ≥ 0 and must reconcile, the same as sale counts.
6. **Auditor R2-3:** `MORTGAGE_INSURANCE_RATE_JUDGMENT` was renamed to `HOMEOWNERS_INSURANCE_RATE_JUDGMENT`. PMI was **not** added. Output and docs disclose "PMI excluded at 10% down, pending Daniel". `PMI_EXCLUDED_PENDING` is in `pending_methods[]`.
7. **Auditor R2-6:** positive tests for Fulton rental **33**, Cherokee mixed **36**, Cherokee commercial **60**, and Angier for-sale **20**. Tally rows include a `label` field. The tally note is regenerated. The typecheck log is non-empty and includes the exit code.
8. **Auditor R2-7:** case-insensitive aliases (`Storefront`); prototype keys such as `toString` are `UNSUPPORTED_USE_CLASS` (hasOwn / null-prototype maps); `run_id` is unique per run (trace prefix + nonce); $1 rents and prices are `IMPLAUSIBLE_VALUE`; `TOL_ACRES` is a named absolute 0.02-acre judgment (parcel records to the hundredth of an acre; 0.02 ac ≈ 871 sq ft); PMMS wording is "pinned file, expires 2026-12-05, manual refresh script" (not an auto-update). Assessor links were counted, not hand-verified.

## Angier (ANALOG, internal only; synthetic $600k / $2,000,000 AV must never appear in public copy)

r3 score is still **20** (engine 20), label `ANALOG`, now=2026-12-01. The r3 labeling changes do not move the housing-only Angier math. See the r2 section below for what moved 21 → 20.

## Mortgage ceilings (Atlanta FY2026 MFI $117,800, Fulton)

Displayed ceilings are rounded half-up to the nearest cent. PMI is excluded.

| | Down | Tax + insurance | UH ceiling | H ceiling |
|---|---:|---:|---:|---:|
| Old (Decision 6) | 20% | 1.5% combined (judgment) | $220,245 | $528,589 |
| r2/r3 | 10% | Fulton ACS tax **0.879032%** (B25103 $4,033 / B25077 $458,800) + homeowners insurance **0.40%** (judgment) = 1.279032% | **$205,053.64** | **$492,128.73** |

$300k remains H; $600k remains PH.

## 200-scenario tally (r2 → r3)

Reason counts are unchanged from r2: n=200, scorable=0, not_scorable=200. GEOID_NOT_GEORGIA 145, MISSING_INPUT 175, JOB_COUNT_NEEDED 14, DISCREPANCY 10, ACREAGE_CONFLICT 28, EXISTING_HOMES_UNKNOWN 13, SALE_PRICE_NEEDED 30, AV_MISSING 35, OUT_OF_SCOPE 6, MULTI_TRACT 3, RANGE 1, EMPTY_PROGRAM 1, UNSUPPORTED_USE_CLASS 1. All 200 saved rows now carry `label: ANALOG`.

## [NEW-METHOD] items in `pending_methods[]`

1. `DEMOLITION_NET_TIER_SCARCITY` — method approved (option 2); scarcity formula and 10% vacancy anchor are BOC policy / judgment. Scaling / netting / interpolation held for Daniel.
2. `HOMEOWNERS_INSURANCE_RATE_JUDGMENT` — 0.40% of sale price annually (homeowners insurance, not PMI). No public county-level premium source was cited.
3. `PMI_EXCLUDED_PENDING` — PMI is not applied at 10% down; disclosed and held for Daniel.
4. `JOB_COUNT_PLAUSIBILITY` — thresholds 3× / 20× average establishment size and 10% / 50% of county industry employment are judgment. The 443-job cliff is held for Daniel.
5. `NONRES_CAP_PER_SF_PLACEHOLDER` — v0.2.2 $200/sf cap; unsourced.

Judgment, not pending methods: premium-housing 80th-percentile cutoff; assessed-value floor $1,000 and typo ceiling $10^10; HUD MFI intake range $20,000–$500,000; `TOL_ACRES` 0.02 acres; $1 rent/price floor.

Approved and **no longer** `[NEW-METHOD]`: PMMS rate (pinned file, expires 2026-12-05, manual refresh script), 10% down, 30-year term, HUD 30% housing-cost share, county ACS tax rate.

## Assessor URL coverage (counted; the 144 unverified listings were not hand-verified)

159 Georgia counties in `ga_assessor_urls.json` (GA DOR Property Records Online, retrieved 2026-12-01):

| Status | Count | Notes |
|---|---:|---|
| curl 200 verified | 9 | Successful fetch of the listed URL |
| curl 403, official DOR URL retained | 4 | Cobb 13067, Fulton 13121, Gilmer 13123, Hancock 13141 |
| Official DOR listing; not in the curl sample (unverified) | 144 | Not hand-verified this pass |
| URL null, with a reason (not guessed) | 2 | DeKalb 13089 (dead redirect), Paulding 13223 (TLS failure) |

## Held for Daniel (documented, not implemented)

- Demolition scaling and netting (Modeler r2; Auditor R2-2).
- Premium-housing sign / ln(MP / premium share), and the 27 null tracts if that formula changes (Modeler r2).
- Manufacturing job cutoff / 442–443 cliff (Modeler r2).
- Commercial/permit coverage outside Cherokee, and BPS gaps (Auditor R2-4).
- Straddling-band bias in scarcity counts (Auditor R2-5; tied to the held interpolation choice).
- Area-weighted multi-tract split; OEWS manager/labor shares; a cited county insurance or PMI source; Quitman 13239 tax if ACS medians appear.

## Earlier r2 backlog (kept for the 21 → 20 Angier move)

Old (Decision 6, LODES 2023, 20% down, 1.5% tax+ins, 1.0/0.4/0.2 demolition): **score 21**.
r2/r3 (LODES 2024, 10% down, county tax + 0.40% homeowners insurance, net-by-tier scarcity): **score 20**.

What moved 21 → 20: LODES jobs 1,228 → 2,274, res_workers 1,992 → 2,236, jobs_per_worker 0.616 → 1.017. Demolition: 24 occupied 80% AMI homes are H-tier (not UH); tract H share ~0.71, scarcity weight 0.408, L_frac 0.408, Effect C scale 0.592 (old 52/76 ≈ 0.684). $600k stayed PH.
