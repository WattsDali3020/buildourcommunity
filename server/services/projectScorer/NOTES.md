# Project scorer (feat/project-scorer-ga) — build notes

Educational. Proposed design, not live, not an offer. Not merge or deploy approval.

Official decision log: `/workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md`.

This notes file covers the r2 backlog implemented on `feat/project-scorer-ga` after the Decision 6 tip (`7e3f358` / local `29c31ed`). Evidence for this pass is in `/workspace/artifacts/builds/project_scorer_20261201_r2/` and does not overwrite the Decision 6 evidence folder.

## Tests and checks (2026-12-01, America/New_York)

- `npx tsx server/services/projectScorer/runTests.ts /workspace/artifacts/builds/project_scorer_20261201_r2`: **44 passed, 0 failed**.
- `npx tsc`: exit 0.
- `npm run build`: exit 0. `script/build.ts` now copies `server/services/projectScorer/data` into `dist/server/services/projectScorer/data` and `dist/projectScorer/data` (Auditor N12).

## Decisions implemented (cite the official log)

| Log row | Message | What landed |
|---|---|---|
| 1 | t872u | Project scorer on this branch; no merge |
| 4 | t875u | Same-county fallback, labeled, never Cherokee. ACS sentinels (including -666666666) are missing. County-figure flags say when the value is a tract aggregate. |
| 5 | t876u | Freshness flag. Missing manifest entry or `expires_on` fails closed: `data outdated: vintage unknown` (S6). |
| 6 | t877u | For-sale units by mortgage affordability; no price → `sale price needed` |
| 8 | t884u | Missing AV is `AV_MISSING` / exact text `assessed value needed`. FIPS assessor links in `ga_assessor_urls.json`: **157 of 159** counties have a URL; DeKalb `13089` and Paulding `13223` are `null` with a note (never guessed). |
| 9 | t885u | Storefront/retail, office, grocery, manufacturing mapped. Forrester age: new construction is New Enterprise; no Declining-by-industry map. Grocery QCEW **445**. CBECS 2018 Table B16 only for storefront (1700), office (625), grocery (1113). Data centers and solar: `OUT_OF_SCOPE` (reason contains "out of scope"). |
| D | t888u | Demolition is net-by-tier × scarcity, BOC policy `[NEW-METHOD]`. Replaces 1.0/0.4/0.2. Adaptive reuse does not apply the numeric loss; flags `demolition treatment under adaptive reuse pending Daniel`. 80% AMI existing homes are **H** (50–120), not UH. |
| M | t889u | Sourced manufacturing job count (`permit_filing` / `economic_development_announcement` / `company_statement`) labeled `jobs as stated by the project`, with QCEW plausibility in the project's own county. Else `JOB_COUNT_NEEDED`. Extreme → `JOB_COUNT_IMPLAUSIBLE`. |
| J | t891u | LODES **2024** (LEHD LODES8 release 8.5, vintage `20261014_0725`). Expires **2027-12-31** (vintage_end 2024-12-31 + 36 months). ACS fields unchanged. |
| A | t892u | PMMS pin 7.21% as of 2026-11-25, 10-day expiry **2026-12-05**, no live request-path fetch (`scripts/refresh_pmms.ts`). 10% down, 30-year, HUD 30%. County tax = ACS 2020–2024 B25103/B25077 official county medians. Insurance 0.40% is the only remaining mortgage `[NEW-METHOD]` (judgment). Quitman `13239` has no usable medians → `county tax rate needed`. |
| T | t893u | Multi-tract: `tracts[]` shares ~sum to 1; score the largest share; lex-smallest GEOID on a tie; disclose main/other tracts. Area-weighted split is a later follow-up (not in this pass). |
| P | t894u | Premium housing: county top value/rent band (B25075 / B25063, ACS 2020–2024). 80th-percentile cutoff is **JUDGMENT**. |
| t896u | 7:56 AM ET | Mandatory `run_id`, explicit `run_kind` `PROJECT`/`ANALOG` (never inferred), and a claims check: every figure has `source`, `county`, and `estimate`. Tally scenarios are labeled **ANALOG** unless a scenario explicitly marks itself a real project. |

## Angier (internal only; synthetic $600k / $2,000,000 AV must never appear in public copy)

Old (Decision 6, LODES 2023, 20% down, 1.5% tax+ins, 1.0/0.4/0.2 demolition): **score 21**.

New (this pass, now=2026-12-01): **score 20** (engine 20). Label `ANALOG`.

What moved:
- LODES jobs 1,228 → **2,274**; res_workers 1,992 → **2,236**; jobs_per_worker 0.616 → **1.017**. Need B changed with the jobs-per-worker percentile.
- Demolition: 24 occupied 80% AMI homes are H-tier net loss of 24 (new program is 52 PH). Tract H share is high (~0.71), so scarcity weight on H is **0.408**, `L_frac` 0.408, Effect C scale **0.592**. Old scale was `52/(52+24)` = 0.684. C is 0.148.
- $600k stays PH under the new Fulton ceilings, so the for-sale mix did not change tier.

## Mortgage ceilings (Atlanta FY2026 MFI $117,800, Fulton)

| | Down | Tax + insurance | UH ceiling | H ceiling |
|---|---:|---:|---:|---:|
| Old | 20% | 1.5% combined (judgment) | $220,245 | $528,589 |
| New | 10% | Fulton ACS tax **0.879032%** (B25103 $4,033 / B25077 $458,800) + insurance **0.40%** (judgment) = 1.279032% | **$205,053.63** | **$492,128.73** |

$300k remains H; $600k remains PH. The synthetic test prices were not changed.

## 200-scenario tally (old Decision 6 vs this pass)

A scenario can appear under more than one reason.

| | Decision 6 | r2 (this pass) | Delta |
|---|---:|---:|---:|
| n | 200 | 200 | 0 |
| scorable | 1 | **0** | −1 |
| not_scorable | 199 | **200** | +1 |
| GEOID_NOT_GEORGIA | 145 | 145 | 0 |
| SALE_PRICE_NEEDED | 30 | 30 | 0 |
| AV_MISSING | 35 | 35 | 0 |
| UNSUPPORTED_USE_CLASS | 84 | **1** (disaster_hub only) | −83 |
| OUT_OF_SCOPE | 0 | **6** (data_center 5 + solar 1) | +6 |
| JOB_COUNT_NEEDED | 0 | **14** (manufacturing, no sourced count) | +14 |
| MISSING_INPUT | (lower; mapper filled defaults) | **175** | up (S5: no invented acreage/tenure/structure/valuations/abated_share) |
| ACREAGE_CONFLICT | (hidden by mapper primary) | **28** | up (S3 + S5) |
| MULTI_TRACT | (hard fail already) | **3** | shares not provided |
| EMPTY_PROGRAM | 0 | 1 | +1 |
| EXISTING_HOMES_UNKNOWN | present | 13 | — |
| DISCREPANCY | present | 10 | — |
| RANGE | present | 1 | — |

The one previously scorable row (R5, Cherokee, score 36) now fails closed because S5 no longer invents missing valuation / abated_share / related fields. That is the intended preflight tightening, not a math change.

All 200 tally rows are ANALOG.

## [NEW-METHOD] items still flagged in `pending_methods[]`

1. `DEMOLITION_NET_TIER_SCARCITY` — Daniel approved the method (option 2); the scarcity formula and the 10% vacancy anchor are BOC policy / judgment, for Forrester Modeler recheck.
2. `MORTGAGE_INSURANCE_RATE_JUDGMENT` — 0.40% of sale price annually. No public county-level premium source was cited.
3. `JOB_COUNT_PLAUSIBILITY` — thresholds 3× / 20× average establishment size and 10% / 50% of county industry employment are judgment.

Judgment, not pending methods: premium-housing 80th-percentile cutoff; assessed-value floor $1,000 and typo ceiling $10^10; HUD MFI intake range $20,000–$500,000.

Approved and **no longer** `[NEW-METHOD]`: PMMS rate, 10% down, 30-year term, HUD 30% housing-cost share, county ACS tax rate.

## Assessor URL coverage

157 / 159 Georgia counties have a verified official URL from GA DOR Property Records Online (retrieved 2026-12-01). Null (not guessed): DeKalb 13089, Paulding 13223.

## Planned follow-up (not in this pass)

- Area-weighted multi-tract split once parcel boundaries load (Decision T, step 2).
- Manager-vs-labor shares from BLS OEWS (not invented; not wired).
- County-level homeowners insurance if a public source is found.
- Quitman 13239 tax rate if ACS medians appear in a later vintage.
