/**
 * Build a scoring record from the validated intake only.
 * There is no fixture, no default parcel, no leftover year_built, and no copied rent roll.
 */
import { Frac } from "./fraction.ts";
import {
  DEMOLITION_AFFORDABLE_AMI_MAX,
  DEMOLITION_LOSS_WEIGHTS,
  OBS_AGE_YEARS,
  OBS_IMP_LAND_MAX,
  TIER_H_MAX,
  TIER_UH_MAX,
  TOL_ACRES,
} from "./params.ts";
import type { ExistingHomesBand, ForSaleBand, ProjectIntake, SourceCitation } from "./types.ts";

export type BuiltRecord = {
  as_of: string;
  geoid: string;
  county_fips: string;
  site_action: ProjectIntake["site_action"];
  tenure: ProjectIntake["tenure"];
  structure: "1unit" | "5plus" | null;
  acres: Frac;
  acres_obsolete: Frac;
  acres_sources: SourceCitation[];
  av_pre: Frac;
  units: { UH: number; H: number; PH: number };
  total_units: number;
  cov_units: { UH: number; H: number; PH: number };
  rents: { count: number; monthly_rent: number }[];
  sale_bands: ForSaleBand[];
  covenant_tiers: { count: number; ami_pct_cap: number | null }[];
  uses: { id: string; use_class: string; sqft: number; claimed_jobs: number }[];
  valuation_res: Frac;
  valuation_nonres: Frac;
  abated_share: Frac;
  year_built: number | null;
  existing: {
    status: "known" | "none";
    count: number;
    bands: ExistingHomesBand[];
    weighted_loss: Frac;
    category_counts: { occupied_affordable: number; occupied_market: number; vacant: number };
  };
};

function chosenAcres(values: SourceCitation[]): number {
  const primary = values.find((x) => x.role === "primary");
  return (primary ?? values[0]).value;
}

function obsoleteAcres(intake: ProjectIntake, acres: number, asOfYear: number): number {
  // Sum parcel-level obsolescence using v0.2.2 rules (age >= 50, or improvement/land <= 1, or brownfield).
  // Only uses intake parcel fields; missing year_built does not invent a fixture year.
  let obs = 0;
  for (const p of intake.parcels) {
    let isObs = false;
    if (p.brownfield_listed) isObs = true;
    else if (p.year_built != null) {
      if (asOfYear - p.year_built >= OBS_AGE_YEARS) isObs = true;
      else if (
        p.land_value &&
        p.land_value > 0 &&
        p.improvement_value != null &&
        new Frac(p.improvement_value).div(p.land_value).lte(OBS_IMP_LAND_MAX)
      ) {
        isObs = true;
      }
    } else if (
      p.previously_developed &&
      p.land_value &&
      p.land_value > 0 &&
      p.improvement_value != null &&
      new Frac(p.improvement_value).div(p.land_value).lte(OBS_IMP_LAND_MAX)
    ) {
      isObs = true;
    }
    if (isObs) obs += p.acres;
  }
  // If the intake didn't itemize parcel year_built but a project-level year_built is known, apply it to all acres.
  if (obs === 0 && intake.year_built != null && asOfYear - intake.year_built >= OBS_AGE_YEARS) {
    obs = acres;
  }
  return obs;
}

function demolitionLoss(bands: ExistingHomesBand[]): BuiltRecord["existing"] {
  const category_counts = { occupied_affordable: 0, occupied_market: 0, vacant: 0 };
  for (const b of bands) {
    if (b.occupancy === "vacant") category_counts.vacant += b.count;
    else if (b.ami_pct_cap != null && b.ami_pct_cap <= DEMOLITION_AFFORDABLE_AMI_MAX) {
      category_counts.occupied_affordable += b.count;
    } else {
      category_counts.occupied_market += b.count;
    }
  }
  const weighted_loss = new Frac(0)
    .add(DEMOLITION_LOSS_WEIGHTS.occupied_affordable.mul(category_counts.occupied_affordable))
    .add(DEMOLITION_LOSS_WEIGHTS.occupied_market.mul(category_counts.occupied_market))
    .add(DEMOLITION_LOSS_WEIGHTS.vacant.mul(category_counts.vacant));
  const count = bands.reduce((s, b) => s + b.count, 0);
  return { status: "known", count, bands, weighted_loss, category_counts };
}

export function buildRecord(intake: ProjectIntake): BuiltRecord {
  const acres = chosenAcres(intake.acres_reported);
  const asOfYear = Number(intake.as_of.slice(0, 4));
  const cov = intake.covenant_tiers ?? [];
  const cov_units = { UH: 0, H: 0, PH: 0 };
  if (cov.length) {
    for (const t of cov) {
      if (t.ami_pct_cap == null) cov_units.PH += t.count;
      else if (t.ami_pct_cap <= TIER_UH_MAX) cov_units.UH += t.count;
      else if (t.ami_pct_cap <= TIER_H_MAX) cov_units.H += t.count;
      else cov_units.PH += t.count;
    }
  } else {
    cov_units.UH = intake.units.UH;
    cov_units.H = intake.units.H;
    cov_units.PH = intake.units.PH;
  }

  // Starting mix is the covenant / claimed mix. Rent-roll and sale-price re-tiering
  // happen in score.ts once the project's own HUD MFI is resolved (never a $0 sentinel,
  // never another area's MFI).
  let units = { ...cov_units };
  const rents = intake.tenure === "rent" || intake.tenure === "mixed" ? intake.rents ?? [] : [];
  const sale_bands = intake.tenure === "for_sale" || intake.tenure === "mixed" ? intake.sale_bands ?? [] : [];

  const existing =
    intake.existing_homes.status === "none"
      ? {
          status: "none" as const,
          count: 0,
          bands: [],
          weighted_loss: new Frac(0),
          category_counts: { occupied_affordable: 0, occupied_market: 0, vacant: 0 },
        }
      : demolitionLoss(intake.existing_homes.bands ?? []);

  const parcelAv = intake.parcels.reduce((s, p) => s + (p.assessed_value ?? 0), 0);
  const av = intake.assessed_value ?? parcelAv;

  return {
    as_of: intake.as_of,
    geoid: intake.tract_geoid,
    county_fips: intake.county_fips,
    site_action: intake.site_action,
    tenure: intake.tenure,
    structure: intake.structure ?? null,
    acres: new Frac(String(acres)),
    acres_obsolete: new Frac(String(obsoleteAcres(intake, acres, asOfYear))),
    acres_sources: intake.acres_reported,
    av_pre: new Frac(String(av)),
    units,
    total_units: units.UH + units.H + units.PH,
    cov_units,
    rents,
    sale_bands,
    covenant_tiers: cov.length ? cov : [
      { count: units.UH, ami_pct_cap: TIER_UH_MAX },
      { count: units.H, ami_pct_cap: 80 },
      { count: units.PH, ami_pct_cap: null },
    ].filter((t) => t.count > 0),
    uses: (intake.uses ?? []).map((u) => ({ ...u })),
    valuation_res: new Frac(String(intake.valuation_res ?? 0)),
    valuation_nonres: new Frac(String(intake.valuation_nonres ?? 0)),
    abated_share: new Frac(String(intake.abated_share ?? 0)),
    year_built: intake.year_built ?? intake.parcels.find((p) => p.year_built != null)?.year_built ?? null,
    existing,
  };
}

/** Re-tier rental units: a rent at or below a tier ceiling can only move units toward UH/H, never away (v0.2.2). */
export function applyRentRetier(
  units: { UH: number; H: number; PH: number },
  rents: { count: number; monthly_rent: number }[],
  hudMfi: number
): { UH: number; H: number; PH: number } {
  const ceilUh = RENT_SHARE(hudMfi, TIER_UH_MAX);
  const ceilH = RENT_SHARE(hudMfi, TIER_H_MAX);
  const total = units.UH + units.H + units.PH;
  let nUh = 0;
  let nLeH = 0;
  for (const b of rents) {
    if (b.monthly_rent <= ceilUh) nUh += b.count;
    if (b.monthly_rent <= ceilH) nLeH += b.count;
  }
  const uh = Math.max(units.UH, nUh);
  const uhH = Math.max(units.UH + units.H, nLeH);
  return { UH: uh, H: uhH - uh, PH: total - uhH };
}

function RENT_SHARE(mfi: number, tierPct: number): number {
  // 30% * tier * MFI / 12
  return (0.3 * (tierPct / 100) * mfi) / 12;
}

export { TOL_ACRES };
