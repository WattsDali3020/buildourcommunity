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
