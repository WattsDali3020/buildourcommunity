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
import { housingBandEdges, housingBandsForTract } from "./loadData.ts";
import { maxAffordableSalePrice, monthlyAmiCeiling, type MortgageRates } from "./mortgage.ts";
import type { ExistingHomesBand } from "./types.ts";

export type AffordabilityTier = "UH" | "H" | "PH";

export function tierFromAmiCap(cap: number | null): AffordabilityTier {
  if (cap == null) return "PH";
  if (cap <= TIER_UH_MAX) return "UH";
  if (cap <= TIER_H_MAX) return "H";
  return "PH";
}

function countAtOrBelow(counts: number[], lowers: number[], ceiling: number): number {
  let n = 0;
  for (let i = 0; i < counts.length && i < lowers.length; i++) {
    const upper = i + 1 < lowers.length ? lowers[i + 1] : Infinity;
    // Include the band if its lower edge is at or below the ceiling
    // (the band contains units that may be at the affordable cutoff).
    if (lowers[i] <= ceiling) n += counts[i] ?? 0;
    else break;
    void upper;
  }
  return n;
}

function clamp01(x: number): number {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export function tractTierShares(
  tractGeoid: string,
  mfi: number,
  rates: MortgageRates
): { UH: number; H: number; PH: number; vacancy_rate: number | null; denom: number } | null {
  const row = housingBandsForTract(tractGeoid);
  if (!row) return null;
  const edges = housingBandEdges();
  const uhRent = Number(monthlyAmiCeiling(mfi, TIER_UH_MAX).toDec(6));
  const hRent = Number(monthlyAmiCeiling(mfi, TIER_H_MAX).toDec(6));
  const uhVal = Number(maxAffordableSalePrice(mfi, TIER_UH_MAX, rates).toDec(2));
  const hVal = Number(maxAffordableSalePrice(mfi, TIER_H_MAX, rates).toDec(2));
  const rentUH = countAtOrBelow(row.r, edges.rent, uhRent);
  const rentH = countAtOrBelow(row.r, edges.rent, hRent);
  const rentAll = (row.r || []).reduce((s, n) => s + n, 0);
  const valUH = countAtOrBelow(row.v, edges.value, uhVal);
  const valH = countAtOrBelow(row.v, edges.value, hVal);
  const valAll = (row.v || []).reduce((s, n) => s + n, 0);
  const denom = rentAll + valAll;
  if (denom <= 0) return { UH: 0, H: 0, PH: 0, vacancy_rate: row.vacancy_rate, denom: 0 };
  const uh = (rentUH + valUH) / denom;
  const h = (rentH + valH - rentUH - valUH) / denom;
  const ph = 1 - uh - h;
  return { UH: uh, H: h, PH: ph, vacancy_rate: row.vacancy_rate, denom };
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
  const L = {
    UH: Math.max(0, existing.UH - opts.newUnits.UH),
    H: Math.max(0, existing.H - opts.newUnits.H),
    PH: Math.max(0, existing.PH - opts.newUnits.PH),
    vacant: Math.max(0, existing.vacant),
  };
  const weighted =
    L.UH * w.UH + L.H * w.H + L.PH * w.PH + L.vacant * w.vacant;
  const denom = Math.max(opts.existingCount, 1);
  const lFrac = Math.min(1, weighted / denom);
  const scale = ONE.sub(new Frac(String(lFrac)));
  return {
    scale: scale.lt(ZERO) ? ZERO : scale,
    reasons,
    demolition: {
      method: "NEW-METHOD",
      pending_review: "BOC policy calibration; Forrester Modeler recheck of scarcity weights",
      policy: DEMOLITION_METHOD.policy,
      decision: DEMOLITION_METHOD.decision,
      applied: true,
      note: "L_tier = max(0, existing_tier − new_tier); weighted by tract scarcity in that AMI band. EC' = EC × (1 − L_frac). Not diluted by new project size. ACS 2020-2024 B25063/B25075 vs the project's HUD MFI; vacancy from B25002. 80% AMI existing homes are H (50–120), not UH.",
      existing_count: opts.existingCount,
      existing_tiers: existing,
      new_tiers: opts.newUnits,
      net_loss: L,
      tract_shares: shares,
      scarcity_weights: w,
      weighted_loss: weighted,
      l_frac: lFrac,
      effect_C_scale: scale.toDec(6),
      net_unit_count: opts.newUnits.UH + opts.newUnits.H + opts.newUnits.PH - opts.existingCount,
    },
  };
}
