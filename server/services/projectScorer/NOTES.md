# Project scorer (feat/project-scorer-ga / feat/project-scorer-us) — build notes

Educational. Proposed design, not live, not an offer. Not merge or deploy approval.

Official decision log: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`.
Modeler r2 review: `/workspace/artifacts/research/ga_scorer_review_20261201/r2/modeler_review_r2.md` (run ID MR2-0de6337-20261201).
Auditor r2 review: `/workspace/artifacts/audits/project_scorer_ga_20261201/auditor_review.md` (sha256 `f057300db73a0d6640170fe9b0715bf216b12c4930e0fe3b21ecdd6be4d95e12`), tip `0de6337`. Round 3 is the last review round.


## feat/project-scorer-us update (2026-12-01, America/New_York) — supersedes conflicting statements below

ANALOG / educational, not live, not an offer. Not merge or deploy approval. No DB migration was applied.

**Held for Daniel now: only Auditor R2-4 (commercial/permit coverage).** Premium (t919u), PMI (t921u), demolition (MR2 Q1 option 2) and the 443 cutoff (SCB size-class flags + 25% share flag, t920u) are resolved. Older "held" lists further down are history.

1. **Any US state.** Non-GA tracts use `data/us/*` (ACS tract CSVs per state, QCEW CY2025 for every county, CBP 2023, BPS, HUD MFI, ACS B25103/B25077/B25064). Rank/peer universe is the project's own state (`RANK_UNIVERSE_OWN_STATE` pending). GA results are unchanged except the intentional changes listed in the evidence report. Every `data/us` file is in `sources_manifest.json` `input_checksums` (R3-5).
2. **Premium housing (Daniel t919u, Modeler r2 4a).** measure = ln(MP share / premium share); bar = clip((0.60·z(measure) − 0.40·z(vacancy)) / Σw / 2, −1, 1); a missing component drops out; null if Σw < 0.5; peers are own-state tracts with pop ≥ 300 (population SD). Lower premium share → higher bar (the Builder bar had the share entering with +). Tracts with no owner or no renter side, or premium share 0, fail closed with `PREMIUM_SHARE_UNDEFINED` naming the missing tenure (GA: 9 all-owner + 18 all-renter = 27, matching the Modeler). Modeler 4(b) "use whichever side exists" is overridden by Daniel's fail-closed instruction. Old vs new: Angier 13121001702 Builder +share bar 0.741 → corrected −0.064; the full Fulton table (325 rows: 304 OK, 21 refused, 189 sign changes) is `MATH_REVIEW_PREMIUM_FULTON_LN.md`. The reading is informational and is not a project-score input.
3. **PMI (Daniel t921u; label kept by Daniel t924u).** At 10% down, monthly PMI = `PMI_RATE_ESTIMATE` (0.005) × loan / 12, loan = 90% of price, added to the affordability ceiling. Label: "estimate (Daniel t921u/t924u); backed by the cited sources". `PMI_RATE_ESTIMATE` stays in `pending_methods[]` with the citations in `pending_method_details` and in `notes.sale_classification.pmi_citations`. Sources (retrieved 2026-12-01): (1) Arch MI rate card MCUS-B0283B, effective 2026-02-09, https://mortgage.archgroup.com/wp-content/uploads/sites/4/MCUS-B0283B-AMI-BP-Monthly-FICO-Rate-Card.pdf (saved raw/arch_mi_MCUS-B0283B.pdf, sha256 6798f9389354c6a3d348409e92eaefb25b1be9efd090e85a2402776872e5815d): 85.01–90% LTV, 25% coverage, 0.46% (FICO 720–739), 0.55% (FICO 700–719); (2) Freddie Mac, "Breaking down PMI", https://myhome.freddiemac.com/buying/breaking-down-pmi: $30–$70/month per $100,000 borrowed. Fulton (MFI $117,800, PMMS 7.21% as of 2026-11-25, tax 0.879032%, insurance 0.40% judgment, PMI 0.50%): UH ceiling **$194,877.01** (was $205,053.64), H ceiling **$467,704.82** (was $492,128.73). Angier for-sale stays 22; Fulton rental stays 33.
4. **PMMS auto-update (Daniel t922u).** `pmmsLive.ts` pulls Freddie Mac's official no-key `https://www.freddiemac.com/pmms/docs/PMMS_history.csv` once at startup and then weekly, server-side only, and only when `PROJECT_SCORER_ENABLED=1` (default: nothing runs; `PROJECT_SCORER_PMMS_AUTO_UPDATE=0` also turns it off). It accepts a value only if the header matches (`date,pmms30,…`), the newest date parses, is not in the future and is newer than the value in use, and the rate is 1%–20%. It stores source URL, as-of date, retrieved time (UTC), sha256 of the CSV, and expires = as-of + 14 days. On failure it keeps the last good value unchanged and logs. Past expiry the scorer keeps scoring and flags every output that uses the rate `data outdated: Freddie Mac PMMS <as-of> (PMMS_DATA_OUTDATED, as of <as-of>)`, `current: false`. No rate is ever made up. The last good value persists in `var/pmms/last_good.json` (or `PROJECT_SCORER_PMMS_DIR`); that file store is **not durable on Replit**, so after a restart the seed `data/pmms_rate.json` (7.21% as of 2026-11-25, 10-day expiry per Decision A) is used until the startup re-pull succeeds. `scripts/refresh_pmms.ts` remains only as an optional manual tool. Outputs show `pmms_origin` (seed/live), `pmms_retrieved_at`, `pmms_sha256`.
5. **Run-registry startup guard (Auditor note on f0e0098, report a51d579d).** `registerProjectScorerRoutes` catches `RunRegistryNotDurableError`: only the scorer route answers 503 `RUN_REGISTRY_NOT_DURABLE`; the app boots. Test added.
   **Modeler 4f disclosure:** the premium band is defined per county (the county's top ACS value/rent band holding p80), but the tract measure is z-scored against own-state peers, so counties with different band edges are compared on one scale. **Deferred:** 4c (band interpolation at p80) and 4e (margin-of-error screen), because premium is informational and not a score input. **Pending:** 2b (cross-tier demolition netting).
6. **25% job-share flag (Daniel t920u, 2026-12-01).** `JOB_SHARE_FLAG_THRESHOLD = 0.25` of the county's CBP 2023 employment in the industry; flag only (`INDUSTRY_EMP_SHARE_SOFT` when jobs × 4 > emp; exactly 25% is not flagged). A suppressed/noisy cell goes to review with a reason (`INDUSTRY_EMP_SUPPRESSED_REVIEW`). No longer a pending judgment.

7. **Property tax (Daniel t923u, 2026-12-01).** Keep the ACS effective property-tax rate = B25103 median real estate taxes / B25077 median owner-occupied value, own county (Fulton $4,033 / $458,800 = 0.879032%). This is Daniel's decision, not a pending method (`PROPERTY_TAX_METHOD_DECISION`, output `property_tax_method`).

8. **Commercial construction cost (Daniel t928u, 2026-12-01).** The v0.2.2 `$200/sf` nonresidential cap placeholder is **deleted** (no code path reads it; a test greps the module). The nonresidential cap is now 1.25 × Σ(use sq ft × own-county sourced cost) from `data/us/us_commercial_cost.csv`: Rider Levett Bucknall, *North America Quarterly Construction Cost Report, Q3 2026*, p.10 "Indicative Construction Costs" (USD/sf of gross floor area, hard cost), https://www.rlb.com/wp-content/uploads/sites/4/2026/09/Q3-2026-QCR.pdf, accessed 2026-12-01 (sha256 13884c21…2d00). Chosen because it is a free public PDF with named publisher, vintage, units and per-city values (RSMeans is licensed; Census value-put-in-place is national only; BPS valuation is residential). A city's figure applies only to the county containing it (18 cities, 22 counties incl. New York's 5). Any other county, or a use with no RLB category (clinic, warehouse, manufacturing), gets `COMMERCIAL_COST_NEEDED` ("commercial cost needed") and **no commercial capital component** — never a default, national or neighboring number. JUDGMENT (pending `COMMERCIAL_COST_MAPPING_JUDGMENT`): retail/grocery/restaurant → retail strip, office → office secondary, high end of the range. Cherokee commercial **60 → 57**; SCB T18 Cherokee manufacturing **76 → 71**.
9. **Daniel S17 (t934u; Auditor F3 option 1).** `POST /api/project-score` requires sign-in via the app's existing `isAuthenticated` (server/replit_integrations/auth), passed in from server/routes.ts; no new auth, signup or personal data. Without the middleware the route is 503 `SCORER_AUTH_NOT_CONFIGURED`. A run number is allocated only after the intake passes validation: rejected intakes return `run_id: null` with `run_id_status` and never touch run_registry. Postgres mode re-checks the table per request until reachable and otherwise answers 503 (no throw).
10. **Daniel S18 (t935u; Auditor F4 option 1).** The job-size benchmark keeps the state CBP 2023 fallback when the county cell is suppressed/missing. Every benchmark field has `field_sources` {source: "CBP 2023 county" | "CBP 2023 state", source_level: "county" | "state_fallback"}; fallback output carries the exact text "state-level fallback, not county data". The old "ACS estimate" label is gone. Flag-for-review only: never rejects, never changes the score. No county and no state row → `SIZE_CLASS_NO_BENCHMARK` with a reason.
11. **PMMS checks (Auditor F2, F6).** A body without a final newline (`PMMS_TRUNCATED`) or a newest row with fewer than 8 cells (`PMMS_ROW_INCOMPLETE`) is rejected and the last good value kept. A week-over-week change above 0.5 pp (JUDGMENT) sets `PMMS_RATE_JUMP_REVIEW` (flag only, shown in `data_outdated`).
12. **Other Auditor round-1 notes.** F1: the tally run_id is allocated from the run registry and equals report_id. F7: build copies scorer data once (dist/projectScorer/data). F8: the 503 text names the configured registry path. F9: 4 inherited upstream checksums moved to `input_checksums_upstream_not_shipped`. F5: QCEW manifest text corrected.
13. **Auditor round 2.** R2-1/R2-2: the merge checklist (docs/scorer/MERGE_AND_MIGRATE_CHECKLIST.md) now forbids merging inside Replit because of the `[postMerge]` hook (`.replit` 44–46 → `scripts/post-merge.sh` line 4 → `npm run db:push`), adds a check that the hook did not run (run_registry still absent, same FK oids, user_role present), and explains which database is production (Replit dev vs production; Publish's generated SQL must be only CREATE TABLE run_registry; this Repl's setup is unverified). R2-3: the run_registry pool has an `error` listener (`createRunRegistryPool`): an idle-client error is logged, the registry is marked not durable, the route answers 503 once and re-verifies the table; no crash. main's `server/db.ts:13` pool has the same gap (unchanged, Daniel's call). R2-5: the tally run_id date comes from the America/New_York clock at allocation; scoring still uses the pinned scenario date 2026-12-01.

### Deploy notes
- **`PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1` in production needs Daniel's approval, because it brings back r-number reuse** (the file store is wiped on Replit redeploys).
- Keep `PROJECT_SCORER_ENABLED` off in production until the run registry is durable (Postgres needs Daniel's DB go-ahead). No migration was applied.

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

Angier for-sale was **20** at this point (GA r3-2; it is **22** on feat/project-scorer-us after MR2 Q1 option 2 demolition, divided by tract tier stock), label `ANALOG`. Fulton rental **33**, Cherokee mixed **36**, Cherokee commercial **60**. Housing runs that apply the floor now also list `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` in `pending_methods[]`.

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

Held for Daniel at r3 (since resolved on feat/project-scorer-us: L_t / S_t tract-stock scaling, vacant units netted, interpolated bands; only cross-tier netting MR2 2(b) stays pending): the premium-housing sign / ln(MP / premium share) formula and the 27 all-owner or all-renter null tracts if the fix depends on that formula (Modeler r2); the manufacturing job cutoff at 443 and the cliff at 442 (Modeler r2); commercial/permit coverage (Auditor R2-4).

1. *(Superseded by t928u, item 8 above: the constant is deleted.)* **NONRES_CAP_PER_SF = 200** was flagged as a v0.2.2 placeholder in `pending_methods[]` (`NONRES_CAP_PER_SF_PLACEHOLDER`) whenever nonresidential square footage is used, and in the docs.
2. **Office QCEW is own-county.** Preferred industry is NAICS **54**. If the project's own county does not disclose 54 but does disclose supersector **1024**, 1024 is used and labeled (Cherokee today: 54 is omitted from the pinned file, 1024 is disclosed). If neither can be derived from that county's data, the result is `OFFICE_QCEW_UNDISCLOSED`. Another county's code is never copied. This is a lookup rule, not a guessed rate.
3. **Suppressed QCEW/LODES cells** in the jobs plausibility check fail closed with `JOB_DATA_SUPPRESSED` (disclosure code in the detail). They are not skipped silently.
4. **Claims / docs:** `ga_tract_indicators.json` `source.acs` no longer says LODES 2023. Scarcity-weight docs now state that H cannot go below ≈ 0.167 (a tier at target gets 0.5). The Fulton UH ceiling is **$205,053.64**, rounded **half-up to the nearest cent**; the earlier $205,053.63 was `Frac.toDec(2)` truncation. Classification uses exact rationals.
5. **Auditor R2-1:** rent-band counts are integers ≥ 0 and must reconcile, the same as sale counts.
6. **Auditor R2-3:** `MORTGAGE_INSURANCE_RATE_JUDGMENT` was renamed to `HOMEOWNERS_INSURANCE_RATE_JUDGMENT`. PMI was **not** added in r3 (superseded by t921u: PMI 0.50% estimate added, see the us update above).
7. **Auditor R2-6:** positive tests for Fulton rental **33**, Cherokee mixed **36**, Cherokee commercial **60** (57 after t928u), and Angier for-sale **20**. Tally rows include a `label` field. The tally note is regenerated. The typecheck log is non-empty and includes the exit code.
8. **Auditor R2-7:** case-insensitive aliases (`Storefront`); prototype keys such as `toString` are `UNSUPPORTED_USE_CLASS` (hasOwn / null-prototype maps); `run_id` is unique per run (trace prefix + nonce); $1 rents and prices are `IMPLAUSIBLE_VALUE`; `TOL_ACRES` is a named absolute 0.02-acre judgment (parcel records to the hundredth of an acre; 0.02 ac ≈ 871 sq ft); PMMS wording was "pinned file, manual refresh script" in r3 (superseded by the t922u auto-update above). Assessor links were counted, not hand-verified.

## Angier (ANALOG, internal only; synthetic $600k / $2,000,000 AV must never appear in public copy)

r3 score was **20** (engine 20), label `ANALOG`, now=2026-12-01; on feat/project-scorer-us it is **22** (f_H = 24 / 1,682.49 tract H homes, L_frac 0.00634; Modeler MR3 verified). The r3 labeling changes do not move the housing-only Angier math. See the r2 section below for what moved 21 → 20.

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

1. `DEMOLITION_NET_TIER_SCARCITY` — method approved (option 2); scarcity formula and 10% vacancy anchor are BOC policy / judgment. Scaling f_t = min(1, L_t / S_t), vacant netting and interpolated bands are implemented (MR2 Q1 option 2, Modeler MR3 PASS); cross-tier netting (MR2 2(b)) stays pending.
2. `HOMEOWNERS_INSURANCE_RATE_JUDGMENT` — 0.40% of sale price annually (homeowners insurance, not PMI). No public county-level premium source was cited.
3. `PMI_EXCLUDED_PENDING` — PMI is not applied at 10% down; disclosed and held for Daniel.
4. `JOB_COUNT_PLAUSIBILITY` — thresholds 3× / 20× average establishment size and 10% / 50% of county industry employment are judgment. The 443-job cliff is held for Daniel.
5. ~~`NONRES_CAP_PER_SF_PLACEHOLDER`~~ — removed by t928u; replaced by `COMMERCIAL_COST_MAPPING_JUDGMENT` (sourced RLB costs; mapping and high-end point are judgment).
6. `IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` — 10% of own-county HUD FMR or official ACS median (rent: B25064; sale: B25077). Fail closed if neither source exists.

Judgment, not pending methods: premium-housing 80th-percentile cutoff; assessed-value floor $1,000 and typo ceiling $10^10; HUD MFI intake range $20,000–$500,000; `TOL_ACRES` 0.02 acres. The old $1 rent/price floor was replaced by item 6.

Approved and **no longer** `[NEW-METHOD]`: PMMS rate (seed file + server-side auto-update, t922u), 10% down, 30-year term, HUD 30% housing-cost share, county ACS tax rate.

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
- Straddling-band bias in scarcity counts (Auditor R2-5): resolved, bands are interpolated (countAtOrBelowInterpolated).
- Area-weighted multi-tract split; OEWS manager/labor shares; a cited county insurance or PMI source; Quitman 13239 tax if ACS medians appear.

## Earlier r2 backlog (kept for the 21 → 20 Angier move)

Old (Decision 6, LODES 2023, 20% down, 1.5% tax+ins, 1.0/0.4/0.2 demolition): **score 21**.
r2/r3 (LODES 2024, 10% down, county tax + 0.40% homeowners insurance, net-by-tier scarcity): **score 20**.

What moved 21 → 20: LODES jobs 1,228 → 2,274, res_workers 1,992 → 2,236, jobs_per_worker 0.616 → 1.017. Demolition: 24 occupied 80% AMI homes are H-tier (not UH); tract H share ~0.71, scarcity weight 0.408, L_frac 0.408, Effect C scale 0.592 (old 52/76 ≈ 0.684). $600k stayed PH.
