/**
 * For-sale affordability (Decision 6 + Decision A / t892u option 2).
 * Converts an expected sale price into a monthly housing cost and the same
 * UH / H / PH tiers used for rental ceilings.
 */
import { Frac, ONE } from "./fraction.ts";
import {
  MORTGAGE_DOWN_PAYMENT_SHARE,
  HOMEOWNERS_INSURANCE_NOTE,
  HOMEOWNERS_INSURANCE_RATE_JUDGMENT,
  MORTGAGE_TERM_YEARS,
  PMI_RATE_ESTIMATE,
  PMI_RATE_NOTE,
  PMI_LABEL,
  PMI_CITATIONS,
  PROPERTY_TAX_METHOD_DECISION,
  RENT_SHARE_OF_INCOME,
  TIER_H_MAX,
  TIER_UH_MAX,
} from "./params.ts";
import { pmmsPin } from "./loadData.ts";
import type { ForSaleBand } from "./types.ts";

export type MortgageRates = {
  annualInterestRate: Frac;
  taxRate: Frac;
  insuranceRate: Frac;
  rateDate: string;
  rateSource: string;
  rateExpiresOn: string;
  rateOrigin: "seed" | "live";
  rateRetrievedAt: string;
  rateSha256: string | null;
};

function powFrac(base: Frac, exp: number): Frac {
  let out = ONE;
  for (let i = 0; i < exp; i++) out = out.mul(base);
  return out;
}

export function loadMortgageRates(taxRate: Frac, insuranceRate: Frac = HOMEOWNERS_INSURANCE_RATE_JUDGMENT): MortgageRates {
  const pin = pmmsPin();
  return {
    annualInterestRate: new Frac(String(pin.rate)),
    taxRate,
    insuranceRate,
    rateDate: pin.rate_date,
    rateSource: pin.source,
    rateExpiresOn: pin.expires_on,
    rateOrigin: pin.origin === "live" ? "live" : "seed",
    rateRetrievedAt: pin.retrieved_at,
    rateSha256: pin.sha256 ?? null,
  };
}

/** Monthly P&I factor per dollar of loan: r(1+r)^n / ((1+r)^n - 1). */
function monthlyPaymentFactor(annualRate: Frac): Frac {
  const r = annualRate.div(12);
  const n = MORTGAGE_TERM_YEARS * 12;
  const pow = powFrac(ONE.add(r), n);
  return r.mul(pow).div(pow.sub(ONE));
}

/** Monthly PMI per dollar of sale price: PMI_RATE_ESTIMATE x loan / 12, loan = (1 - down) x price (Daniel t921u). */
export function pmiPerDollar(): Frac {
  return ONE.sub(MORTGAGE_DOWN_PAYMENT_SHARE).mul(PMI_RATE_ESTIMATE).div(12);
}

function perDollarCost(rates: MortgageRates): Frac {
  return ONE.sub(MORTGAGE_DOWN_PAYMENT_SHARE)
    .mul(monthlyPaymentFactor(rates.annualInterestRate))
    .add(rates.taxRate.add(rates.insuranceRate).div(12))
    .add(pmiPerDollar());
}

/** Monthly principal, interest, tax, homeowners insurance and PMI implied by a sale price. */
export function monthlyHousingCost(salePrice: number, rates: MortgageRates): Frac {
  return new Frac(String(salePrice)).mul(perDollarCost(rates));
}

/** HUD 30% monthly housing-cost ceiling at a given AMI percent of MFI. */
export function monthlyAmiCeiling(mfi: number, amiPct: number): Frac {
  return RENT_SHARE_OF_INCOME.mul(amiPct).div(100).mul(mfi).div(12);
}

/** Maximum sale price whose monthly housing cost stays at or under the AMI ceiling. */
export function maxAffordableSalePrice(mfi: number, amiPct: number, rates: MortgageRates): Frac {
  return monthlyAmiCeiling(mfi, amiPct).div(perDollarCost(rates));
}

/**
 * Display rounding for dollar ceilings: half-up (round half away from zero) to the nearest cent.
 * Classification uses the exact rational and is not rounded.
 * The earlier documented UH ceiling of $205,053.63 was Frac.toDec(2), which truncates toward −∞.
 */
export function roundHalfUpToCents(x: Frac): string {
  const neg = x.lt(0);
  const abs = neg ? x.neg() : x;
  const cents = abs.mul(100).add(new Frac("0.5")).floor();
  const whole = cents / BigInt(100);
  const frac = cents % BigInt(100);
  const body = `${whole.toString()}.${frac.toString().padStart(2, "0")}`;
  return neg && cents !== BigInt(0) ? `-${body}` : body;
}

export const CEILING_ROUNDING_NOTE =
  "Displayed ceilings are rounded half-up to the nearest cent; classification uses exact rationals and is not rounded.";

export type AffordabilityTier = "UH" | "H" | "PH";

export function tierFromSalePrice(salePrice: number, mfi: number, rates: MortgageRates): AffordabilityTier {
  const cost = monthlyHousingCost(salePrice, rates);
  if (cost.lte(monthlyAmiCeiling(mfi, TIER_UH_MAX))) return "UH";
  if (cost.lte(monthlyAmiCeiling(mfi, TIER_H_MAX))) return "H";
  return "PH";
}

/**
 * Classify rent and sale bands together in one pass (Auditor S4).
 * A cheaper price or rent can only move units toward UH/H, never away from
 * the recorded covenant starting mix (v0.2.2 conservative rule).
 */
export function applyMixedRetier(
  units: { UH: number; H: number; PH: number },
  rents: { count: number; monthly_rent: number }[],
  bands: ForSaleBand[],
  mfi: number,
  rates: MortgageRates | null
): { UH: number; H: number; PH: number } {
  const total = units.UH + units.H + units.PH;
  const ceilUh = monthlyAmiCeiling(mfi, TIER_UH_MAX);
  const ceilH = monthlyAmiCeiling(mfi, TIER_H_MAX);
  let nUh = 0;
  let nLeH = 0;
  for (const b of rents) {
    const rent = new Frac(String(b.monthly_rent));
    if (rent.lte(ceilUh)) nUh += b.count;
    if (rent.lte(ceilH)) nLeH += b.count;
  }
  if (rates) {
    for (const b of bands) {
      const t = tierFromSalePrice(b.sale_price, mfi, rates);
      if (t === "UH") nUh += b.count;
      if (t === "UH" || t === "H") nLeH += b.count;
    }
  }
  const uh = Math.max(units.UH, nUh);
  const uhH = Math.max(units.UH + units.H, nLeH);
  return { UH: uh, H: uhH - uh, PH: total - uhH };
}

export function saleClassificationNotes(bands: ForSaleBand[], mfi: number, rates: MortgageRates, countyFips: string) {
  return {
    method: "Decision A / t892u option 2 (approved mortgage terms)",
    hud_mfi: mfi,
    pmms_rate: rates.annualInterestRate.toDec(4),
    pmms_rate_date: rates.rateDate,
    pmms_source: rates.rateSource,
    pmms_expires_on: rates.rateExpiresOn,
    pmms_origin: rates.rateOrigin,
    pmms_retrieved_at: rates.rateRetrievedAt,
    pmms_sha256: rates.rateSha256,
    down_payment_share: MORTGAGE_DOWN_PAYMENT_SHARE.toDec(2),
    term_years: MORTGAGE_TERM_YEARS,
    housing_cost_share: RENT_SHARE_OF_INCOME.toDec(2),
    county_fips: countyFips,
    property_tax_rate: rates.taxRate.toDec(6),
    property_tax_source: "ACS 5-year 2020-2024 B25103_E001 / B25077_E001 (official county medians)",
    property_tax_method: PROPERTY_TAX_METHOD_DECISION,
    insurance_rate: rates.insuranceRate.toDec(4),
    insurance_note: HOMEOWNERS_INSURANCE_NOTE,
    insurance_method: "NEW-METHOD",
    pmi: PMI_RATE_NOTE,
    pmi_rate: PMI_RATE_ESTIMATE.toDec(4),
    pmi_label: PMI_LABEL,
    pmi_citations: PMI_CITATIONS,
    ceiling_rounding: CEILING_ROUNDING_NOTE,
    uh_ceiling_usd: roundHalfUpToCents(maxAffordableSalePrice(mfi, TIER_UH_MAX, rates)),
    h_ceiling_usd: roundHalfUpToCents(maxAffordableSalePrice(mfi, TIER_H_MAX, rates)),
    bands: bands.map((b) => ({
      count: b.count,
      sale_price: b.sale_price,
      product: b.product ?? null,
      monthly_housing_cost: monthlyHousingCost(b.sale_price, rates).toDec(2),
      tier: tierFromSalePrice(b.sale_price, mfi, rates),
    })),
  };
}
