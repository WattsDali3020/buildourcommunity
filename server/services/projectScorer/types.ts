import type { NeedKey } from "./params.ts";
import type { ClaimedFigure, ClaimsCheck, RunKind } from "./claims.ts";
export type { ClaimedFigure, ClaimsCheck, RunKind };
export type OutputLabel = RunKind | "UNSET";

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

export type JobCountSourceType = "permit_filing" | "economic_development_announcement" | "company_statement";

export type JobCountSource = {
  source_type: JobCountSourceType;
  name: string;
  url?: string;
  date: string; // ISO date
};

export type IntakeUse = {
  id: string;
  use_class: string;
  sqft: number;
  /** Required for CBECS-density classes. For manufacturing, this is the sourced project-stated count. */
  claimed_jobs?: number;
  job_count_source?: JobCountSource;
  /** Optional 3-digit manufacturing subsector (311-339) for the CBP size-class benchmark (SCB-20261201). */
  naics_subsector?: string;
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
  /** Required per provided fact (Daniel, Dec 1 8:36 AM): {value, source, date, source_type}. */
  provenance?: import("./provenance.ts").ProvenanceBlock;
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
  rents?: { count: number; monthly_rent: number; /** Optional; used only when a pinned county HUD FMR is on file. */ bedrooms?: number }[];
  /** For-sale (and the for-sale portion of mixed) unit bands. Required when tenure is for_sale or mixed and units > 0. */
  sale_bands?: ForSaleBand[];
  covenant_tiers?: { count: number; ami_pct_cap: number | null }[];
  acres_reported: SourceCitation[];
  parcels: IntakeParcel[];
  /**
   * Multi-tract sites (Decision T / t893u): list of {geoid, share} with shares summing to about 1.
   * The scorer uses the tract with the largest share (lexicographically smallest GEOID on a tie)
   * and discloses the main and other tracts. Area-weighted split is a later follow-up.
   */
  tracts?: { geoid: string; share: number }[];
  assessed_value?: number | null;
  assessed_value_status?: "known" | "missing";
  /** Assessor record or official search URL, plus tax year. Required when assessed value is supplied. */
  assessed_value_source?: { source: string; tax_year?: number; url?: string };
  year_built?: number | null;
  valuation_res?: number;
  valuation_nonres?: number;
  abated_share?: number;
  uses?: IntakeUse[];
  jobs_status?: "known" | "unknown" | "not_applicable";
  /** Cited area MFI. Required when the county is not in ga_hud_mfi.json. Never use Atlanta MFI for an unlisted county. */
  hud_mfi?: { value: number; source: string; area?: string };
  existing_homes: ExistingHomes;
  /**
   * Mandatory (t896u). 'PROJECT' for a real submitted project, 'ANALOG' for a
   * comparison or synthetic scenario. Never inferred by the scorer.
   */
  run_kind: "PROJECT" | "ANALOG";
  /**
   * Mandatory slug (t910u / t913u). Used in run_id as <project_id>-<YYYYMMDD>-r<NN>.
   * Lowercase letters, digits, and hyphens only. Never inferred.
   */
  project_id: string;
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

export type AssessorLink = {
  county_fips: string;
  county_name?: string;
  /** Official county or qPublic assessor search URL. Null when not verified; never guessed. */
  url: string | null;
  note?: string;
  source?: string;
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
  /** Every [NEW-METHOD] actually used on this run. */
  pending_methods: string[];
  /** Detail text (with citations where they exist) for each pending method emitted. */
  pending_method_details?: Record<string, string>;
  /** Run-level flags (e.g. COMMERCIAL_COST_NEEDED, Daniel t928u). Flags never invent a value. */
  flags?: string[];
  commercial_cost_message?: string;
  assessor?: AssessorLink;
  /** Set when parcels span tracts and a share list was provided. */
  tract_disclosure?: string;
  run_id: string;
  /** Hash/nonce trace; not the official run_id. */
  trace_id: string;
  label: RunKind;
  /** @deprecated same as label; kept so older readers still see a run class */
  run_label: RunKind;
  figures: ClaimedFigure[];
  claims_check: ClaimsCheck;
  run_trace?: { input_hash: string; manifest_hash: string; code_ref: string; trace_id: string };

  /** Informational only. A review flag never changes status or score (SCB-20261201). */
  review_status?: "FLAGGED_FOR_REVIEW";
  provenance?: import("./provenance.ts").ProvenanceBlock | null;
  label_forced?: string;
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
  assessor?: AssessorLink;
  pending_methods?: string[];
  tract_disclosure?: string;
  /** null when the intake was rejected before validation passed (Daniel S17): no run number allocated. */
  run_id: string | null;
  run_id_status?: string;
  /** Hash/nonce trace; not the official run_id. */
  trace_id: string;
  label: OutputLabel;
  run_label: OutputLabel;
  figures: ClaimedFigure[];
  claims_check: ClaimsCheck;
  run_trace?: { input_hash: string; manifest_hash: string; code_ref: string; trace_id: string };

  provenance?: import("./provenance.ts").ProvenanceBlock | null;
  label_forced?: string;
};

export type ScoreResult = ScoreOk | ScoreNot;

export type ScoreOptions = {
  /** Injectable calendar date (YYYY-MM-DD) for freshness checks. Defaults to today (local box date). */
  now?: string;
  /** If true, also return the uncapped engine score for tests (still never a public ROI). */
  includeEngineScore?: boolean;
  /** Test-only: append a figure with a blank source to force CLAIMS_CHECK_FAILED. */
  _testIncompleteClaim?: boolean;
  /** Postgres mode (t925u): seq allocated by the async route before scoring. */
  preallocatedRun?: { project_id: string; yyyymmdd: string; seq: number };
};
