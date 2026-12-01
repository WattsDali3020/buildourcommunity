/**
 * Parameters ported from workspace revitascore_ref.py PARAMS and v03_worked_example.py.
 * Values and roles are unchanged unless a block is marked [NEW-METHOD].
 */
import { Frac } from "./fraction.ts";

export const FORMULA_VERSION = "revitascore-v0.4-project-scorer-ga";
export const EDUCATIONAL_DISCLAIMER =
  "Educational. Proposed design, not live, not an offer.";

export const KEYS = ["A", "B", "C", "D", "E"] as const;
export type NeedKey = (typeof KEYS)[number];

export const CV_MAX = new Frac("0.40");
export const MIN_POP = 300;
export const TOL_ACRES = new Frac("0.02");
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
export const TRAP_UH_SHARE = new Frac("0.30");
export const TRAP_JOBS_PER_UH = new Frac("1.0");
export const TRAP_CAP = 69;
export const WAGE_LO = new Frac("0.6");
export const WAGE_HI = new Frac("1.0");
export const UPLIFT_FULL = 10;
export const AV_RATIO = new Frac("0.40"); // O.C.G.A. § 48-5-7
export const RES_CAP_MULT = new Frac("1.25");
export const NONRES_CAP_PER_SF = 200; // PLACEHOLDER in v0.2.2; results using it are provisional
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

export const USE_CLASSES: Record<string, { cbecs: string; qcew: string }> = {
  clinic: { cbecs: "Clinic or other outpatient", qcew: "621" },
  office_admin_prof: { cbecs: "Administrative or professional", qcew: "1024" },
  restaurant: { cbecs: "Restaurant or cafeteria", qcew: "722" },
  retail_store: { cbecs: "Retail store", qcew: "44-45" },
  warehouse: { cbecs: "Warehouse", qcew: "493" },
};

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

// v0.3.1 / v0.4 weight and alignment parameters (all JUDGMENT in the worked example)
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
 * [NEW-METHOD] Decision 7 option 1 (Daniel, Dec 1, 2026, 7:02 AM ET).
 * Demolished existing homes subtract from the housing effect (C).
 *
 * v0.4 / v0.2.2 has no equivalent unit-loss term. S_REUSE["demolish_replace"] = 1
 * is a *land-reuse* credit on Effect A (obsolete acres / site action), not a
 * subtraction for homes taken down. These weights are pending review by the
 * BOC Forrester Systems Modeler. They are not calibrated.
 *
 * Occupied affordable (area HUD tiers, AMI cap <= 80) carries the heaviest loss.
 */
export const DEMOLITION_LOSS_WEIGHTS = {
  occupied_affordable: new Frac(1),
  occupied_market: new Frac("0.4"),
  vacant: new Frac("0.2"),
} as const;

export const DEMOLITION_AFFORDABLE_AMI_MAX = 80;

export const SITE_ACTIONS = Object.keys(S_REUSE);

export const GA_STATE_FIPS = "13";

/**
 * [NEW-METHOD] Decision 6 (Daniel, Dec 1, 2026, 7:02 AM ET, approved as scope).
 * For-sale units (condo, townhome, SFH) need no rent roll. Each sale-price band
 * is classified into the same UH / H / PH tiers as rentals by the monthly
 * housing cost implied by the price versus the project's own HUD MFI.
 *
 * v0.4 (revitascore_ref.py, v03_worked_example.py) and
 * RevitaScore_Methodology_v1.docx have no mortgage-affordability assumptions
 * for for-sale units. housing_cost_share reuses v0.4 RENT_SHARE_OF_INCOME
 * (HUD's 30% of income housing-cost convention). The interest rate, down
 * payment, and term follow the Freddie Mac PMMS 30-year survey convention.
 * annual_tax_and_insurance_share is a labeled judgment, not a cited millage
 * or premium survey. This object is pending Daniel's approval.
 *
 * Sources:
 * - Freddie Mac Primary Mortgage Market Survey (PMMS), 30-year Fixed-Rate
 *   Mortgage average 7.21% as of 2026-11-25.
 *   https://www.freddiemac.com/pmms (retrieved 2026-12-01).
 *   PMMS covers conventional, conforming, fully amortizing purchase loans
 *   for borrowers who put 20% down and have excellent credit
 *   (Freddie Mac PMMS FAQ / Nov 25, 2026 release).
 * - HUD 30% housing-cost convention, already PARAMS.RENT_SHARE_OF_INCOME
 *   in v0.4 (used for rental AMI ceilings: 0.30 × AMI × MFI / 12).
 */
export const MORTGAGE_AFFORDABILITY = {
  annual_interest_rate: new Frac("0.0721"),
  pmms_series: "30-year Fixed-Rate Mortgage",
  pmms_rate_date: "2026-11-25",
  pmms_source:
    "Freddie Mac Primary Mortgage Market Survey (PMMS), https://www.freddiemac.com/pmms",
  pmms_retrieved_at: "2026-12-01",
  down_payment_share: new Frac("0.20"), // PMMS 20% down convention
  term_years: 30, // PMMS 30-year FRM
  housing_cost_share: RENT_SHARE_OF_INCOME, // HUD 30% convention (v0.4)
  /**
   * JUDGMENT. Combined annual property tax + homeowners insurance as a share
   * of sale price (1.5%). Not in v0.4 or the methodology docx; not a cited
   * county millage or insurance survey. PMI is omitted because the PMMS 20%
   * down payment meets the conventional no-PMI threshold. Pending Daniel's approval.
   */
  annual_tax_and_insurance_share: new Frac("0.015"),
} as const;
