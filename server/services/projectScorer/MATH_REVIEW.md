# MATH_REVIEW — project scorer (feat/project-scorer-ga / feat/project-scorer-us)

For the BOC Forrester Systems Modeler. Educational. Proposed design, not live, not an offer.
Decision record: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`.
This file flags measure changes that need a modeler recheck. It is not public copy.


## 2026-12-01 us-branch changes for Modeler recheck (supersedes conflicting text below)

- **Premium (t919u, Modeler 4a applied exactly):** measure = ln(MP share / premium share); bar = clip((0.60·z(measure) − 0.40·z(vacancy)) / Σw / 2, −1, 1); peers own-state tracts pop ≥ 300, population SD; lower premium share → higher bar. One-sided tracts / share 0 → `PREMIUM_SHARE_UNDEFINED` (missing tenure named); 4(b) overridden by Daniel. GA peers n = 2,735 (mean 0.507232, SD 0.712866); vacancy n = 2,780 (mean 0.106233, SD 0.086783). Angier old +share bar 0.741 → −0.064. Fulton table: `MATH_REVIEW_PREMIUM_FULTON_LN.md`. Not done: 4c, 4e (MOE), 4f.
- **PMI (t921u):** perDollarCost = 0.9·PI factor + (tax + insurance)/12 + 0.9·0.005/12. Fulton UH $205,053.64 → **$194,877.01**, H $492,128.73 → **$467,704.82** (half-up cents; exact rational for classification). Interpolated Angier H share 0.671 → 0.667 (MR2 2(d) unscaled scale 0.559 → 0.556); band-edge 0.711 / 0.592 unchanged. `PMI_RATE_ESTIMATE` stays pending with label "estimate (Daniel t921u/t924u); backed by the cited sources". Sources (retrieved 2026-12-01): (1) Arch MI rate card MCUS-B0283B, effective 2026-02-09, https://mortgage.archgroup.com/wp-content/uploads/sites/4/MCUS-B0283B-AMI-BP-Monthly-FICO-Rate-Card.pdf (saved raw/arch_mi_MCUS-B0283B.pdf, sha256 6798f9389354c6a3d348409e92eaefb25b1be9efd090e85a2402776872e5815d): 85.01–90% LTV, 25% coverage, 0.46% (FICO 720–739), 0.55% (FICO 700–719); (2) Freddie Mac, "Breaking down PMI", https://myhome.freddiemac.com/buying/breaking-down-pmi: $30–$70/month per $100,000 borrowed.
- **Property tax (Daniel t923u, 2026-12-01):** keep the ACS effective rate B25103 / B25077 (Fulton 0.879032%). Decision, not pending.
- **PMMS:** auto-updated (t922u), see NOTES.md item 4. Seed 7.21% as of 2026-11-25.
- **Job share (t920u):** 25% of county CBP 2023 industry employment, flag only, `J × 4 > emp`.

**Held now: only Auditor R2-4.**

## Premium housing (Daniel, Dec 1, 2026, 7:40 AM ET, t894u, option 1)

**Status: CHANGED — please recheck.** The detached-house premium measure is replaced with a county value/rent-band share.

### Definition
- **Tables:** ACS 5-year **2020–2024** `B25075` (Value, owner-occupied housing units) and `B25063` (Gross rent). Files: `acsdt5y2024-b25075.dat`, `acsdt5y2024-b25063.dat` (workspace ACS extract, used 2026-12-01).
- **Geography:** The top band is defined on the **project's own county** (Census 050), then applied to that county's tracts (140). Never another county.
- **County top band:** Walk the official ACS interval counts from low to high until the cumulative share reaches the **80th percentile**. That interval and every higher interval are the county's top bands. Band edges are the official ACS table-shell lower bounds.
- **Cutoff (JUDGMENT):** 80th percentile. This is not a Census-published “premium” threshold. The single highest ACS interval (for example $2,000,000 or more) is often empty in rural Georgia, so a percentile rule stays defined statewide. 90th would be a tighter alternative; 80th is the documented choice.
- **Tract premium share:** (tract units in the county's top value bands + tract cash-rent units in the county's top rent bands) / (tract owner-occupied units + tract cash-rent units). **Any building type.** No-cash-rent units are left out of the rent side. ACS sentinels (≤ −222222222, including −666666666) are treated as missing.
- **Old measure (replaced):** Forrester `premium_ratio` = ln(ACS management/professional worker share / 1-unit detached share of units) from B25024. That is the detached-house measure Daniel asked to replace.
- **Bar formula (unchanged weights):** `housing_premium` = clip( (0.60·z(premium measure) − 0.40·z(vacancy_rate)) / 2, −1, +1 ). Vacancy is ACS B25002 vacant / total units. Peer mean/SD are Georgia tracts with population ≥ 300. This is the Forrester bar shape already in `forrester.py`; only the premium input changed.

### Fulton County (13121) top bands
- Owner-value top band starts at **$750,000** (`$750,000 to $999,999 and higher`); 251,193 owner-occupied units in the county B25075 total.
- Cash-rent top band starts at **$2,000 / month** (`$2,000 to $2,499 and higher`); 206,905 cash-rent units in the county B25063 total.

### Angier tract 13121001702
Old `premium_ratio` = 2.736 (very high: professional share over a small detached share). New premium share = **0.669** (about two-thirds of owner and cash-rent units sit in Fulton's top bands).

| Site | Old bar | New bar | Delta | Changed |
|---|---:|---:|---:|---|
| Angier 13121001702 | 1.000 | 0.741 | -0.259 | yes |

The old bar was clipped at +1.00. The new bar is +0.741. **Please recheck.**

### Georgia tracts in the 200-scenario tally
50 of 52 scored GA tracts in the 200 set change. Two tracts have no reading either side (no housing / special-use GEOIDs 13089980000 and 13127990000). Every changed row is flagged below.

| GEOID | Old bar | New bar | Delta | Changed |
|---|---:|---:|---:|---|
| 13013180206 | 0.009 | 0.412 | +0.403 | yes |
| 13013180502 | -0.024 | 0.521 | +0.545 | yes |
| 13021011001 | -0.285 | -0.370 | -0.085 | yes |
| 13021013201 | -0.460 | -0.239 | +0.221 | yes |
| 13051001100 | -0.248 | -0.191 | +0.056 | yes |
| 13051004001 | 0.089 | -0.019 | -0.109 | yes |
| 13051004300 | 0.478 | 0.970 | +0.492 | yes |
| 13051010703 | 0.082 | 0.255 | +0.173 | yes |
| 13057090503 | -0.067 | 0.780 | +0.848 | yes |
| 13057090507 | 0.106 | 0.522 | +0.416 | yes |
| 13057090910 | 0.174 | 0.273 | +0.099 | yes |
| 13057091106 | 0.080 | 0.162 | +0.082 | yes |
| 13063040302 | -0.506 | -0.404 | +0.103 | yes |
| 13067030341 | 0.188 | 0.399 | +0.212 | yes |
| 13067030348 | -0.013 | -0.012 | +0.001 | yes |
| 13067030361 | 0.097 | 0.016 | -0.081 | yes |
| 13089020801 | 0.264 | 0.713 | +0.449 | yes |
| 13089021420 | 0.284 | 0.208 | -0.076 | yes |
| 13089980000 | NA | NA | — | no |
| 13101880200 | -0.024 | -0.047 | -0.023 | yes |
| 13115000204 | -0.044 | -0.196 | -0.152 | yes |
| 13115000401 | -0.026 | -0.063 | -0.037 | yes |
| 13117130307 | 0.177 | 0.046 | -0.130 | yes |
| 13117130506 | 0.063 | -0.259 | -0.322 | yes |
| 13117130601 | 0.535 | 0.115 | -0.420 | yes |
| 13121004300 | 1.000 | -0.262 | -1.262 | yes |
| 13121007400 | -0.121 | -0.858 | -0.737 | yes |
| 13121009605 | 1.000 | 0.322 | -0.678 | yes |
| 13121011417 | 0.335 | 0.079 | -0.257 | yes |
| 13127000702 | -0.286 | -0.314 | -0.028 | yes |
| 13127990000 | NA | NA | — | no |
| 13135050234 | 0.237 | 0.137 | -0.100 | yes |
| 13135050558 | -0.027 | 0.156 | +0.184 | yes |
| 13135050576 | 0.088 | -0.130 | -0.217 | yes |
| 13135050746 | -0.037 | 0.026 | +0.064 | yes |
| 13147960102 | -0.598 | -0.614 | -0.016 | yes |
| 13147960502 | -0.328 | -0.236 | +0.092 | yes |
| 13153020302 | -0.487 | -0.404 | +0.083 | yes |
| 13153020400 | -0.837 | -0.743 | +0.094 | yes |
| 13153021114 | 0.196 | 0.837 | +0.641 | yes |
| 13185010101 | -0.033 | 0.165 | +0.197 | yes |
| 13185010802 | -0.891 | -0.755 | +0.135 | yes |
| 13185011600 | -0.381 | -0.251 | +0.129 | yes |
| 13215002200 | -0.657 | -0.945 | -0.288 | yes |
| 13239960300 | -0.996 | -0.578 | +0.418 | yes |
| 13245000200 | -0.540 | -0.748 | -0.208 | yes |
| 13245001400 | -0.203 | -0.290 | -0.087 | yes |
| 13265010200 | -0.801 | -0.628 | +0.174 | yes |
| 13285960600 | -0.018 | 0.383 | +0.402 | yes |
| 13297110505 | -0.264 | 0.021 | +0.284 | yes |
| 13297110510 | 0.064 | 0.287 | +0.223 | yes |
| 13309780100 | -1.000 | -0.579 | +0.421 | yes |

### Fulton County tracts (population ≥ 300)
322 of 325 Fulton tracts change. Peer-computed bar delta: min −1.582, median −0.310, mean −0.303, max +0.926. The old mp/detached ratio often clipped urban tracts at +1; the new county-band share is usually lower in Fulton (median bar fell about 0.31). Unchanged Fulton tracts: 13121001002, 13121004800, 13121006801.

Full per-tract Fulton readings, with every changed row flagged, are in [`MATH_REVIEW_PREMIUM_FULTON.md`](./MATH_REVIEW_PREMIUM_FULTON.md). **All 322 changed Fulton readings need a modeler recheck.**

### What did not change
- Bar weights (0.60 / 0.40) and the clip-to-[−1,1] shape were not recalibrated.
- This measure is not a public RevitaScore output. Need E in the v0.4 project scorer still uses median value and median household income until a separate decision says otherwise.


## Demolition — net by tier × scarcity (Daniel, Dec 1, 2026, 7:36 AM ET, t888u option 2)

**Status: CHANGED — please recheck.** Replaces the uncalibrated 1.0 / 0.4 / 0.2 occupancy weights. This is a **BOC policy layer [NEW-METHOD]**, not a Forrester term (Urban Dynamics has no displacement/tenant-harm term). The scarcity weight is `clamp(1 − share/(2 × TARGET_MIX_tier), 0, 1)`. A tier exactly at its target gets weight 0.5. The weight reaches 0 only at 2× the target. For H, the target is 0.60, so 2× target (1.20) is unreachable; the minimum H weight is `1 − 1/(2×0.60) = 1/6 ≈ 0.167` when the tract is 100% H. That is the actual behavior; H does not go to a near-zero weight. Held for Daniel (Modeler r2; Auditor R2-2, R2-5).

Formula:
- Existing occupied homes are classed UH (AMI cap ≤ 50), H (≤ 120), or PH. **80% AMI existing homes are H, not UH.**
- `L_tier = max(0, existing_tier − new_tier)` after rent/sale re-tiering.
- Tract shares: ACS 2020–2024 **B25063** cash-rent intervals and **B25075** owner-value intervals, mapped to UH/H/PH with the project’s own HUD MFI (rent: 30% of AMI / 12; value: the mortgage-affordability ceiling at that AMI, using the county tax rate and the insurance judgment). Vacancy from **B25002**.
- `scarcity_w_tier = clamp(1 − tract_share_tier / (2 × TARGET_MIX_tier), 0, 1)`. TARGET_MIX is the v0.4 15/60/25 mix.
- Vacant existing: `scarcity_w_vacant = clamp(1 − vacancy_rate / 0.10, 0, 1)` — the 10% anchor is **JUDGMENT**.
- `L_frac = sum(L_tier × w_tier) / max(existing_count, 1)`; `EC' = EC × (1 − L_frac)`. This is a subtraction as a share of C; it is **not** diluted by new project size P.

Adaptive reuse: the numeric loss is **not** applied. The output flags `demolition treatment under adaptive reuse pending Daniel`.

Angier 13121001702 (24 occupied 80% AMI existing, 52 new PH): net H loss = 24; tract H share ≈ 0.711 so w_H ≈ 0.408; L_frac ≈ 0.408; Effect C scale 0.592 (old 1.0-weight scale was 52/76 ≈ 0.684). **Please recheck.**

## Mortgage ceilings (Decision A / t892u option 2)

Approved terms (no longer [NEW-METHOD] except insurance): Freddie Mac PMMS 30-year, pinned 7.21% as of 2026-11-25, expiry 2026-12-05; 10% down; 30-year; HUD 30% of income; county effective property tax = ACS 2020–2024 B25103_E001 / B25077_E001 (official county medians). Insurance 0.40% of sale price is **JUDGMENT [NEW-METHOD]**.

Atlanta FY2026 MFI $117,800, Fulton tax 0.879032% ($4,033 / $458,800):

| | UH ceiling (50% AMI) | H ceiling (120% AMI) |
|---|---:|---:|
| Old (20% down, 1.5% tax+ins) | $220,245 | $528,589 |
| r3 (10% down, Fulton tax + 0.40% homeowners insurance; PMI excluded) | $205,053.64 | $492,128.73 |
| us / t921u (same + PMI 0.50% of loan, estimate) | $194,877.01 | $467,704.82 |

Quitman County 13239 has no usable ACS medians and fails closed with `county tax rate needed`.

Displayed dollar ceilings are rounded **half-up to the nearest cent**. Classification uses the exact rational and is not rounded. The exact UH ceiling is $205,053.639215…; half-up is **$205,053.64**. A previous doc figure of $205,053.63 was `Frac.toDec(2)`, which truncates toward −∞. Homeowners insurance is 0.40% of sale price (judgment). PMI was excluded in r3; t921u adds PMI 0.50% of the loan per year (`PMI_RATE_ESTIMATE`, estimate (Daniel t921u/t924u); backed by the cited sources).


## Manufacturing job-count plausibility (Decision M / t889u option 2)

**[NEW-METHOD] thresholds (judgment, not a BLS rule), vs the project’s own county QCEW (Cherokee 13057 only in the pinned file):**
- Moderate flag: claimed jobs > 3× county average establishment size, or > 10% of county industry employment.
- Extreme reject (`JOB_COUNT_IMPLAUSIBLE`): > 20× average establishment, or > 50% of county industry employment.
- Cherokee 31-33 (own_code 5, CY2025): pay $67,239, emp 5,795, estabs 262 (avg size ≈ 22.1).
- Cherokee 445: pay $31,388, emp 2,734, estabs 106.
- Other counties are not filled from Cherokee. Accepted counts are labeled `jobs as stated by the project` and show the source. No count or source → `JOB_COUNT_NEEDED`.

Forrester mapping: any new business building is New Enterprise. Manufacturing is **not** mapped to Declining Industry by being manufacturing. No invented manufacturing sf/worker.

## Claims check and PROJECT / ANALOG label (t896u, 7:56 AM ET)

Every output has `run_id` (input hash + manifest hash + code ref + timestamp), an explicit `label` from intake `run_kind` (`PROJECT` or `ANALOG`, never inferred), and `figures[]` with `source`, `county`, and `estimate` on each figure. A missing field fails the run with `CLAIMS_CHECK_FAILED`. Synthetic tests and the 200-scenario tally are **ANALOG** unless a scenario explicitly marks itself a real project.

## Auditor findings — fix and test

| Finding | Fix | Test |
|---|---|---|
| B1 $0 / missing rent read as UH | `monthly_rent` must be a finite number in (0, RENT_MAX]; else `RENT_NEEDED` / `INVALID_INPUT` | B1: a $0 or missing monthly_rent on a rent project is not scorable |
| B2 missing values as 0; unbounded numbers | Require `valuation_res`, `valuation_nonres`, `abated_share` in [0,1]; AV in [$1,000, $10^10] (judgment) with a source; non-numeric is a 400, not a 500 | B2: missing valuation or abated_share, out-of-range values, and $1 assessed value fail closed |
| B3 rent covenant can replace the program | Covenant counts checked for every tenure; `ami_pct_cap` range-checked | B3: covenant tiers on a rent project must match the unit count; ami_pct_cap is range-checked |
| B4 empty program scores | 0 units and 0 uses → `EMPTY_PROGRAM` | B4: an empty program (0 units and 0 uses) is NOT_SCORABLE |
| S1 intake MFI overrides pinned | Pinned county MFI wins; intake figure is ignored and flagged; range-check only when the county is unlisted | S1: a pinned county MFI is kept; an intake override is ignored and flagged |
| S2 `as_of` 2099 / 2026-02-31 | Strict calendar check; `as_of` in [2020-01-01, now] | S2: as_of must be a real calendar date at or before now |
| S3 parcel acres vs reported | `ACREAGE_CONFLICT` when the parcel sum differs from the chosen acreage by more than `TOL_ACRES` (0.02 acres) | S3: parcel acres that disagree with the chosen acreage are ACREAGE_CONFLICT |
| S4 mixed tenure UH undercount | Rent and sale bands classified in one pass | S4: mixed tenure classifies rent and sale bands together (UH is added, not maxed) |
| S5 hardcoded paths; mapper defaults | Evidence outdir is a CLI/env argument; mapper no longer invents acreage, tenure, structure, site action, valuations, or abated_share | 200-scenario tally (tally delta documented in NOTES.md) |
| S6 freshness fails open | Missing manifest entry or `expires_on` → `DATA_VINTAGE_UNKNOWN` / `data outdated: vintage unknown` | S6: a missing manifest expiry fails closed as 'data outdated: vintage unknown' |
| S7 adaptive reuse + no pending flag | Numeric demolition not applied on adaptive reuse; flag pending Daniel; top-level `pending_methods[]` | S7: adaptive reuse flags demolition treatment pending Daniel and lists pending_methods |
| N12 data not in dist/ | `script/build.ts` copies scorer data into `dist/` | build log (exit 0) |
| Numeric FIPS as 500 | `county_fips` must be a 5-digit string; numeric FIPS is `NOT_SCORABLE` | numeric county_fips is NOT_SCORABLE, not a 500 |

## r3 labeling and claims corrections (Modeler r2 + Auditor r2 at 0de6337)

These are bug fixes and labeling. No demolition, premium-housing, or manufacturing-cutoff method was changed this pass.

**Run ID (t910u / t913u, Auditor R3-1 closed at 8c1bbe1):** official `run_id` is `<project_id>-<YYYYMMDD>-r<NN>`. That landing was two GitHub commits, `7e01f47` and `8c1bbe1`, not one. Intake `project_id` is a required slug. Hashes stay in `trace_id` / `run_trace`. The `YYYYMMDD` stamp is the America/New_York civil date (test: `2026-12-02T03:30Z` → `20261201`). The rNN counter is durable (file lock by default; `run_registry` unique `(project_id, run_date, seq)` in schema; migration generated, not applied to production). A collision fails closed and never reuses a committed pair. The 200-tally batch run ID in this pack is `ga-scorer-tally200-20261201-r03`; every saved row also has `run_id` and `trace_id`.

**Implausible-value floor (replaces the $1 cutoff):** a rent below 10% of own-county HUD FMR for the bedroom count, or of official ACS median gross rent (B25064) if FMR is missing, is `IMPLAUSIBLE_VALUE`, not UH. A sale price below 10% of official own-county ACS median home value (B25077) is the same. If neither source exists, fail closed (`IMPLAUSIBLE_FLOOR_DATA_MISSING`). The 10% share is JUDGMENT (`IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT` in `pending_methods[]`). Tested at $1.50. Fulton floor: 10% of $1,732 rent = $173.20; 10% of $458,800 value = $45,880. $0 rent stays `RENT_NEEDED`. This does not change Angier 20 / Fulton rental 33 / Cherokee mixed 36 / Cherokee commercial 60. The 200-tally picks up 64 additional `IMPLAUSIBLE_FLOOR_DATA_MISSING` reasons; scorable remains 0.

**R3-5 / R3-3 (no scoring-math change):** `PROJECT_SCORER_RUN_REGISTRY=memory` is refused in `NODE_ENV=production` (`RUN_REGISTRY_NOT_DURABLE`). The default file store at `server/services/projectScorer/var/run_registry` is not durable on Replit or redeploys; in production it fails closed unless `PROJECT_SCORER_RUN_REGISTRY_ALLOW_EPHEMERAL=1`. Every required scorer data file, including `ga_county_median_rents.json`, is listed in `input_checksums`. No DB migration was applied.

- *(Superseded by Daniel t928u, 2026-12-01: the constant is deleted and replaced by sourced RLB Q3 2026 commercial costs by county; unsourced areas get COMMERCIAL_COST_NEEDED. See NOTES.md item 8.)* `NONRES_CAP_PER_SF = 200` was a v0.2.2 placeholder. It is now listed in `pending_methods[]` as `NONRES_CAP_PER_SF_PLACEHOLDER` whenever nonresidential square footage is used, and is disclosed in the docs.
- Office QCEW uses the project's **own county**. Preferred code is NAICS **54**. If that county does not disclose 54 but does disclose supersector **1024**, 1024 is used and labeled (this is Cherokee's situation today). If neither can be derived from own-county data, the result is `OFFICE_QCEW_UNDISCLOSED`. Another county's code is never copied.
- Suppressed QCEW employment cells, and suppressed LODES jobs/resident-worker cells when they are needed for the jobs plausibility check, fail closed with `JOB_DATA_SUPPRESSED` (the disclosure code is in the detail). They are not skipped silently.
- `ga_tract_indicators.json` → `source.acs` no longer says "LODES 2023". ACS is 2020–2024; LODES fields are documented under `source.lodes` (2024).
- Mortgage parameter renamed to `HOMEOWNERS_INSURANCE_RATE_JUDGMENT`. PMI is not added. Output and docs say "PMI excluded at 10% down, pending Daniel", and `PMI_EXCLUDED_PENDING` is listed in `pending_methods[]`.
- PMMS was a pinned file in r3; it is now auto-updated server-side behind PROJECT_SCORER_ENABLED (t922u), with the pinned file as the seed.

### Held for Daniel in r3 (history; now only R2-4 is held — see the top section)

- **Demolition scaling (Modeler r2; Auditor R2-2):** scale-free L_frac, new UH not offsetting lost H, vacant units not netted, and the choice of a scale denominator.
- **Premium-housing sign / ln(MP / premium share) (Modeler r2):** and the 27 all-owner or all-renter null tracts if the fix depends on that formula.
- **Manufacturing job cutoff (Modeler r2):** 443 jobs, and the cliff at 442 to NOT_SCORABLE.
- **Auditor R2-4:** commercial/permit coverage (QCEW pinned for Cherokee 13057 only; some counties also lack BPS).
- **Auditor R2-5:** straddling-band bias in `countAtOrBelow` (tied to the held demolition / interpolation choice).

## Auditor r2 items implemented in r3 (review file sha256 `f057300db73a0d6640170fe9b0715bf216b12c4930e0fe3b21ecdd6be4d95e12`)

| ID | Fix | Test |
|---|---|---|
| R2-1 | Rent-band counts must be integers ≥ 0; sums must reconcile, same as sale counts | R2-1: 62 plus −10; R2-1: fractional counts |
| R2-3 | Renamed to `HOMEOWNERS_INSURANCE_RATE_JUDGMENT`; PMI excluded and disclosed, not added | Decision 6 ceiling + `pmi` note + `PMI_EXCLUDED_PENDING` |
| R2-6 | Positive tests: Fulton rental 33, Cherokee mixed 36, Cherokee commercial 60, Angier for-sale 20; tally rows carry `label`; typecheck log is non-empty; tally note is regenerated | those four tests + 200-scenario tally |
| R2-7 | Case-insensitive aliases; `toString`/`constructor`/`__proto__` are `UNSUPPORTED_USE_CLASS`; unique per-run `run_id`; $1 rent/price is `IMPLAUSIBLE_VALUE`; `TOL_ACRES` named and documented as an absolute 0.02-acre judgment; PMMS wording was pinned-file / manual refresh in r3 (now auto-update, t922u); assessor links counted, not hand-verified | R2-7 tests + run_id uniqueness test |

Assessor URL counts (no new curl of the 144 unverified listings): 159 counties; **9** curl-200 verified; **4** curl-403 with the official DOR URL retained (Cobb, Fulton, Gilmer, Hancock); **144** official DOR listings not in the curl sample (unverified); **2** URL null with a reason (DeKalb 13089, Paulding 13223).
