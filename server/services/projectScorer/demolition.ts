/**
 * Decision D / t888u option 2: net loss per affordability tier, weighted by
 * local scarcity. BOC policy [NEW-METHOD], not a Forrester term.
 */
import { Frac, ONE, ZERO } from "./fraction.ts";
import {
  DEMOLITION_METHOD,
  TARGET_MIX,
  TIER_H_MAX,
  TIER_UH_MAX,
} from "./params.ts";
import { housingBandEdges, housingBandsForTract, tractRow } from "./loadData.ts";
import { maxAffordableSalePrice, monthlyAmiCeiling, type MortgageRates } from "./mortgage.ts";
import type { ExistingHomesBand } from "./types.ts";

export type AffordabilityTier = "UH" | "H" | "PH";

export function tierFromAmiCap(cap: number | null): AffordabilityTier {
  if (cap == null) return "PH";
  if (cap <= TIER_UH_MAX) return "UH";
  if (cap <= TIER_H_MAX) return "H";
  return "PH";
}

/**
 * Count units at or below a ceiling with uniform interpolation inside each ACS interval
 * (Modeler MR2 2(d); fixes the Auditor's R2-5 straddling-band bias). A band [lo, next_lo)
 * counts fully when next_lo <= ceiling, and by (ceiling - lo) / (next_lo - lo) when it
 * straddles the ceiling. The open-ended top interval is never counted below a ceiling.
 */
export function countAtOrBelowInterpolated(counts: number[], lowers: number[], ceiling: number): number {
  let n = 0;
  for (let i = 0; i < counts.length && i < lowers.length; i++) {
    const lo = lowers[i];
    const hi = i + 1 < lowers.length ? lowers[i + 1] : null;
    const c = counts[i] ?? 0;
    if (hi == null) continue;
    if (hi <= ceiling) n += c;
    else if (lo < ceiling) n += (c * (ceiling - lo)) / (hi - lo);
  }
  return n;
}

/** Former whole-band rule (lower edge <= ceiling). Kept only for the before/after test. */
export function countAtOrBelowBandEdge(counts: number[], lowers: number[], ceiling: number): number {
  let n = 0;
  for (let i = 0; i < counts.length && i < lowers.length; i++) {
    if (lowers[i] <= ceiling) n += counts[i] ?? 0;
    else break;
  }
  return n;
}

function clamp01(x: number): number {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export type TierStock = {
  UH: number;
  H: number;
  PH: number;
  vacancy_rate: number | null;
  denom: number;
  stock: { UH: number; H: number; PH: number; vacant: number | null };
  housing_units: number | null;
};

export function tractTierShares(tractGeoid: string, mfi: number, rates: MortgageRates): TierStock | null {
  const row = housingBandsForTract(tractGeoid);
  if (!row) return null;
  const edges = housingBandEdges();
  const uhRent = Number(monthlyAmiCeiling(mfi, TIER_UH_MAX).toDec(6));
  const hRent = Number(monthlyAmiCeiling(mfi, TIER_H_MAX).toDec(6));
  const uhVal = Number(maxAffordableSalePrice(mfi, TIER_UH_MAX, rates).toDec(2));
  const hVal = Number(maxAffordableSalePrice(mfi, TIER_H_MAX, rates).toDec(2));
  const rentUH = countAtOrBelowInterpolated(row.r, edges.rent, uhRent);
  const rentH = countAtOrBelowInterpolated(row.r, edges.rent, hRent);
  const rentAll = (row.r || []).reduce((s, n) => s + n, 0);
  const valUH = countAtOrBelowInterpolated(row.v, edges.value, uhVal);
  const valH = countAtOrBelowInterpolated(row.v, edges.value, hVal);
  const valAll = (row.v || []).reduce((s, n) => s + n, 0);
  const denom = rentAll + valAll;
  const units = tractRow(tractGeoid)?.units ?? null;
  const vacantStock = row.vacancy_rate != null && units != null ? row.vacancy_rate * units : null;
  const stockUH = rentUH + valUH;
  const stockH = rentH + valH - stockUH;
  const stockPH = denom - stockUH - stockH;
  const stock = { UH: stockUH, H: stockH, PH: stockPH, vacant: vacantStock };
  if (denom <= 0) return { UH: 0, H: 0, PH: 0, vacancy_rate: row.vacancy_rate, denom: 0, stock, housing_units: units };
  return { UH: stockUH / denom, H: stockH / denom, PH: stockPH / denom, vacancy_rate: row.vacancy_rate, denom, stock, housing_units: units };
}

function scarcityWeight(tractShare: number, target: number): number {
  if (!(target > 0)) return 0;
  return clamp01(1 - tractShare / (2 * target));
}

export function netTierDemolition(opts: {
  siteAction: string;
  existingBands: ExistingHomesBand[];
  existingCount: number;
  newUnits: { UH: number; H: number; PH: number };
  tractGeoid: string;
  mfi: number | null;
  rates: MortgageRates | null;
}): { demolition: Record<string, unknown>; scale: Frac; reasons: { code: string; detail: string }[] } {
  const reasons: { code: string; detail: string }[] = [];
  const existing = { UH: 0, H: 0, PH: 0, vacant: 0 };
  for (const b of opts.existingBands) {
    if (b.occupancy === "vacant") existing.vacant += b.count;
    else existing[tierFromAmiCap(b.ami_pct_cap)] += b.count;
  }
  const pendingFlag =
    opts.siteAction === "adaptive_reuse"
      ? "demolition treatment under adaptive reuse pending Daniel"
      : undefined;

  if (opts.siteAction === "adaptive_reuse") {
    return {
      scale: ONE,
      reasons,
      demolition: {
        method: "NEW-METHOD",
        pending_review: pendingFlag,
        policy: DEMOLITION_METHOD.policy,
        applied: false,
        existing_count: opts.existingCount,
        existing_tiers: existing,
        note: pendingFlag,
      },
    };
  }

  if (opts.existingCount <= 0) {
    return { scale: ONE, reasons, demolition: { method: "NEW-METHOD", applied: false, existing_count: 0 } };
  }
  if (opts.mfi == null || opts.rates == null) {
    reasons.push({
      code: "AMI_MISSING",
      detail: "Demolition scarcity needs the project's own HUD MFI to map ACS rent/value bands to UH/H/PH.",
    });
    return { scale: ONE, reasons, demolition: { method: "NEW-METHOD", applied: false } };
  }
  const shares = tractTierShares(opts.tractGeoid, opts.mfi, opts.rates);
  if (!shares || shares.denom <= 0) {
    reasons.push({
      code: "SCARCITY_DATA_MISSING",
      detail: `No ACS B25063/B25075 band counts for tract ${opts.tractGeoid}; demolition scarcity cannot be computed. Another tract or county was not used.`,
    });
    return { scale: ONE, reasons, demolition: { method: "NEW-METHOD", applied: false } };
  }

  const w = {
    UH: scarcityWeight(shares.UH, TARGET_MIX.UH.toNumber()),
    H: scarcityWeight(shares.H, TARGET_MIX.H.toNumber()),
    PH: scarcityWeight(shares.PH, TARGET_MIX.PH.toNumber()),
    vacant: clamp01(1 - (shares.vacancy_rate ?? 0) / Number(DEMOLITION_METHOD.vacant_vacancy_anchor.toDec(6))),
  };
  // Same-tier netting only (cross-tier netting, MR2 2(b), stays pending).
  const L = {
    UH: Math.max(0, existing.UH - opts.newUnits.UH),
    H: Math.max(0, existing.H - opts.newUnits.H),
    PH: Math.max(0, existing.PH - opts.newUnits.PH),
    vacant: 0,
  };
  // Vacant netting (MR2 2(c)): new units left after same-tier netting offset vacant units lost.
  const leftoverNew =
    Math.max(0, opts.newUnits.UH - existing.UH) + Math.max(0, opts.newUnits.H - existing.H) + Math.max(0, opts.newUnits.PH - existing.PH);
  L.vacant = Math.max(0, existing.vacant - leftoverNew);

  // MR2 Q1 option 2: scale each tier's loss by the tract's own stock in that tier.
  const S = shares.stock;
  const frac: Record<"UH" | "H" | "PH" | "vacant", number> = { UH: 0, H: 0, PH: 0, vacant: 0 };
  for (const t of ["UH", "H", "PH", "vacant"] as const) {
    if (L[t] <= 0) continue;
    const st = S[t];
    if (st == null || !(st > 0)) {
      reasons.push({
        code: "DEMOLITION_TIER_STOCK_MISSING",
        detail: `Tract ${opts.tractGeoid} has ${st == null ? "no (null)" : "zero"} ACS ${t === "vacant" ? "vacant (B25002 x B25001)" : t + " (B25063/B25075)"} stock, so ${L[t]} lost ${t} home(s) cannot be scaled. No value was made up and no other tract was used.`,
      });
      continue;
    }
    frac[t] = Math.min(1, L[t] / st);
  }
  if (reasons.length) {
    return { scale: ONE, reasons, demolition: { method: "NEW-METHOD", applied: false, tract_stock: S, net_loss: L } };
  }
  const weighted = w.UH * frac.UH + w.H * frac.H + w.PH * frac.PH + w.vacant * frac.vacant;
  const lFrac = Math.min(1, weighted);
  const scale = ONE.sub(new Frac(String(lFrac)));
  return {
    scale: scale.lt(ZERO) ? ZERO : scale,
    reasons,
    demolition: {
      method: "NEW-METHOD",
      pending_review: "BOC policy calibration; Forrester Modeler recheck of scarcity weights; cross-tier netting pending",
      policy: DEMOLITION_METHOD.policy,
      decision: DEMOLITION_METHOD.decision,
      scale_rule: DEMOLITION_METHOD.scale_rule,
      band_rule: DEMOLITION_METHOD.band_rule,
      vacant_netting: DEMOLITION_METHOD.vacant_netting,
      cross_tier_netting: DEMOLITION_METHOD.cross_tier_netting,
      applied: true,
      note: "L_t = max(0, existing_t - new_t), same tier; vacant lost = max(0, vacant - leftover new units). f_t = min(1, L_t / S_t) with S_t the tract's own ACS 2020-2024 stock in tier t (B25063 cash-rent + B25075 owner units, interpolated at the project's HUD MFI tier ceilings; vacant = B25002 vacancy rate x tract units). L_frac = min(1, sum_t w_t f_t). EC' = EC x (1 - L_frac). 80% AMI existing homes are H (50-120), not UH.",
      existing_count: opts.existingCount,
      existing_tiers: existing,
      new_tiers: opts.newUnits,
      net_loss: L,
      tract_stock: S,
      tract_shares: { UH: shares.UH, H: shares.H, PH: shares.PH, vacancy_rate: shares.vacancy_rate, denom: shares.denom },
      loss_fraction_of_stock: frac,
      scarcity_weights: w,
      weighted_loss: weighted,
      l_frac: lFrac,
      effect_C_scale: scale.toDec(6),
      net_unit_count: opts.newUnits.UH + opts.newUnits.H + opts.newUnits.PH - opts.existingCount,
    },
  };
}
