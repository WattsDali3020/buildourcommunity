/**
 * For-sale affordability (Decision 6). Converts an expected sale price into a
 * monthly housing cost and the same UH / H / PH tiers used for rental ceilings.
 *
 * v0.4 and RevitaScore_Methodology_v1.docx have no mortgage-affordability
 * assumptions for for-sale units. Parameters live in MORTGAGE_AFFORDABILITY.
 */
import { Frac, ONE } from "./fraction.ts";
import {
  MORTGAGE_AFFORDABILITY,
  TIER_H_MAX,
  TIER_UH_MAX,
} from "./params.ts";
import type { ForSaleBand } from "./types.ts";

function powFrac(base: Frac, exp: number): Frac {
  let out = ONE;
  for (let i = 0; i < exp; i++) out = out.mul(base);
  return out;
}

/** Monthly P&I factor per dollar of loan: r(1+r)^n / ((1+r)^n - 1). */
function monthlyPaymentFactor(): Frac {
  const cfg = MORTGAGE_AFFORDABILITY;
  const r = cfg.annual_interest_rate.div(12);
  const n = cfg.term_years * 12;
  const pow = powFrac(ONE.add(r), n);
  return r.mul(pow).div(pow.sub(ONE));
}

/** Monthly principal, interest, tax, and insurance implied by a sale price. */
export function monthlyHousingCost(salePrice: number): Frac {
  const cfg = MORTGAGE_AFFORDABILITY;
  const price = new Frac(String(salePrice));
  const loan = price.mul(ONE.sub(cfg.down_payment_share));
  const pi = loan.mul(monthlyPaymentFactor());
  const taxIns = price.mul(cfg.annual_tax_and_insurance_share).div(12);
  return pi.add(taxIns);
}

/** HUD 30% monthly housing-cost ceiling at a given AMI percent of MFI. */
export function monthlyAmiCeiling(mfi: number, amiPct: number): Frac {
  return MORTGAGE_AFFORDABILITY.housing_cost_share
    .mul(amiPct)
    .div(100)
    .mul(mfi)
    .div(12);
}

/** Maximum sale price whose monthly housing cost stays at or under the AMI ceiling. */
export function maxAffordableSalePrice(mfi: number, amiPct: number): Frac {
  const cfg = MORTGAGE_AFFORDABILITY;
  const perDollar = ONE.sub(cfg.down_payment_share)
    .mul(monthlyPaymentFactor())
    .add(cfg.annual_tax_and_insurance_share.div(12));
  return monthlyAmiCeiling(mfi, amiPct).div(perDollar);
}

export type AffordabilityTier = "UH" | "H" | "PH";

export function tierFromSalePrice(salePrice: number, mfi: number): AffordabilityTier {
  const cost = monthlyHousingCost(salePrice);
  if (cost.lte(monthlyAmiCeiling(mfi, TIER_UH_MAX))) return "UH";
  if (cost.lte(monthlyAmiCeiling(mfi, TIER_H_MAX))) return "H";
  return "PH";
}

/**
 * Classify for-sale bands by mortgage affordability, then apply the v0.2.2
 * rental rule: a cheaper (more affordable) price can only move units toward
 * UH/H, never away from a recorded covenant starting mix.
 */
export function applySaleRetier(
  units: { UH: number; H: number; PH: number },
  bands: ForSaleBand[],
  mfi: number
): { UH: number; H: number; PH: number } {
  const total = units.UH + units.H + units.PH;
  let nUh = 0;
  let nLeH = 0;
  for (const b of bands) {
    const t = tierFromSalePrice(b.sale_price, mfi);
    if (t === "UH") nUh += b.count;
    if (t === "UH" || t === "H") nLeH += b.count;
  }
  const uh = Math.max(units.UH, nUh);
  const uhH = Math.max(units.UH + units.H, nLeH);
  return { UH: uh, H: uhH - uh, PH: total - uhH };
}

export function saleClassificationNotes(bands: ForSaleBand[], mfi: number) {
  const cfg = MORTGAGE_AFFORDABILITY;
  return {
    method: "NEW-METHOD",
    pending: "Daniel approval of MORTGAGE_AFFORDABILITY parameters",
    hud_mfi: mfi,
    pmms_rate: cfg.annual_interest_rate.toDec(4),
    pmms_rate_date: cfg.pmms_rate_date,
    pmms_source: cfg.pmms_source,
    down_payment_share: cfg.down_payment_share.toDec(2),
    term_years: cfg.term_years,
    housing_cost_share: cfg.housing_cost_share.toDec(2),
    annual_tax_and_insurance_share: cfg.annual_tax_and_insurance_share.toDec(4),
    bands: bands.map((b) => ({
      count: b.count,
      sale_price: b.sale_price,
      product: b.product ?? null,
      monthly_housing_cost: monthlyHousingCost(b.sale_price).toDec(2),
      tier: tierFromSalePrice(b.sale_price, mfi),
    })),
  };
}
