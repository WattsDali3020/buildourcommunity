/**
 * Parameters ported from workspace revitascore_ref.py PARAMS and v03_worked_example.py.
 * Values and roles are unchanged unless a block is marked [NEW-METHOD] or a Dec 1, 2026 decision.
 * Official decision log: /workspace/artifacts/coordination/DANIEL_DECISIONS_2026-12-01.md
 */
import { Frac } from "./fraction.ts";

export const FORMULA_VERSION = "revitascore-v0.4-project-scorer-ga";
export const EDUCATIONAL_DISCLAIMER =
  "Educational. Proposed design, not live, not an offer.";

export const KEYS = ["A", "B", "C", "D", "E"] as const;
export type NeedKey = (typeof KEYS)[number];

export const CV_MAX = new Frac("0.40");
export const MIN_POP = 300;
/**
 * Absolute acreage tolerance for parcel-sum vs chosen reported acres (S3).
 * JUDGMENT. Georgia parcel records commonly report to the hundredth of an acre
 * (0.01 ac ≈ 436 sq ft). 0.02 acres (≈ 871 sq ft) allows a one-hundredth rounding
 * difference on each side of a comparison, or a small GIS/survey mismatch.
 * It is deliberately an absolute tolerance, not a percentage: a 0.05-acre gap
 * on a 100-acre site is still ACREAGE_CONFLICT.
 */
export const TOL_ACRES = new Frac("0.02");
/**
 * Relative disagreement among competing acreage citations when no single
 * primary source is marked. Distinct from TOL_ACRES (absolute). Value 0.02 = 2%.
 */
export const TOL_ACREAGE_RELATIVE = new Frac("0.02");
export const TOL_SQFT = new Frac("0.05");
export const TOL_VALUE = new Frac("0.05");
export const TOL_SHARE = new Frac("0.005");

export const JOBS_PER_ACRE = 20;
export const ABSORB_CAP = new Frac("0.5");
export const JR_RICH = new Frac("1.25");
export const TARGET_MIX = { UH: new Frac("0.15"), H: new Frac("0.60"), PH: new Frac("0.25") };
export const NO_HOUSING_C = new Frac("0.7");
export const TIER_UH_MAX = 50;
export const TIER_H_MAX = 120;
export const RENT_SHARE_OF_INCOME = new Frac("0.30");
export const RENT_MAX = 100000;
/**
 * JUDGMENT share for the implausible-value floor (Auditor follow-up to R2-7).
 * A rent below 10% of the county's own HUD FMR for that bedroom count, or of
 * the official ACS median gross rent (B25064) if FMR is missing, is treated as
 * a typo, not UH. A sale price below 10% of the official own-county ACS median
 * home value (B25077) is treated the same. If neither source exists, fail
 * closed. Flagged in pending_methods as IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT.
 * $0 / missing rent stays RENT_NEEDED (B1).
 */
export const IMPLAUSIBLE_VALUE_FLOOR_SHARE = 0.10;
export const TRAP_UH_SHARE = new Frac("0.30");
export const TRAP_JOBS_PER_UH = new Frac("1.0");
export const TRAP_CAP = 69;
export const WAGE_LO = new Frac("0.6");
export const WAGE_HI = new Frac("1.0");
export const UPLIFT_FULL = 10;
export const AV_RATIO = new Frac("0.40"); // O.C.G.A. § 48-5-7
export const RES_CAP_MULT = new Frac("1.25");
/*
 * DELETED (Daniel t928u, 2026-12-01): the v0.2.2 $200/sf nonresidential cap placeholder.
 * Replaced by sourced, area-keyed commercial construction cost (data/us/us_commercial_cost.csv,
 * RLB North America Quarterly Construction Cost Report Q3 2026, p.10). No default, national or
 * neighboring-area value exists; an unsourced area gets COMMERCIAL_COST_NEEDED and no commercial
 * capital component is scored.
 */
/**
 * Use class -> RLB cost category (JUDGMENT mapping, pending Daniel/Modeler review).
 * null = RLB has no labeled category for this use -> COMMERCIAL_COST_NEEDED.
 */
export const COMMERCIAL_COST_CATEGORY: Record<string, string | null> = Object.assign(Object.create(null), {
  retail_store: "retail_strip",
  grocery: "retail_strip",
  restaurant: "retail_strip",
  office_admin_prof: "office_secondary",
  clinic: null,
  warehouse: null,
  manufacturing: null,
});
/** JUDGMENT: the cap uses the HIGH end of RLB's published range (a cap should not undercut a plausible cost). */
export const COMMERCIAL_COST_POINT: "high_usd_per_sf" = "high_usd_per_sf";
export const COMMERCIAL_COST_NEEDED_MESSAGE = "commercial cost needed";
export const S_REUSE: Record<string, Frac> = {
  adaptive_reuse: new Frac(1),
  demolish_replace: new Frac(1),
  infill_prev_developed: new Frac("0.5"),
  greenfield: new Frac(0),
};
export const A_MIX: [Frac, Frac] = [new Frac("0.6"), new Frac("0.4")];
export const E_MIX: [Frac, Frac] = [new Frac("0.5"), new Frac("0.5")];
export const OBS_IMP_LAND_MAX = new Frac("1.0");
export const OBS_AGE_YEARS = 50;
export const RANGE_LIMITS = { acres: 1000, units: 5000, sqft: 5_000_000, jobs: 100_000, value: 10 ** 10 };

/** JUDGMENT. Reject $1-type assessed values; not a statutory floor. */
export const ASSESSED_VALUE_MIN = 1000;
/** JUDGMENT. Typo ceiling, same order as RANGE_LIMITS.value (1e10). */
export const ASSESSED_VALUE_MAX = RANGE_LIMITS.value;

/** JUDGMENT. Acceptable cited HUD MFI range (annual dollars) for an unlisted county. */
export const HUD_MFI_MIN = 20_000;
export const HUD_MFI_MAX = 500_000;

/** Earliest as_of accepted (start of the pinned ACS 5-year period). */
export const AS_OF_MIN = "2020-01-01";

/**
 * Census ACS special/missing sentinels. Any estimate at or below -222222222 is
 * treated as missing so Decision 4 same-county fallback applies, and the value
 * is skipped in percentile ranks. Documented specials include -666666666,
 * -222222222, -333333333, -555555555, -888888888, -999999999.
 */
export const ACS_SENTINEL_THRESHOLD = -222222222;
export function isAcsMissing(v: number | null | undefined): boolean {
  return v == null || Number.isNaN(v) || v <= ACS_SENTINEL_THRESHOLD;
}

export type UseClassSpec = {
  cbecs: string;
  /** Preferred own-county QCEW industry / supersector code. */
  qcew: string;
  /** Own-county fallback used only when `qcew` is not disclosed in that county (office: 54 → 1024). */
  qcew_fallback?: string;
  needs_cbecs_density: boolean;
};

export const USE_CLASSES: Record<string, UseClassSpec> = Object.assign(Object.create(null), {
  clinic: { cbecs: "Clinic or other outpatient", qcew: "621", needs_cbecs_density: true },
  // Preferred office code is NAICS 54. Supersector 1024 is an own-county fallback only
  // when 54 is undisclosed in that same county (Cherokee today). Never copy another county's code.
  office_admin_prof: { cbecs: "Administrative or professional", qcew: "54", qcew_fallback: "1024", needs_cbecs_density: true },
  restaurant: { cbecs: "Restaurant or cafeteria", qcew: "722", needs_cbecs_density: true },
  retail_store: { cbecs: "Retail store", qcew: "44-45", needs_cbecs_density: true },
  warehouse: { cbecs: "Warehouse", qcew: "493", needs_cbecs_density: true },
  grocery: { cbecs: "Grocery store or food market", qcew: "445", needs_cbecs_density: true },
  // Manufacturing has no CBECS row. Jobs come from a sourced project count (Decision M).
  manufacturing: { cbecs: "Manufacturing (no CBECS row)", qcew: "31-33", needs_cbecs_density: false },
});

export const ACS_INDS = [
  "pre1970",
  "othervac",
  "commute45",
  "rentburden",
  "crowd",
  "mp",
  "poverty",
  "medval",
  "medhh",
] as const;
export type AcsInd = (typeof ACS_INDS)[number];

export const COMP: Record<NeedKey, readonly string[]> = {
  A: ["pre1970", "othervac"],
  B: ["commute45", "jobs_per_worker"],
  C: ["rentburden", "crowd"],
  D: ["mp", "poverty"],
  E: ["medval", "medhh"],
};

export const W_MIN = new Frac(10);
export const W_MAX = new Frac(40);
export const C_GAIN = new Frac(1, 3);
export const UH_BAND: [Frac, Frac] = [new Frac(50), new Frac(70)];
export const SHARE_BAND: [Frac, Frac] = [new Frac(3, 20), new Frac(3, 10)];
export const JOBS_BAND: [Frac, Frac] = [new Frac(1), new Frac(2)];
export const PREVIEW_CAP = 69;
export const LOCK_AMI = new Frac(70);
export const UNLOCK_BAND: [Frac, Frac] = [new Frac(70), new Frac(75)];
export const MIN_HISTORY_YEARS = 3;
export const NG2_ON = true;
export const ALIGN_ON = true;
export const DELTA_E = new Frac(1, 10);
export const MARGIN_M = new Frac(1, 10);
export const NEED_FLOOR = new Frac(1, 2);
export const ALIGN_CAP = new Frac(69);

/**
 * [NEW-METHOD] Decision D (Daniel, Dec 1, 2026, 7:36 AM ET, t888u option 2).
 * Replaces the uncalibrated 1.0 / 0.4 / 0.2 occupancy weights.
 *
 * Net loss per affordability tier, weighted by local scarcity (MR2 Q1 option 2, Daniel t915u):
 *   L_t = max(0, existing_t − new_t)                       // same-tier netting
 *   L_vacant = max(0, vacant − new units left after same-tier netting)   // vacant units netted (MR2 2(c))
 *   f_t = min(1, L_t / S_t)   // S_t = the tract's own ACS stock in tier t (interpolated at the MFI ceilings)
 *   scarcity_w_t = clamp(1 − tract_share_t / (2 × TARGET_MIX_t), 0, 1)
 *   L_frac = min(1, sum_t scarcity_w_t × f_t)
 *   EC' = EC × (1 − L_frac)   // subtracted as a share of C; not diluted by new project size P
 *   Null or zero S_t for a tier that loses homes fails closed (DEMOLITION_TIER_STOCK_MISSING).
 *
 * Tract shares use ACS 2020–2024 B25063 (cash rent) and B25075 (owner value)
 * mapped to UH/H/PH with the project's own HUD MFI (rent: 30% of AMI / 12;
 * value: the mortgage-affordability ceiling at that AMI). Vacant existing
 * units use overall vacancy (B25002) with
 *   scarcity_w_vacant = clamp(1 − vacancy_rate / 0.10, 0, 1).  [JUDGMENT 10% anchor]
 *
 * This is a BOC policy layer, not a Forrester term (Urban Dynamics has no
 * displacement/tenant-harm term). scarcity_w = clamp(1 − share/(2×TARGET), 0, 1):
 * a tier at its target gets weight 0.5; weight reaches 0 only at 2× target.
 * H cannot go below 1 − 1/(2×0.60) = 1/6 ≈ 0.167, because a tract cannot be
 * more than 100% H and 2× the H target (1.20) is unreachable. That floor is
 * policy; held for Daniel (Auditor R2-2 / R2-5, Modeler r2 demolition).
 *
 * Adaptive reuse: the numeric loss is not applied; the output flags
 * "demolition treatment under adaptive reuse pending Daniel."
 */
export const DEMOLITION_METHOD = {
  id: "DEMOLITION_NET_TIER_SCARCITY",
  method: "NEW-METHOD",
  policy: "BOC policy (not Forrester)",
  decision: "DANIEL_DECISIONS_2026-12-01.md row D, t888u option 2",
  vacant_vacancy_anchor: new Frac("0.10"), // JUDGMENT
  /**
   * Daniel, Dec 1 2026 8:37 AM ET (Forrester MR2 Q1, option 2): scale the penalty by homes lost
   * divided by the tract's own ACS housing stock in that tier. Zero stock in a tier that loses
   * homes fails closed (DEMOLITION_TIER_STOCK_MISSING); no value is made up.
   */
  scale_rule: "MR2 Q1 option 2 (Daniel, 2026-12-01 8:37 AM ET): L_frac = min(1, sum_t w_t * min(1, L_t / S_t)), S_t = tract ACS stock in tier t",
  band_rule: "uniform interpolation inside each ACS interval; open-ended top interval never counted below a ceiling (Modeler MR2 2(d))",
  vacant_netting: "vacant units lost are netted against new units left over after same-tier netting (Modeler MR2 2(c)); JUDGMENT that any new home offsets a vacant one",
  cross_tier_netting: "PENDING: new UH units do not offset lost H units (Modeler MR2 2(b) is a separate item, not part of option 2)",
} as const;

/** Occupied units at or below this AMI cap are the "affordable" existing-homes class for labels. */
export const DEMOLITION_AFFORDABLE_AMI_MAX = 80;

/** @deprecated Replaced by Decision D net-by-tier scarcity. Kept only so a leftover import fails loudly if reused. */
export const DEMOLITION_LOSS_WEIGHTS = null;

export const SITE_ACTIONS = Object.keys(S_REUSE);

export const GA_STATE_FIPS = "13";

/**
 * Decision A / t892u option 2 (Daniel, Dec 1, 2026, 7:39 AM ET).
 * Approved mortgage terms (no longer [NEW-METHOD] except the insurance line):
 *   - Rate: Freddie Mac PMMS 30-year. Seed data/pmms_rate.json (7.21% as of 2026-11-25, expires
 *     2026-12-05); auto-updated server-side at startup and weekly from Freddie Mac's PMMS_history.csv
 *     when PROJECT_SCORER_ENABLED=1 (pmmsLive.ts, Daniel t922u). Never fetched on the request path.
 *   - 10% down, 30-year term
 *   - 30% of income on housing (HUD convention; v0.4 RENT_SHARE_OF_INCOME)
 *   - County effective property tax = ACS B25103 median real estate taxes / B25077 median value
 *     (e.g. Fulton $4,033 / $458,800 = 0.879032%). DECISION: Daniel t923u, 2026-12-01 — keep this
 *     ACS effective rate (not pending). No 1.5% default. Missing county rate → "county tax rate needed".
 * Insurance remains a separate JUDGMENT line (no public county-level source on file).
 */
/** Daniel t923u (2026-12-01): keep the ACS effective property-tax rate (median taxes / median value). Decision, not pending. */
export const PROPERTY_TAX_METHOD_DECISION =
  "ACS 2020-2024 effective property-tax rate = B25103 median real estate taxes / B25077 median owner-occupied value, own county (e.g. Fulton 0.879032%). Decision: Daniel t923u, 2026-12-01.";
export const MORTGAGE_DOWN_PAYMENT_SHARE = new Frac("0.10");
export const MORTGAGE_TERM_YEARS = 30;
/**
 * JUDGMENT. Annual homeowners insurance as a share of sale price (0.40%).
 * This is homeowners insurance, not PMI / mortgage insurance.
 * No public county-level premium survey was on disk or cited for this pass.
 * [NEW-METHOD] remains on this insurance line.
 */
export const HOMEOWNERS_INSURANCE_RATE_JUDGMENT = new Frac("0.004");
export const HOMEOWNERS_INSURANCE_NOTE =
  "JUDGMENT. Annual homeowners insurance of 0.40% of sale price. No public county-level source was cited. This is homeowners insurance, not PMI.";
/**
 * PMI at 10% down (Daniel t921u, 2026-12-01 9:18 AM ET; label kept by Daniel t924u, 9:43 AM ET):
 * 0.5% of the LOAN amount per year, monthly PMI = 0.005 x loan / 12, loan = 90% of the sale price.
 * Label: "estimate (Daniel t921u/t924u); backed by the cited sources" (PMI_CITATIONS).
 */
export const PMI_RATE_ESTIMATE = new Frac("0.005");
export const PMI_LABEL = "estimate (Daniel t921u/t924u); backed by the cited sources";
/** Public sources backing PMI_RATE_ESTIMATE (Daniel t924u). Both retrieved 2026-12-01. */
export const PMI_CITATIONS = [
  {
    id: "ARCH_MI_MCUS-B0283B",
    title: "Arch MI Borrower-Paid Monthly FICO rate card MCUS-B0283B",
    url: "https://mortgage.archgroup.com/wp-content/uploads/sites/4/MCUS-B0283B-AMI-BP-Monthly-FICO-Rate-Card.pdf",
    effective: "2026-02-09",
    retrieved: "2026-12-01",
    evidence_file: "/workspace/artifacts/builds/project_scorer_us_20261201/raw/arch_mi_MCUS-B0283B.pdf",
    sha256: "6798f9389354c6a3d348409e92eaefb25b1be9efd090e85a2402776872e5815d",
    figure: "85.01-90% LTV, 25% coverage: 0.46%/yr (FICO 720-739), 0.55%/yr (FICO 700-719)",
  },
  {
    id: "FREDDIE_MAC_BREAKING_DOWN_PMI",
    title: "Freddie Mac, Breaking down PMI",
    url: "https://myhome.freddiemac.com/buying/breaking-down-pmi",
    retrieved: "2026-12-01",
    figure: "$30-$70 per month per $100,000 borrowed (about 0.36%-0.84% of the loan per year)",
  },
] as const;
export const PMI_RATE_NOTE =
  `${PMI_LABEL}. PMI = 0.50% of the loan per year (loan = 90% of price), monthly = 0.005 x loan / 12. Sources: ` +
  PMI_CITATIONS.map((c) => `${c.title} (${c.url}${"effective" in c ? `, effective ${c.effective}` : ""}, retrieved ${c.retrieved}): ${c.figure}`).join("; ") +
  ".";

/**
 * [NEW-METHOD] Decision M (t889u option 2). Plausibility vs the project's own
 * county QCEW (never another county). Thresholds are judgment, not a BLS rule.
 */
export const JOB_COUNT_PLAUSIBILITY = {
  method: "NEW-METHOD",
  moderate_vs_avg_establishment: 3,
  extreme_vs_avg_establishment: 20,
  moderate_vs_county_industry_emp: new Frac("0.10"),
  extreme_vs_county_industry_emp: new Frac("0.50"),
  source_types: ["permit_filing", "economic_development_announcement", "company_statement"] as const,
};

export const USE_CLASS_ALIASES: Record<string, string> = Object.assign(Object.create(null), {
  storefront: "retail_store",
  retail: "retail_store",
  office: "office_admin_prof",
});

/** Decision 9: not scored, and not UNSUPPORTED_USE_CLASS. Reason text contains "out of scope". */
export const OUT_OF_SCOPE_USE_CLASSES: Record<string, string> = Object.assign(Object.create(null), {
  data_center: "data centers are out of scope",
  solar: "solar is out of scope",
});

function normUseKey(useClass: string): string {
  return String(useClass).trim().toLowerCase();
}

export function resolveUseClass(useClass: string): string {
  const k = normUseKey(useClass);
  if (Object.hasOwn(USE_CLASS_ALIASES, k)) return USE_CLASS_ALIASES[k];
  if (Object.hasOwn(USE_CLASSES, k)) return k;
  return k;
}

export function isOutOfScopeUseClass(useClass: string): boolean {
  const k = normUseKey(useClass);
  const r = resolveUseClass(useClass);
  return Object.hasOwn(OUT_OF_SCOPE_USE_CLASSES, k) || Object.hasOwn(OUT_OF_SCOPE_USE_CLASSES, r);
}

export function useClassSpec(useClass: string): UseClassSpec | undefined {
  const r = resolveUseClass(useClass);
  return Object.hasOwn(USE_CLASSES, r) ? USE_CLASSES[r] : undefined;
}

export function outOfScopeMessage(useClass: string): string | undefined {
  const k = normUseKey(useClass);
  const r = resolveUseClass(useClass);
  if (Object.hasOwn(OUT_OF_SCOPE_USE_CLASSES, k)) return OUT_OF_SCOPE_USE_CLASSES[k];
  if (Object.hasOwn(OUT_OF_SCOPE_USE_CLASSES, r)) return OUT_OF_SCOPE_USE_CLASSES[r];
  return undefined;
}

/**
 * Decision 9 (t885u option 1) as corrected by the Forrester Modeler.
 * Forrester classifies enterprise by AGE, not industry: any new business
 * building is New Enterprise. Do not map manufacturing (or any class) to
 * Declining by industry. Grocery uses QCEW 445. Storefront/office/grocery
 * density may use only cited CBECS 2018 Table B16 factors. Manufacturing
 * has no CBECS row — no invented sf/worker.
 */
export const USE_CLASS_FACTORS = {
  retail_store: {
    aliases: ["storefront", "retail"],
    cbecs: "Retail store",
    sf_per_worker: 1700,
    sf_source: "EIA CBECS 2018 Table B16, median square feet per worker (Retail store = 1700), already in cbecs_sf_per_worker.json",
    qcew: "44-45",
    qcew_source: "BLS QCEW CY2025 average annual pay, pinned Cherokee slice only",
    forrester_age: "New Enterprise when the project is new construction; reuse keeps the existing stock (S_REUSE). Not mapped to Mature or Declining by industry.",
  },
  office_admin_prof: {
    aliases: ["office"],
    cbecs: "Administrative or professional",
    sf_per_worker: 625,
    sf_source: "EIA CBECS 2018 Table B16 (Administrative or professional = 625), already in cbecs_sf_per_worker.json",
    qcew: "54",
    qcew_fallback: "1024",
    qcew_source: "BLS QCEW CY2025, project's own county. Prefer NAICS 54 when that county discloses it; if 54 is undisclosed in the same county, use own-county supersector 1024 and label the fallback. If neither is disclosed, fail closed (OFFICE_QCEW_UNDISCLOSED). Never apply another county's code.",
    forrester_age: "New Enterprise when the project is new construction; reuse keeps the existing stock (S_REUSE).",
  },
  grocery: {
    aliases: ["grocery"],
    cbecs: "Grocery store or food market",
    sf_per_worker: 1113,
    sf_source: "EIA CBECS 2018 Table B16, median square feet per worker (Grocery store or food market = 1113), already in cbecs_sf_per_worker.json",
    qcew: "445",
    qcew_source: "BLS QCEW CY2025 NAICS 445 (food and beverage retailers), pinned Cherokee 13057 only. Not 44-45.",
    forrester_age: "New Enterprise when the project is new construction; reuse keeps the existing stock (S_REUSE).",
  },
  manufacturing: {
    aliases: ["manufacturing"],
    cbecs: null,
    sf_per_worker: null,
    sf_source: "CBECS has no manufacturing row. No invented sf/worker is used. Jobs come from a sourced project count (Decision M).",
    qcew: "31-33",
    qcew_source: "BLS QCEW CY2025, Cherokee 13057 only, pay $67,239, emp 5,795, estabs 262. Other counties are not filled from Cherokee.",
    forrester_age: "New Enterprise when the project is new construction. Not mapped to Declining Industry by being manufacturing.",
  },
} as const;

export function sfPerWorkerForUse(useClass: string, cbecs: Record<string, number>): number | null {
  const resolved = resolveUseClass(useClass);
  const spec = USE_CLASSES[resolved];
  if (!spec) return null;
  if (!spec.needs_cbecs_density) return null;
  const factor = (USE_CLASS_FACTORS as Record<string, { sf_per_worker?: number | null }>)[resolved];
  if (factor?.sf_per_worker != null) return factor.sf_per_worker;
  const v = cbecs[spec.cbecs];
  return v == null ? null : v;
}

/** Methods that must appear in the top-level pending_methods[] when they are in use. */
export const PENDING_METHOD_IDS = {
  DEMOLITION_NET_TIER_SCARCITY: "DEMOLITION_NET_TIER_SCARCITY",
  HOMEOWNERS_INSURANCE_RATE_JUDGMENT: "HOMEOWNERS_INSURANCE_RATE_JUDGMENT",
  /** PMI 0.50% of loan per year at 10% down (Daniel t921u/t924u): estimate, backed by PMI_CITATIONS. Replaces PMI_EXCLUDED_PENDING. */
  PMI_RATE_ESTIMATE: "PMI_RATE_ESTIMATE",
  /** @deprecated replaced by JOB_COUNT_SIZE_CLASS_REVIEW (SCB-20261201); never emitted now. */
  JOB_COUNT_PLAUSIBILITY: "JOB_COUNT_PLAUSIBILITY",
  JOB_COUNT_SIZE_CLASS_REVIEW: "JOB_COUNT_SIZE_CLASS_REVIEW",
  /** t928u: use-class -> RLB category mapping and the high-end point are JUDGMENT (the costs themselves are sourced). */
  COMMERCIAL_COST_MAPPING_JUDGMENT: "COMMERCIAL_COST_MAPPING_JUDGMENT",
  IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT: "IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT",
  /** Non-GA projects rank Needs within their own state's tracts (GA ranks within GA, unchanged). JUDGMENT pending Daniel. */
  RANK_UNIVERSE_OWN_STATE: "RANK_UNIVERSE_OWN_STATE",
  /** Demolition: new UH homes do not offset lost H homes (Modeler MR2 2(b)); kept pending. */
  DEMOLITION_CROSS_TIER_NETTING_PENDING: "DEMOLITION_CROSS_TIER_NETTING_PENDING",
} as const;

/** Detail emitted with each pending method id (pending_method_details in the output). */
export const PENDING_METHOD_DETAILS: Partial<Record<string, string>> = {
  COMMERCIAL_COST_MAPPING_JUDGMENT:
    "Commercial construction cost is sourced (RLB North America Quarterly Construction Cost Report Q3 2026, p.10, https://www.rlb.com/wp-content/uploads/sites/4/2026/09/Q3-2026-QCR.pdf, accessed 2026-12-01), county containing the named city only. JUDGMENT: use class -> category (retail/grocery/restaurant -> retail strip; office -> office secondary; clinic/warehouse/manufacturing -> none) and the high end of the range as the cap point.",
  PMI_RATE_ESTIMATE: PMI_RATE_NOTE,
  HOMEOWNERS_INSURANCE_RATE_JUDGMENT: HOMEOWNERS_INSURANCE_NOTE,
};

/**
 * SCB-20261201 (Forrester Systems Modeler spec, Daniel t914u): job size-class benchmark from
 * Census CBP 2023. Flags only; never rejects and never changes status or score.
 */
/** Daniel t920u 2026-12-01: 25% of the county's CBP 2023 employment in that industry (decision, no longer pending). */
export const JOB_SHARE_FLAG_THRESHOLD = 0.25;

export const JOB_SIZE_CLASS = {
  spec: "SCB-20261201",
  cbp_vintage: "CBP 2023",
  county_source_url: "https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip",
  county_sha256: "e9539e96ceb91608ad44ab1cfc651d7c1ff9b88bddfe7a8ff64134ccde6e9603",
  state_source_url: "https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip",
  state_sha256: "9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede",
  noise_margin: 0.05,
  /** INDUSTRY_EMP_SHARE_SOFT fires when the claim is strictly above this share of the county's CBP 2023
   *  employment in that industry. Daniel t920u 2026-12-01 (was Modeler [Judgment]). Flag only. */
  share_soft: JOB_SHARE_FLAG_THRESHOLD,
  share_soft_source: "Daniel t920u 2026-12-01 (Modeler SCB-20261201 rule 4: J > 25% of county CBP 2023 industry employment)",
  label_flagged: "jobs as stated by the project — pending modeler review",
  label_plain: "jobs as stated by the project",
} as const;
