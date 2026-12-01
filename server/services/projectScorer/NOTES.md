# Project scorer (feat/project-scorer-ga) — build notes

Educational. Proposed design, not live, not an offer. Not merge or deploy approval.

Official decision log: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`.
Modeler r2 review: `/workspace/artifacts/research/ga_scorer_review_20261201/r2/modeler_review_r2.md` (run ID MR2-0de6337-20261201).
Auditor r2 review: `/workspace/artifacts/audits/project_scorer_ga_20261201/auditor_review.md` (sha256 `f057300db73a0d6640170fe9b0715bf216b12c4930e0fe3b21ecdd6be4d95e12`), tip `0de6337`. Round 3 is the last review round.

This notes file covers **r3** on `feat/project-scorer-ga`. Evidence is in `/workspace/artifacts/builds/project_scorer_20261201_r3/` and does not overwrite the Decision 6 or r2 evidence folders.

## Tests and checks (2026-12-01, America/New_York) — R3-5 / R3-3 evidence

- `npx tsx server/services/projectScorer/runTests.ts /workspace/artifacts/builds/ga-scorer-tally200-20261201-r03`: **69 passed, 0 failed** (count confirmed in the official r03 run).
- `npx tsc` / `npm run check`: exit 0. The typecheck log is non-empty and records the exit code.
- `npm run build`: exit 0. Scorer data is copied into `dist/`.
- Evidence folder: `/workspace/artifacts/builds/ga-scorer-tally200-20261201-r03/`. Does not overwrite r01, r02, or earlier packs. Report run_id: `project-scorer-ga-20261201-r03`.

## R3-5 and R3-3 (ephemeral registry guard, input checksums)

The Auditor confirmed PASS at `56c70e2` (report sha `40a91bdc…`). This is a tiny isolated delta on `feat/project-scorer-ga`. No merge, no DB schema or migration changes.

1. **R3-5 (a).** `PROJECT_SCORER_RUN_REGISTRY=memory` and `NODE_ENV=production` is refused at the allocator and at route startup (`RUN_REGISTRY_NOT_DURABLE`). Memory is never allowed in production, even with `ALLOW_EPHEMERAL`.
2. **R3-5 (b).** Every JSON file `loadScorerData` requires — including `ga_county_median_rents.json` — is now in `sources_manifest.json` `input_checksums`. A test checks that each required file has a matching SHA-256. The manifest itself is the container and is not listed. Optional `ga_hud_fmr.json` is not committed and is not required.
3. **R3-3.** The default file store at `server/services/projectScorer/var/run_registry` is **not durable on Replit or redeploys**. The scorer must stay behind `PROJECT_SCORER_ENABLED` until the registry is backed by Postgres (needs Daniel's DB go-ahead) or other durable storage. If the flag is on in production with the file store, the scorer **fails closed** (`RUN_REGISTRY_NOT_DURABLE`) unless `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1` is set (that override still logs a warning).

## R3-2 delta (durable run_id, ET calendar, own-county value floor)

This is a small isolated delta on `feat/project-scorer-ga`. No merge into `feat/project-scorer-us` or `main`. Held items (demolition scaling, premium-housing sign/formula, 443/442 job cliff, R2-4, R2-5) are unchanged.

1. **Durable rNN (Auditor R3-2).** See the Run ID section above. Collision fails closed. The generated SQL migration was not run against production.
2. **`calendarStamp` is America/New_York**, documented, with a test `2026-12-02T03:30Z` → `20261201`.
3. **Implausible-value floor** replaces the $1-or-less cutoff. A rent below 10% of the county's own HUD FMR for that bedroom count, or of the official ACS median gross rent (B25064, `ga_county_median_rents.json`) if FMR is missing, is `IMPLAUSIBLE_VALUE`, not UH. A sale price below 10% of the official own-county ACS median home value (B25077 on `ga_county_tax_rates.json`) is the same. If neither source exists, fail closed (`IMPLAUSIBLE_FLOOR_DATA_MISSING`). The 10% share is JUDGMENT and is listed in `pending_methods[]` as `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` whenever the floor is applied. $0 rent stays `RENT_NEEDED` (B1). Tests cover $1 (still fails), **$1.50**, and missing floor data. Fulton ACS median gross rent is $1,732 (floor $173.20); Fulton official median value is $458,800 (floor $45,880).

## Angier and positive paths (unchanged scores)

Angier for-sale remains **20** (engine 20), label `ANALOG`. Fulton rental **33**, Cherokee mixed **36**, Cherokee commercial **60**. Housing runs that apply the floor now also list `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` in `pending_methods[]`.

## 200-scenario tally (r01 → r02)

n=200, scorable=0, not_scorable=200. Prior reason counts are unchanged. **New reason:** `IMPLAUSIBLE_FLOOR_DATA_MISSING` **64** (scenarios with a rent or sale band whose county has no own-county HUD FMR or official ACS median; most of these already failed for `GEOID_NOT_GEORGIA` or `MISSING_INPUT`). All 200 saved rows carry `label: ANALOG` and a patterned `run_id`.

## Run ID format (t910u / t913u, Auditor R3-1, closed in R3-2)

Official `run_id` is `<project_id>-<YYYYMMDD>-r<NN>`, e.g. `angier-ave-20261201-r01`. Intake `project_id` is a required slug (never inferred). Missing or invalid → `PROJECT_ID_REQUIRED`. The hash/nonce trace is a separate `trace_id` (and `run_trace`); hashes are not part of `run_id`.

The official run-id format landed as **two** GitHub commits on `feat/project-scorer-ga`, `7e01f47` and tip `8c1bbe1`, not one. The Auditor closed R3-1 at `8c1bbe1` (report sha `19618c7fb193bb9c21fb8bd4c5bcfcc7b03a0110476a08cc31685a748555098e`); the code review pass stands.

The `YYYYMMDD` stamp is the **America/New_York** civil date, not the server's UTC date. A date-only `YYYY-MM-DD` is that civil date (it is not parsed as UTC midnight). An ISO timestamp is converted: `2026-12-02T03:30Z` → `20261201`. Default `now` (`todayIso`) uses the same zone.

The rNN sequence is intended to be **durable** (Auditor R3-2). The app has Drizzle/Postgres; `run_registry` is a unique `(project_id, run_date, seq)` table in `shared/schema.ts`, with a generated migration at `server/services/projectScorer/migrations/0001_run_registry.sql` that has **not** been applied to any production database (R3-5/R3-3 also made no DB changes). The default request path uses a file store with an exclusive `O_EXCL` lock and an atomic rename (`PROJECT_SCORER_RUN_REGISTRY_DIR`, else `server/services/projectScorer/var/run_registry`, gitignored).

**That default file store is not durable on Replit or redeploys.** The in-memory index is never durable. The scorer must stay behind `PROJECT_SCORER_ENABLED` until the registry is backed by Postgres (needs Daniel's DB go-ahead) or other durable storage. In `NODE_ENV=production`, a memory registry, or a file store without `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1`, fails closed (`RUN_REGISTRY_NOT_DURABLE`). A collision still fails closed (`RUN_ID_COLLISION`) and never reuses a committed pair.

The 200-scenario tally in this evidence pack is ANALOG with batch run ID `ga-scorer-tally200-20261201-r03`; every saved row also has its own `run_id` and `trace_id`. Prior packs remain at r01 and r02.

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
6. `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` — 10% of own-county HUD FMR or official ACS median (rent: B25064; sale: B25077). Fail closed if neither source exists.

Judgment, not pending methods: premium-housing 80th-percentile cutoff; assessed-value floor $1,000 and typo ceiling $10^10; HUD MFI intake range $20,000–$500,000; `TOL_ACRES` 0.02 acres. The old $1 rent/price floor was replaced by item 6.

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
