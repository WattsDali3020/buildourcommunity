/**
 * Premium-housing reading (Daniel t919u, Dec 1 2026 9:12 AM ET: resolves the held premium choice).
 * Forrester Modeler review r2, item 4(a), implemented as written:
 *   measure = ln(MP share / premium share)            (demand over premium supply)
 *   housing_premium = clip( (0.60·z(measure) − 0.40·z(vacancy_rate)) / Σw / 2, −1, +1 )
 *   z against peer tracts with population ≥ 300 in the project's own state (GA = GA, as before),
 *   a component is dropped when missing, and the bar is null when Σw < 0.5 (Modeler's premium_check.py).
 * Sign: MORE premium scarcity (lower premium share at the same MP share) gives a HIGHER measure and a
 * HIGHER (or equal, at the clip) bar. The Builder's "+ premium share" form had this backwards.
 *
 * Fail closed (Daniel): when the premium share is 0 or undefined the reading is refused with
 * PREMIUM_SHARE_UNDEFINED naming the missing tenure. No one-sided share is used and nothing is filled.
 * (The Modeler's 4(b) suggested using whichever side exists; Daniel's t919u instruction overrides that.)
 * The premium reading is informational: it is not an input to the project score, so a refused
 * reading does not change the project's status or score.
 */
import { GEORGIA_STATE_FIPS, housingBandsForTract, isGeorgia, loadScorerData, premiumHousingForTract, stateFipsOf, stateTracts, tractRow } from "./loadData.ts";

export const PREMIUM_WEIGHTS = { measure: 0.6, vacancy: 0.4, min_weight: 0.5, peer_min_pop: 300 } as const;

export type PremiumMeasure =
  | { ok: true; measure: number; mp: number; premium_share: number; owner_units: number; cash_renter_units: number }
  | { ok: false; code: "PREMIUM_SHARE_UNDEFINED" | "PREMIUM_MP_MISSING" | "PREMIUM_TRACT_MISSING"; detail: string; missing_tenure?: "owner" | "renter" | "owner and renter" };

function sum(xs: number[] | undefined | null): number {
  return (xs || []).reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0);
}

export function premiumMeasure(geoid: string): PremiumMeasure {
  const bands = housingBandsForTract(geoid);
  const prem = premiumHousingForTract(geoid);
  const tr = tractRow(geoid);
  if (!bands || !prem || !tr) return { ok: false, code: "PREMIUM_TRACT_MISSING", detail: `tract ${geoid} has no ACS value/rent band row` };
  const owner = sum(bands.v);
  const renter = sum(bands.r);
  if (owner <= 0 || renter <= 0) {
    const missing = owner <= 0 && renter <= 0 ? "owner and renter" : owner <= 0 ? "owner" : "renter";
    return {
      ok: false,
      code: "PREMIUM_SHARE_UNDEFINED",
      missing_tenure: missing,
      detail: `premium share undefined: tract ${geoid} reports ${owner} owner-occupied (B25075) and ${renter} cash-rent (B25063) units, so the ${missing} side is missing. No one-sided share is used (Daniel t919u).`,
    };
  }
  const share = prem.premium_share;
  if (share == null || !(share > 0)) {
    return {
      ok: false,
      code: "PREMIUM_SHARE_UNDEFINED",
      detail: `premium share is ${share == null ? "missing" : share} for tract ${geoid} (no units in the county's top value/rent bands), so ln(MP share / premium share) is undefined`,
    };
  }
  const mp = tr.mp;
  if (mp == null || !(mp > 0)) {
    return { ok: false, code: "PREMIUM_MP_MISSING", detail: `management/professional share (ACS) is ${mp == null ? "missing" : mp} for tract ${geoid}; ln(MP/share) undefined` };
  }
  return { ok: true, measure: Math.log(mp / share), mp, premium_share: share, owner_units: owner, cash_renter_units: renter };
}

type PeerStats = { n_measure: number; mean_measure: number; sd_measure: number; n_vac: number; mean_vac: number; sd_vac: number };
const statsCache: Record<string, PeerStats> = {};
export function _clearPremiumCache(): void {
  for (const k of Object.keys(statsCache)) delete statsCache[k];
}

function stateGeoids(st: string): string[] {
  if (st === GEORGIA_STATE_FIPS) return Object.keys(loadScorerData().tracts);
  return Object.keys(stateTracts(st) ?? {});
}

function meanSd(xs: number[]): [number, number] {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  const v = xs.reduce((s, x) => s + (x - m) * (x - m), 0) / xs.length; // population SD (statistics.pstdev)
  return [m, Math.sqrt(v)];
}

export function premiumPeerStats(stateFips: string): PeerStats {
  if (statsCache[stateFips]) return statsCache[stateFips];
  const ms: number[] = [];
  const vs: number[] = [];
  for (const g of stateGeoids(stateFips)) {
    const t = tractRow(g);
    if (!t || !((t.pop ?? 0) >= PREMIUM_WEIGHTS.peer_min_pop)) continue;
    const m = premiumMeasure(g);
    if (m.ok) ms.push(m.measure);
    const vac = housingBandsForTract(g)?.vacancy_rate;
    if (vac != null && Number.isFinite(vac)) vs.push(vac);
  }
  const [mm, sm] = meanSd(ms);
  const [mv, sv] = meanSd(vs);
  return (statsCache[stateFips] = { n_measure: ms.length, mean_measure: mm, sd_measure: sm, n_vac: vs.length, mean_vac: mv, sd_vac: sv });
}

/** Pure bar from a measure, a vacancy rate and peer stats (exported for the sign test). */
export function premiumBarFrom(measure: number | null, vacancy: number | null, s: PeerStats): number | null {
  const zm = measure == null ? null : s.sd_measure === 0 ? 0 : (measure - s.mean_measure) / s.sd_measure;
  const zv = vacancy == null ? null : s.sd_vac === 0 ? 0 : (vacancy - s.mean_vac) / s.sd_vac;
  const parts: [number, number, number][] = [];
  if (zm != null) parts.push([PREMIUM_WEIGHTS.measure, 1, zm]);
  if (zv != null) parts.push([PREMIUM_WEIGHTS.vacancy, -1, zv]);
  const w = parts.reduce((a, [wi]) => a + wi, 0);
  if (!parts.length || w < PREMIUM_WEIGHTS.min_weight) return null;
  const raw = parts.reduce((a, [wi, sg, z]) => a + wi * sg * z, 0) / w / 2;
  return Math.max(-1, Math.min(1, raw));
}

export type PremiumReading =
  | { status: "OK"; measure: number; housing_premium: number | null; mp: number; premium_share: number; vacancy_rate: number | null; peer_universe: string; formula: string; sign: string }
  | { status: "NOT_SCORABLE"; reason: { code: string; detail: string; missing_tenure?: string }; formula: string };

export const PREMIUM_FORMULA =
  "housing_premium = clip((0.60*z(ln(MP share / premium share)) - 0.40*z(vacancy_rate)) / sum(w) / 2, -1, 1); peers = own-state tracts with pop >= 300 (Modeler r2 item 4a)";

export function premiumReading(geoid: string): PremiumReading {
  const m = premiumMeasure(geoid);
  if (!m.ok) {
    const reason: { code: string; detail: string; missing_tenure?: string } = { code: m.code, detail: m.detail };
    if (m.missing_tenure) reason.missing_tenure = m.missing_tenure;
    return { status: "NOT_SCORABLE", reason, formula: PREMIUM_FORMULA };
  }
  const st = stateFipsOf(geoid);
  const vac = housingBandsForTract(geoid)?.vacancy_rate ?? null;
  const bar = premiumBarFrom(m.measure, vac, premiumPeerStats(st));
  return {
    status: "OK",
    measure: m.measure,
    housing_premium: bar,
    mp: m.mp,
    premium_share: m.premium_share,
    vacancy_rate: vac,
    peer_universe: isGeorgia(geoid) ? "Georgia tracts, pop >= 300" : `state ${st} tracts, pop >= 300 (RANK_UNIVERSE_OWN_STATE)`,
    formula: PREMIUM_FORMULA,
    sign: "more premium scarcity (lower premium share) -> higher measure -> higher bar",
  };
}
