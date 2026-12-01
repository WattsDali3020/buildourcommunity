import type { NeedKey } from "./params.ts";

export type SourceCitation = {
  value: number;
  source: string;
  retrieved_at?: string;
  /** When several values conflict, exactly one may be marked primary with a citation. */
  role?: "primary" | "alternate";
};

export type ExistingHomesBand = {
  count: number;
  occupancy: "occupied" | "vacant";
  /** AMI cap of the band using the area's own HUD income tiers (e.g. 50, 80, or null for market/unrestricted). */
  ami_pct_cap: number | null;
};

export type ExistingHomes = {
  /** "unknown" is fail-closed when the housing score needs a demolition account. "none" means documented zero existing homes. */
  status: "known" | "unknown" | "none";
  counts_reported?: SourceCitation[];
  bands?: ExistingHomesBand[];
};

export type IntakeParcel = {
  parcel_id: string;
  acres: number;
  tract_geoid: string;
  assessed_value?: number | null;
  year_built?: number | null;
  land_value?: number | null;
  improvement_value?: number | null;
  previously_developed?: boolean;
  brownfield_listed?: boolean;
};

export type IntakeUse = {
  id: string;
  use_class: string;
  sqft: number;
  claimed_jobs: number;
};

export type UnitMix = { UH: number; H: number; PH: number };

export type ForSaleBand = {
  count: number;
  /** Expected sale price of each unit in this band (USD). Required; never guessed. */
  sale_price: number;
  /** Product type is informational; it does not change the mortgage formula. */
  product?: "condo" | "townhome" | "sfh" | "other";
};

export type ProjectIntake = {
  as_of: string; // ISO date
  tract_geoid: string;
  county_fips: string; // 5-digit, required; lookup is by FIPS only, never by name
  county_name?: string; // display only; never used to choose data
  address?: string;
  project_type?: string;
  site_action: "adaptive_reuse" | "demolish_replace" | "infill_prev_developed" | "greenfield";
  tenure: "rent" | "for_sale" | "mixed";
  structure?: "1unit" | "5plus";
  units: UnitMix;
  rents?: { count: number; monthly_rent: number }[];
  /** For-sale (and the for-sale portion of mixed) unit bands. Required when tenure is for_sale or mixed and units > 0. */
  sale_bands?: ForSaleBand[];
  covenant_tiers?: { count: number; ami_pct_cap: number | null }[];
  acres_reported: SourceCitation[];
  parcels: IntakeParcel[];
  assessed_value?: number | null;
  assessed_value_status?: "known" | "missing";
  year_built?: number | null;
  valuation_res?: number;
  valuation_nonres?: number;
  abated_share?: number;
  uses?: IntakeUse[];
  jobs_status?: "known" | "unknown" | "not_applicable";
  /** Cited area MFI. Required when the county is not in ga_hud_mfi.json. Never use Atlanta MFI for an unlisted county. */
  hud_mfi?: { value: number; source: string; area?: string };
  existing_homes: ExistingHomes;
  budget?: number; // accepted on intake but not used as a return or token figure; ignored by the scorer
};

export type IndicatorFlag = {
  field: string;
  used: "tract figure" | "county figure used";
  reason?: "missing" | "high MOE" | "cv_undefined_zero_estimate_used";
  county_fips?: string;
  tract_cv?: string;
  detail?: string;
};

export type NotScorableReason = {
  code: string;
  detail: string;
};

export type ScoreOk = {
  status: "OK";
  formula_version: string;
  disclaimer: string;
  current: boolean;
  data_outdated: string[];
  data_outdated_label?: string;
  tract_geoid: string;
  county_fips: string;
  as_of: string;
  scored_at?: string;
  score: number; // preview cap 69 applies to unsigned intake (NG1)
  score_engine?: number; // analysis-only, may exceed 69; not for public copy
  aligned: string;
  needs: Record<NeedKey, string>;
  effects: Record<NeedKey, string>;
  weights: Record<NeedKey, string>;
  indicator_flags: IndicatorFlag[];
  demolition?: Record<string, unknown>;
  notes: Record<string, unknown>;
  run_label: "PROJECT";
};

export type ScoreNot = {
  status: "NOT_SCORABLE";
  formula_version: string;
  disclaimer: string;
  current: boolean;
  data_outdated: string[];
  data_outdated_label?: string;
  reasons: NotScorableReason[];
  tract_geoid?: string;
  county_fips?: string;
  indicator_flags?: IndicatorFlag[];
  run_label: "PROJECT";
};

export type ScoreResult = ScoreOk | ScoreNot;

export type ScoreOptions = {
  /** Injectable calendar date (YYYY-MM-DD) for freshness checks. Defaults to today (local box date). */
  now?: string;
  /** If true, also return the uncapped engine score for tests (still never a public ROI). */
  includeEngineScore?: boolean;
};
