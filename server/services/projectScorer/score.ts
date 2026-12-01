/**
 * Project-level RevitaScore (v0.4 math, TypeScript port).
 * Records are built only from intake. County data is the project's own FIPS.
 * Public output is educational and carries no returns / ROI / invest language.
 */
import { Frac, ONE, ZERO } from "./fraction.ts";
import {
  ABSORB_CAP,
  ALIGN_CAP,
  ALIGN_ON,
  A_MIX,
  AV_RATIO,
  C_GAIN,
  COMP,
  DEMOLITION_LOSS_WEIGHTS,
  EDUCATIONAL_DISCLAIMER,
  E_MIX,
  FORMULA_VERSION,
  JOBS_BAND,
  JOBS_PER_ACRE,
  JR_RICH,
  KEYS,
  LOCK_AMI,
  NEED_FLOOR,
  NG2_ON,
  NONRES_CAP_PER_SF,
  NO_HOUSING_C,
  PREVIEW_CAP,
  RES_CAP_MULT,
  RENT_SHARE_OF_INCOME,
  S_REUSE,
  SHARE_BAND,
  TARGET_MIX,
  TIER_H_MAX,
  TIER_UH_MAX,
  TRAP_CAP,
  UH_BAND,
  UNLOCK_BAND,
  USE_CLASSES,
  UPLIFT_FULL,
  WAGE_HI,
  WAGE_LO,
  W_MAX,
  W_MIN,
  type NeedKey,
} from "./params.ts";
import { applyRentRetier, buildRecord, type BuiltRecord } from "./buildRecord.ts";
import { applySaleRetier, saleClassificationNotes } from "./mortgage.ts";
import { hudMfiForCounty, loadScorerData } from "./loadData.ts";
import { chooseIndicators, freshnessFlags, indicatorRanks, percentileRank, todayIso } from "./reference.ts";
import type {
  NotScorableReason,
  ProjectIntake,
  ScoreOptions,
  ScoreResult,
} from "./types.ts";
import { validateIntake } from "./validate.ts";

function needFromVals(vals: Record<string, Frac>): Record<NeedKey, Frac> {
  const ranks = indicatorRanks();
  const p = (key: string, inv = false): Frac => {
    const xs = ranks[key];
    const x = vals[key].toNumber();
    const r = percentileRank(xs, x);
    return inv ? ONE.sub(r) : r;
  };
  const m = (a: Frac, b: Frac) => a.add(b).div(2).floor6().clamp01();
  return {
    A: m(p("pre1970"), p("othervac")),
    B: m(p("commute45"), p("jobs_per_worker", true)),
    C: m(p("rentburden"), p("crowd")),
    D: m(p("mp", true), p("poverty")),
    E: m(p("medval", true), p("medhh", true)),
  };
}

function pressure(need: Frac): Frac {
  const p = need.mul(2).sub(1);
  return p.lt(0) ? ZERO : p;
}

function boundedAlloc(d: Record<NeedKey, Frac>): Record<NeedKey, Frac> {
  const keys = [...KEYS];
  const fixed: Partial<Record<NeedKey, Frac>> = {};
  while (true) {
    const free = keys.filter((k) => fixed[k] == null);
    let rest = new Frac(100);
    for (const k of keys) if (fixed[k]) rest = rest.sub(fixed[k]!);
    const base = free.reduce((s, k) => s.add(d[k]), ZERO);
    const W = {} as Record<NeedKey, Frac>;
    for (const k of keys) {
      W[k] = fixed[k] ?? rest.mul(d[k]).div(base);
    }
    const bad = free.filter((k) => W[k].lt(W_MIN) || W[k].gt(W_MAX));
    if (!bad.length) return W;
    const k = bad.reduce((best, cur) => {
      const defc = (w: Frac) => {
        const lo = W_MIN.sub(w);
        const hi = w.sub(W_MAX);
        return lo.gt(hi) ? lo : hi;
      };
      return defc(W[cur]).gt(defc(W[best])) ? cur : best;
    });
    fixed[k] = W[k].lt(W_MIN) ? W_MIN : W_MAX;
  }
}

function weightsFromNeeds(needs: Record<NeedKey, Frac>, reliable: Record<NeedKey, boolean>) {
  const p = {} as Record<NeedKey, Frac>;
  const d = {} as Record<NeedKey, Frac>;
  for (const k of KEYS) {
    p[k] = reliable[k] ? pressure(needs[k]) : ZERO;
    d[k] = C_GAIN.add(p[k]);
  }
  return { W: boundedAlloc(d), p };
}

function rawScore(W: Record<NeedKey, Frac>, eff: Record<NeedKey, Frac>): Frac {
  return KEYS.reduce((s, k) => s.add(W[k].mul(eff[k])), ZERO);
}

function dominantSet(eff: Record<NeedKey, Frac>): Set<NeedKey> {
  const mx = KEYS.reduce((m, k) => (eff[k].gt(m) ? eff[k] : m), ZERO);
  if (mx.lte(0)) return new Set();
  return new Set(KEYS.filter((k) => eff[k].gte(mx.sub(new Frac(1, 10)))));
}

function topNeedSet(needs: Record<NeedKey, Frac>, reliable: Record<NeedKey, boolean>): { set: Set<NeedKey>; code: string } {
  const ks = KEYS.filter((k) => reliable[k]);
  if (!ks.length) return { set: new Set(), code: "NO_RELIABLE_NEED" };
  const mx = ks.reduce((m, k) => (needs[k].gt(m) ? needs[k] : m), ZERO);
  if (mx.lt(NEED_FLOOR)) return { set: new Set(), code: "NO_PRESSING_NEED" };
  return { set: new Set(ks.filter((k) => needs[k].gte(mx.sub(new Frac(1, 10))))), code: "OK" };
}

function alignment(eff: Record<NeedKey, Frac>, needs: Record<NeedKey, Frac>, reliable: Record<NeedKey, boolean>) {
  const D = dominantSet(eff);
  const T = topNeedSet(needs, reliable);
  const matched = Array.from(D).filter((k) => T.set.has(k));
  const aligned = matched.length > 0;
  const code = aligned ? "ALIGNED" : D.size === 0 ? "NO_EFFECT" : T.code !== "OK" ? T.code : "MISALIGNED";
  return { aligned, code, dominant: Array.from(D), top: Array.from(T.set), matched };
}

function log10(x: Frac): number {
  // used only for the v0.2.2 uplift term log10(ratio)/log10(UPLIFT_FULL); same formula, computed at high precision via Number on a decimal string
  return Math.log10(Number(x.toDec(16)));
}

function effects(rec: BuiltRecord, vals: Record<string, Frac>, countyFips: string, reasons: NotScorableReason[]) {
  const data = loadScorerData();
  const aObs = rec.acres_obsolete.div(rec.acres).clamp01();
  const EA = A_MIX[0].mul(aObs).add(A_MIX[1].mul(S_REUSE[rec.site_action]));

  let vj = ZERO;
  const usesOut: Record<string, unknown>[] = [];
  let usedQcew = false;
  let usedCbecs = false;
  if (rec.uses.length) {
    const payTable = data.qcew[countyFips];
    if (!payTable || payTable["10"] == null) {
      reasons.push({
        code: "QCEW_MISSING",
        detail: `No QCEW average pay for county ${countyFips}. Cherokee QCEW is not used for another county.`,
      });
    } else {
      usedQcew = true;
      const wstar = new Frac(payTable["10"]);
      for (const u of rec.uses) {
        const spec = USE_CLASSES[u.use_class];
        const spw = data.cbecs[spec.cbecs];
        const pay = payTable[spec.qcew];
        if (spw == null || spw <= 0) {
          reasons.push({ code: "CBECS_MISSING", detail: spec.cbecs });
          continue;
        }
        if (pay == null) {
          reasons.push({ code: "QCEW_MISSING", detail: `industry ${spec.qcew} in county ${countyFips}` });
          continue;
        }
        usedCbecs = true;
        const cap = new Frac(String(u.sqft)).div(spw);
        const claimed = new Frac(String(u.claimed_jobs));
        const v = claimed.lt(cap) ? claimed : cap;
        vj = vj.add(v);
        const wi = new Frac(pay).div(wstar);
        const credit = wi.sub(WAGE_LO).div(WAGE_HI.sub(WAGE_LO)).clamp01();
        usesOut.push({ id: u.id, use_class: u.use_class, verified_jobs: v.toDec(6), wage_index: wi.toDec(4), credit: credit.toDec(4) });
      }
    }
  }

  const jt = new Frac(JOBS_PER_ACRE).mul(rec.acres);
  const jr = vals.res_workers.gt(0) ? vals.jobs.div(vals.res_workers) : ZERO;
  let absorbed = ZERO;
  if (jr.gte(JR_RICH)) {
    const fromUnits = new Frac(rec.units.H + rec.units.PH).mul(vals.workers_per_unit);
    const surplus = vals.jobs.sub(vals.res_workers);
    const cap = ABSORB_CAP.mul(jt);
    let a = fromUnits;
    if (surplus.lt(a)) a = surplus.gt(0) ? surplus : ZERO;
    if (cap.lt(a)) a = cap;
    absorbed = a;
  }
  const EB = vj.add(absorbed).div(jt);

  const tu = rec.total_units;
  let EC: Frac;
  if (tu === 0) EC = NO_HOUSING_C;
  else {
    const tv = absFrac(new Frac(rec.units.UH).div(tu).sub(TARGET_MIX.UH))
      .add(absFrac(new Frac(rec.units.H).div(tu).sub(TARGET_MIX.H)))
      .add(absFrac(new Frac(rec.units.PH).div(tu).sub(TARGET_MIX.PH)))
      .div(2);
    EC = ONE.sub(tv);
  }

  // [NEW-METHOD] Decision 7: demolished existing homes subtract from the housing effect.
  // EC' = EC * P / (P + L), with L the weighted demolition loss. Pending Forrester review.
  const P = new Frac(tu);
  const L = rec.existing.weighted_loss;
  let demolition: Record<string, unknown> | undefined;
  if (L.gt(0)) {
    const denom = P.add(L);
    const scale = tu === 0 ? ZERO : P.div(denom);
    EC = EC.mul(scale);
    demolition = {
      method: "NEW-METHOD",
      pending_review: "BOC Forrester Systems Modeler",
      note: "v0.4 has no unit-loss term; S_REUSE demolish_replace is a land-reuse credit on Effect A only. Occupied affordable (AMI cap <= 80, area HUD tiers) uses the heaviest weight.",
      weights: {
        occupied_affordable: DEMOLITION_LOSS_WEIGHTS.occupied_affordable.toDec(4),
        occupied_market: DEMOLITION_LOSS_WEIGHTS.occupied_market.toDec(4),
        vacant: DEMOLITION_LOSS_WEIGHTS.vacant.toDec(4),
      },
      existing_count: rec.existing.count,
      category_counts: rec.existing.category_counts,
      weighted_loss: L.toDec(6),
      proposed_units: tu,
      net_unit_count: tu - rec.existing.count,
      effect_C_scale: scale.toDec(6),
    };
  }

  // Wage-mix Effect D: verified-job-weighted wage credit (v0.2.2).
  let ED = ZERO;
  if (rec.uses.length && !reasons.some((r) => r.code === "QCEW_MISSING" || r.code === "CBECS_MISSING")) {
    const payTable = data.qcew[countyFips]!;
    const wstar = new Frac(payTable["10"]);
    let creditSum = ZERO;
    let jobSum = ZERO;
    for (const u of rec.uses) {
      const spec = USE_CLASSES[u.use_class];
      const spw = data.cbecs[spec.cbecs];
      const pay = payTable[spec.qcew];
      const cap = new Frac(String(u.sqft)).div(spw);
      const claimed = new Frac(String(u.claimed_jobs));
      const v = claimed.lt(cap) ? claimed : cap;
      const wi = new Frac(pay).div(wstar);
      const credit = wi.sub(WAGE_LO).div(WAGE_HI.sub(WAGE_LO)).clamp01();
      creditSum = creditSum.add(v.mul(credit));
      jobSum = jobSum.add(v);
    }
    ED = jobSum.gt(0) ? creditSum.div(jobSum) : ZERO;
  }

  const taxable = ONE.sub(rec.abated_share);
  let capRes = ZERO;
  if (tu > 0) {
    const bps = data.bps[countyFips];
    const structure = rec.structure ?? "5plus";
    const per =
      structure === "1unit" ? bps?.per_unit_1unit : bps?.per_unit_5plus;
    if (per == null || !bps) {
      reasons.push({
        code: "BPS_MISSING",
        detail: `No BPS 2025 $/unit for county ${countyFips} structure ${structure}. Another county's BPS was not used.`,
      });
    } else {
      capRes = RES_CAP_MULT.mul(tu).mul(new Frac(String(Math.round(per))));
    }
  }
  const nonresSf = rec.uses.reduce((s, u) => s + u.sqft, 0);
  const capNon = RES_CAP_MULT.mul(nonresSf).mul(NONRES_CAP_PER_SF);
  const fmvRes = rec.valuation_res.lt(capRes) || capRes.isZero() && tu === 0 ? rec.valuation_res : minFrac(rec.valuation_res, capRes);
  const fmvNon = rec.valuation_nonres.lt(capNon) || nonresSf === 0 ? rec.valuation_nonres : minFrac(rec.valuation_nonres, capNon);
  const fmv = fmvRes.add(fmvNon);
  const avPost = AV_RATIO.mul(fmv);
  const ratio = avPost.div(rec.av_pre);
  let uplift = ZERO;
  if (ratio.gt(0)) {
    const u = log10(ratio) / Math.log10(UPLIFT_FULL);
    uplift = new Frac(String(u)).clamp01();
  }
  const EE = E_MIX[0].mul(taxable).add(E_MIX[1].mul(uplift));

  const eff = {
    A: EA.floor6().clamp01(),
    B: EB.floor6().clamp01(),
    C: EC.floor6().clamp01(),
    D: ED.floor6().clamp01(),
    E: EE.floor6().clamp01(),
  };
  const notes = {
    verified_jobs: vj.toDec(6),
    absorbed: absorbed.toDec(6),
    tract_jobs_per_worker: jr.toDec(6),
    uses: usesOut,
    demolition,
  };
  return { eff, notes, demolition, usedQcew, usedCbecs, vj };
}

function absFrac(x: Frac): Frac {
  return x.lt(0) ? x.neg() : x;
}
function minFrac(a: Frac, b: Frac): Frac {
  return a.lt(b) ? a : b;
}

function reliableFromFlags(
  flags: { field: string; used: string; reason?: string }[]
): Record<NeedKey, boolean> {
  // v0.4: a Need component is reliable if any of its indicators used a tract figure
  // (flag null / cv_undefined_zero), not a county fallback.
  const out = {} as Record<NeedKey, boolean>;
  for (const k of KEYS) {
    out[k] = COMP[k].some((field) => {
      const f = flags.find((x) => x.field === field);
      if (!f) return false;
      return f.used === "tract figure";
    });
  }
  return out;
}

function resolveHudMfi(intake: ProjectIntake, reasons: NotScorableReason[]): number | null {
  if (intake.hud_mfi && intake.hud_mfi.value > 0 && intake.hud_mfi.source) {
    return intake.hud_mfi.value;
  }
  const listed = hudMfiForCounty(intake.county_fips);
  if (listed != null) return listed;
  const units = (intake.units?.UH ?? 0) + (intake.units?.H ?? 0) + (intake.units?.PH ?? 0);
  if (units > 0 || (intake.existing_homes && intake.existing_homes.status === "known")) {
    reasons.push({
      code: "AMI_MISSING",
      detail: `No HUD MFI on file for county ${intake.county_fips}, and intake did not supply a cited hud_mfi. Atlanta MFI was not applied.`,
    });
  }
  return null;
}

export function scoreProject(rawIntake: unknown, opts: ScoreOptions = {}): ScoreResult {
  const disclaimer = EDUCATIONAL_DISCLAIMER;
  const now = opts.now ?? todayIso();
  const common = {
    formula_version: FORMULA_VERSION,
    disclaimer,
    current: true as boolean,
    data_outdated: [] as string[],
    run_label: "PROJECT" as const,
  };

  const checked = validateIntake(rawIntake);
  if (checked.reasons.length) {
    return { status: "NOT_SCORABLE", ...common, reasons: checked.reasons, tract_geoid: (rawIntake as any)?.tract_geoid, county_fips: (rawIntake as any)?.county_fips };
  }
  const intake = checked.intake!;
  const reasons: NotScorableReason[] = [];

  const rec = buildRecord(intake);
  const chosen = chooseIndicators(rec.geoid, rec.county_fips);
  reasons.push(...chosen.reasons);

  const hudMfi = resolveHudMfi(intake, reasons);
  let saleNotes: ReturnType<typeof saleClassificationNotes> | undefined;
  if (hudMfi != null && rec.rents.length) {
    rec.units = applyRentRetier(rec.units, rec.rents, hudMfi);
    rec.total_units = rec.units.UH + rec.units.H + rec.units.PH;
  }
  if (hudMfi != null && rec.sale_bands.length) {
    rec.units = applySaleRetier(rec.units, rec.sale_bands, hudMfi);
    rec.total_units = rec.units.UH + rec.units.H + rec.units.PH;
    saleNotes = saleClassificationNotes(rec.sale_bands, hudMfi);
  }

  // Freshness: sources this run actually uses
  const used = ["ACS5", "LODES"];
  if (rec.total_units > 0) used.push("BPS", "HUD_MFI");
  if (rec.uses.length) used.push("QCEW", "CBECS");
  const fresh = freshnessFlags(used, now);

  if (reasons.length) {
    return {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons,
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    };
  }

  if (valsMissing(chosen.vals)) {
    return {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons: [{ code: "NEED_MISSING", detail: "indicator values incomplete" }],
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    };
  }

  const needs = needFromVals(chosen.vals);
  const { eff, notes, demolition, vj } = effects(rec, chosen.vals, rec.county_fips, reasons);
  if (reasons.length) {
    return {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons,
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    };
  }

  const reliable = reliableFromFlags(chosen.flags);
  const { W } = weightsFromNeeds(needs, reliable);
  const raw = rawScore(W, eff);
  const al = alignment(eff, needs, reliable);
  const acap = al.aligned || !ALIGN_ON ? new Frac(100) : ALIGN_CAP;
  // trap cap (v0.3 continuous guard, using UH count / verified jobs)
  const uh = rec.units.UH;
  let capv = new Frac(100);
  if (rec.total_units > 0 && uh > 0) {
    // simplified v0.3 trap using unit UH share and jobs per UH (analysis). For-sale UH comes from mortgage affordability (Decision 6).
    const s = new Frac(uh).div(rec.total_units);
    const a = s.sub(SHARE_BAND[0]).div(SHARE_BAND[1].sub(SHARE_BAND[0])).clamp(0, 1);
    const j = uh > 0 ? vj.div(uh) : ZERO;
    const b = SHARE_BAND[0] && JOBS_BAND[1].sub(j).div(JOBS_BAND[1].sub(JOBS_BAND[0])).clamp(0, 1);
    capv = new Frac(100).sub(new Frac(100 - TRAP_CAP).mul(a).mul(b));
  }
  const engine = raw.lt(capv) ? raw : capv;
  const engine2 = engine.lt(acap) ? engine : acap;
  const engineScore = Number(engine2.floor());
  const preview = Math.min(engineScore, PREVIEW_CAP); // unsigned intake (NG1)

  const outdated = fresh.outdated;
  return {
    status: "OK",
    formula_version: FORMULA_VERSION,
    disclaimer,
    current: outdated.length === 0,
    data_outdated: outdated,
    data_outdated_label: fresh.label,
    tract_geoid: rec.geoid,
    county_fips: rec.county_fips,
    as_of: rec.as_of,
    scored_at: now,
    score: preview,
    score_engine: opts.includeEngineScore ? engineScore : undefined,
    aligned: al.code,
    needs: objDec(needs),
    effects: objDec(eff),
    weights: objDec(W),
    indicator_flags: chosen.flags,
    demolition,
    notes: { ...notes, hud_mfi: hudMfi ?? null, sale_classification: saleNotes ?? null, alignment: al, preview_cap: PREVIEW_CAP, unsigned_preview: true },
    run_label: "PROJECT",
  };
}

function objDec(o: Record<string, Frac>): Record<NeedKey, string> {
  const out = {} as Record<NeedKey, string>;
  for (const k of KEYS) out[k] = o[k].toDec(6);
  return out;
}

function valsMissing(vals: Record<string, Frac>): boolean {
  const need = ["pre1970", "othervac", "commute45", "jobs_per_worker", "rentburden", "crowd", "mp", "poverty", "medval", "medhh", "jobs", "res_workers", "workers_per_unit"];
  return need.some((k) => !vals[k]);
}

// silence unused import if any
void LOCK_AMI;
void UH_BAND;
void UNLOCK_BAND;
void NG2_ON;
void RENT_SHARE_OF_INCOME;
void TIER_H_MAX;
void TIER_UH_MAX;
