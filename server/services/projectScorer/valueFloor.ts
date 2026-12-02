/**
 * Implausible-value floor (Auditor follow-up to R2-7 / R3-2 item 3).
 *
 * A rent or sale price below 10% of the project's own-county comparable is
 * treated as a typo, not UH. The 10% share is JUDGMENT and is flagged
 * IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT in pending_methods whenever the floor is
 * applied.
 *
 * Rent basis, in order:
 *   1. County HUD FMR for the band's bedroom count, when a pinned FMR file
 *      and a bedroom count are both present (no FMR file is committed yet).
 *   2. Official ACS county median gross rent (B25064, ga_county_median_rents.json).
 *   3. If neither is available, fail closed (IMPLAUSIBLE_FLOOR_DATA_MISSING).
 *      Another county's figure is never copied.
 *
 * Sale basis: official ACS county median owner-occupied value (B25077), already
 * stored on ga_county_tax_rates.json. The tract-weighted county-indicator
 * medval is not used. If the official median is missing (e.g. Quitman 13239),
 * fail closed.
 *
 * $0 / missing rent stays RENT_NEEDED (B1).
 */
import { countyHudFmr, countyMedianGrossRent, countyTaxRate } from "./loadData.ts";
import { IMPLAUSIBLE_VALUE_FLOOR_SHARE } from "./params.ts";

export type ValueFloorOk = {
  ok: true;
  kind: "rent" | "sale";
  basis: number;
  source: "hud_fmr" | "acs_median_gross_rent" | "acs_median_home_value";
  share: number;
};

export type ValueFloorMissing = {
  ok: false;
  kind: "rent" | "sale";
  detail: string;
};

export type ValueFloor = ValueFloorOk | ValueFloorMissing;

/** true if value is strictly below share * basis (10% judgment). */
export function isBelowValueFloor(value: number, basis: number, share = IMPLAUSIBLE_VALUE_FLOOR_SHARE): boolean {
  return value * 10 < basis * (share * 10);
}

export function rentValueFloor(countyFips: string, bedrooms?: number | null): ValueFloor {
  const fmr = bedrooms != null && Number.isFinite(bedrooms) ? countyHudFmr(countyFips, bedrooms) : null;
  if (fmr != null && fmr > 0) {
    return { ok: true, kind: "rent", basis: fmr, source: "hud_fmr", share: IMPLAUSIBLE_VALUE_FLOOR_SHARE };
  }
  const acs = countyMedianGrossRent(countyFips);
  if (acs != null && acs > 0) {
    return {
      ok: true,
      kind: "rent",
      basis: acs,
      source: "acs_median_gross_rent",
      share: IMPLAUSIBLE_VALUE_FLOOR_SHARE,
    };
  }
  return {
    ok: false,
    kind: "rent",
    detail:
      "no own-county HUD FMR or ACS median gross rent (B25064) with which to apply the implausible-value floor; failing closed rather than inventing a threshold",
  };
}

export function saleValueFloor(countyFips: string): ValueFloor {
  const tax = countyTaxRate(countyFips);
  const med = tax?.median_home_value;
  if (med != null && med > 0) {
    return {
      ok: true,
      kind: "sale",
      basis: med,
      source: "acs_median_home_value",
      share: IMPLAUSIBLE_VALUE_FLOOR_SHARE,
    };
  }
  return {
    ok: false,
    kind: "sale",
    detail:
      "no official own-county ACS median home value (B25077) with which to apply the implausible-value floor; failing closed rather than inventing a threshold or using a tract-weighted mean",
  };
}

export function floorThreshold(floor: ValueFloorOk): number {
  return floor.basis * floor.share;
}
