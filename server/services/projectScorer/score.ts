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
  COMMERCIAL_COST_CATEGORY,
  COMMERCIAL_COST_POINT,
  COMMERCIAL_COST_NEEDED_MESSAGE,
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
  HOMEOWNERS_INSURANCE_RATE_JUDGMENT,
  PENDING_METHOD_IDS,
  PENDING_METHOD_DETAILS,
  AS_OF_MIN,
  sfPerWorkerForUse,
  useClassSpec,
  resolveUseClass,
  UPLIFT_FULL,
  WAGE_HI,
  WAGE_LO,
  W_MAX,
  W_MIN,
  type NeedKey,
} from "./params.ts";
import { buildRecord, type BuiltRecord } from "./buildRecord.ts";
import { applyMixedRetier, loadMortgageRates, saleClassificationNotes, type MortgageRates } from "./mortgage.ts";
import { netTierDemolition } from "./demolition.ts";
import {
  assessorLinkForFips,
  commercialCostFor,
  countyTaxRate,
  hudForProject,
  isGeorgia,
  loadScorerData,
  pmmsPin,
  premiumHousingForTract,
  qcewPay,
  resolveQcewIndustry,
  stateFipsOf,
} from "./loadData.ts";
import { evaluateSizeClass, type SizeClassResult } from "./jobsize.ts";
import { echoProvenance, hasSyntheticSource } from "./provenance.ts";
import { chooseIndicators, freshnessFlags, indicatorRanks, percentileRank, todayIso } from "./reference.ts";
import type {
  NotScorableReason,
  ProjectIntake,
  ScoreOptions,
  ScoreResult,
} from "./types.ts";
import { buildRunId, buildRunTrace, claimsCheck, fig, RunIdCollisionError, RunRegistryNotDurableError, UNSPECIFIED_PROJECT_ID, calendarStamp, type ClaimedFigure } from "./claims.ts";
import { validateIntake } from "./validate.ts";
import { premiumReading } from "./premium.ts";

function needFromVals(vals: Record<string, Frac>, stateFips: string): Record<NeedKey, Frac> {
  const ranks = indicatorRanks(stateFips);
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
  let usedSourcedJobs = false;
  if (rec.uses.length) {
    const wstarNum = qcewPay(countyFips, "10");
    if (wstarNum == null) {
      reasons.push({
        code: "QCEW_MISSING",
        detail: `No QCEW average pay for county ${countyFips}. Cherokee QCEW is not used for another county.`,
      });
    } else {
      usedQcew = true;
      const wstar = new Frac(wstarNum);
      for (const u of rec.uses) {
        const spec = useClassSpec(u.use_class)!;
        const resolved = resolveQcewIndustry(countyFips, u.use_class);
        if (!resolved.ok) {
          reasons.push({ code: resolved.code, detail: resolved.detail });
          continue;
        }
        const pay = qcewPay(countyFips, resolved.industry);
        if (pay == null) {
          reasons.push({ code: "QCEW_MISSING", detail: `industry ${resolved.industry} in county ${countyFips}` });
          continue;
        }
        let v: Frac;
        let jobsLabel: string | undefined;
        if (!spec.needs_cbecs_density) {
          // Manufacturing (and any future no-CBECS class): sourced project count, no invented density cap.
          usedSourcedJobs = true;
          v = new Frac(String(u.claimed_jobs ?? 0));
          jobsLabel = "jobs as stated by the project";
        } else {
          const spw = sfPerWorkerForUse(u.use_class, data.cbecs);
          if (spw == null || spw <= 0) {
            reasons.push({ code: "CBECS_MISSING", detail: spec.cbecs });
            continue;
          }
          usedCbecs = true;
          const cap = new Frac(String(u.sqft)).div(spw);
          const claimed = new Frac(String(u.claimed_jobs ?? 0));
          v = claimed.lt(cap) ? claimed : cap;
        }
        vj = vj.add(v);
        const wi = new Frac(pay).div(wstar);
        const credit = wi.sub(WAGE_LO).div(WAGE_HI.sub(WAGE_LO)).clamp01();
        const row: Record<string, unknown> = {
          id: u.id,
          use_class: u.use_class,
          qcew_industry: resolved.industry,
          verified_jobs: v.toDec(6),
          wage_index: wi.toDec(4),
          credit: credit.toDec(4),
          forrester_age: "New Enterprise when this is new construction; not classified by industry. Reuse keeps existing stock (S_REUSE).",
        };
        if (resolved.note) row.qcew_industry_note = resolved.note;
        if (jobsLabel) {
          row.jobs_label = jobsLabel;
          const src = (u as { job_count_source?: unknown }).job_count_source;
          if (src) row.job_count_source = src;
        }
        usesOut.push(row);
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

  let demolition: Record<string, unknown> | undefined;

  // Wage-mix Effect D: verified-job-weighted wage credit (v0.2.2).
  let ED = ZERO;
  if (rec.uses.length && !reasons.some((r) => r.code === "QCEW_MISSING" || r.code === "CBECS_MISSING" || r.code === "OFFICE_QCEW_UNDISCLOSED" || r.code === "JOB_DATA_SUPPRESSED")) {
    const wstarNum = qcewPay(countyFips, "10")!;
    const wstar = new Frac(wstarNum);
    let creditSum = ZERO;
    let jobSum = ZERO;
    for (const u of rec.uses) {
      const spec = useClassSpec(u.use_class)!;
      const resolved = resolveQcewIndustry(countyFips, u.use_class);
      const pay = qcewPay(countyFips, resolved.ok ? resolved.industry : spec.qcew)!;
      let v: Frac;
      if (!spec.needs_cbecs_density) {
        v = new Frac(String(u.claimed_jobs ?? 0));
      } else {
        const spw = sfPerWorkerForUse(u.use_class, data.cbecs);
        if (spw == null) continue;
        const cap = new Frac(String(u.sqft)).div(spw);
        const claimed = new Frac(String(u.claimed_jobs ?? 0));
        v = claimed.lt(cap) ? claimed : cap;
      }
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
  // Daniel t928u: nonresidential cap = RES_CAP_MULT x sum(sqft_u x own-county sourced cost for the use's
  // category). Any use without a sourced cost -> COMMERCIAL_COST_NEEDED and NO commercial capital
  // component (fmvNon = 0). No default, national or neighboring-area number exists.
  const nonresSf = rec.uses.reduce((s, u) => s + u.sqft, 0);
  const commercialCost = commercialCostBlock(rec.uses, countyFips);
  const capNon = commercialCost.cap_usd;
  const fmvRes = rec.valuation_res.lt(capRes) || capRes.isZero() && tu === 0 ? rec.valuation_res : minFrac(rec.valuation_res, capRes);
  const fmvNon =
    nonresSf === 0 ? rec.valuation_nonres : commercialCost.status !== "sourced" || !capNon ? ZERO : minFrac(rec.valuation_nonres, capNon);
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
    ...(nonresSf > 0 ? { commercial_cost: { ...commercialCost, cap_usd: capNon ? capNon.toDec(2) : null } } : {}),
  };
  return { eff, notes, demolition, usedQcew, usedCbecs, vj, commercialCost: nonresSf > 0 ? commercialCost : null };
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

function resolveHudMfi(
  intake: ProjectIntake,
  reasons: NotScorableReason[],
  notes: Record<string, unknown>
): number | null {
  const hud = hudForProject(intake.county_fips, intake.tract_geoid);
  const listed = hud.mfi;
  if (listed != null) {
    if (intake.hud_mfi && intake.hud_mfi.value > 0) {
      notes.hud_mfi_intake_ignored = {
        value: intake.hud_mfi.value,
        source: intake.hud_mfi.source,
        note: "Pinned county HUD MFI was used; the intake figure was ignored and did not override the file value.",
      };
    }
    notes.hud_mfi_source = isGeorgia(intake.county_fips) ? "pinned county file" : "HUD FY2026 Section 8 income limits (Section8-FY26.xlsx)";
    notes.hud_mfi_basis = { basis: hud.basis, area_code: hud.area_code ?? null, area_name: hud.area_name ?? null, towns: hud.towns ?? null };
    return listed;
  }
  if (intake.hud_mfi && intake.hud_mfi.value > 0 && intake.hud_mfi.source) {
    notes.hud_mfi_source = "intake (cited)";
    return intake.hud_mfi.value;
  }
  const units = (intake.units?.UH ?? 0) + (intake.units?.H ?? 0) + (intake.units?.PH ?? 0);
  if (units > 0 || (intake.existing_homes && intake.existing_homes.status === "known")) {
    reasons.push({
      code: "AMI_MISSING",
      detail: isGeorgia(intake.county_fips)
        ? `No HUD MFI on file for county ${intake.county_fips}, and intake did not supply a cited hud_mfi. Atlanta MFI was not applied.`
        : `No single HUD FY2026 area for county ${intake.county_fips} / tract ${intake.tract_geoid} (${hud.null_reason ?? hud.basis}), and intake did not supply a cited hud_mfi. No other area was applied.`,
    });
  }
  return null;
}

function attachAssessor<T extends { county_fips?: string }>(out: T): T {
  const fips = out.county_fips;
  if (!fips) return out;
  return { ...out, assessor: assessorLinkForFips(fips) };
}


function collectFigures(out: Record<string, any>, raw: unknown, countyFips?: string): ClaimedFigure[] {
  const figs: ClaimedFigure[] = [];
  const cty = String(countyFips || (raw as any)?.county_fips || "unknown");
  if (out.status !== "OK") return figs;
  figs.push(fig("score", out.score, "computed from cited inputs using the v0.4 project-scorer formula (see pending_methods and other figures for component sources)", cty, true, "computed"));
  if (out.score_engine != null) {
    figs.push(fig("score_engine", out.score_engine, "computed engine score (analysis-only, not public copy)", cty, true, "computed"));
  }
  for (const k of KEYS) {
    figs.push(fig(`needs.${k}`, out.needs?.[k], "computed Need from ACS/LODES percentile ranks (v0.4)", cty, true, "computed"));
    figs.push(fig(`effects.${k}`, out.effects?.[k], "computed Effect from the project record and cited inputs (v0.4)", cty, true, "computed"));
    figs.push(fig(`weights.${k}`, out.weights?.[k], "computed Need weights (v0.4 bounded allocation)", cty, true, "computed"));
  }
  if (out.notes?.hud_mfi != null) {
    const intakeSrc = (raw as any)?.hud_mfi?.source;
    const fromIntake = out.notes.hud_mfi_source === "intake (cited)";
    figs.push(fig(
      "notes.hud_mfi",
      out.notes.hud_mfi,
      fromIntake
        ? `project-stated: ${intakeSrc || "cited intake hud_mfi"}`
        : String(cty).startsWith("13")
          ? "HUD FY2026 income limits, pinned in ga_hud_mfi.json for listed county FIPS"
          : `HUD FY2026 Section 8 income limits (huduser.gov Section8-FY26.xlsx), ${out.notes?.hud_mfi_basis?.area_code ?? "own HUD area"}`,
      cty,
      !fromIntake,
      fromIntake ? "project-stated" : undefined
    ));
  }
  const sc = out.notes?.sale_classification;
  if (sc) {
    figs.push(fig("notes.sale_classification.pmms_rate", sc.pmms_rate, `Freddie Mac PMMS 30-year as of ${sc.pmms_rate_date}; ${sc.pmms_source}`, "national", true, "national series"));
    figs.push(fig("notes.sale_classification.property_tax_rate", sc.property_tax_rate, sc.property_tax_source, cty, true, "ACS estimate"));
    figs.push(fig("notes.sale_classification.insurance_rate", sc.insurance_rate, sc.insurance_note, cty, true, "judgment"));
    for (let i = 0; i < (sc.bands || []).length; i++) {
      figs.push(fig(`notes.sale_classification.bands.${i}.monthly_housing_cost`, sc.bands[i].monthly_housing_cost, "computed P&I plus county tax plus judgment insurance plus PMI estimate (cited) from the project-stated sale price and cited rate sources", cty, true, "computed"));
    }
  }
  if (out.notes?.county_tax_rate?.rate != null) {
    figs.push(fig("notes.county_tax_rate.rate", out.notes.county_tax_rate.rate, out.notes.county_tax_rate.source, cty, true, "ACS estimate"));
  }
  for (const b of (out.notes?.job_size_class_benchmark ?? []) as SizeClassResult[]) {
    if (b.U != null) figs.push(fig(`notes.job_size_class_benchmark.${b.use_id}.U`, b.U, `Census CBP 2023 (${b.basis === "county" ? "cbp23co" : "cbp23st"}), NAICS ${b.naics_key}, largest published size class upper bound${b.basis === "county" ? "" : "; state-level fallback, not county data"}`, b.basis === "county" ? cty : stateFipsOf(cty), true, "computed"));
    if (b.emp != null) figs.push(fig(`notes.job_size_class_benchmark.${b.use_id}.emp`, b.emp, `Census CBP 2023, NAICS ${b.naics_key}, March 2023 employment (noise flag ${b.emp_nf})`, b.basis === "county" ? cty : stateFipsOf(cty), true, b.basis === "county" ? "CBP 2023 county" : "CBP 2023 state (state-level fallback, not county data)"));
  }
  if (out.notes?.verified_jobs != null) {
    figs.push(fig("notes.verified_jobs", out.notes.verified_jobs, "computed from project-stated job counts and/or CBECS 2018 Table B16 density caps, with BLS QCEW CY2025 annual average pay (own_code 5) for the project's own county", cty, true, "computed"));
  }
  const prr = out.notes?.premium_housing?.reading;
  if (prr && prr.status === "OK") {
    figs.push(fig("notes.premium_housing.reading.measure", Number(prr.measure.toFixed(6)), "ln(ACS 2020-2024 management/professional share / county top-band premium share), Modeler r2 item 4(a)", cty, true, "computed"));
    if (prr.housing_premium != null) figs.push(fig("notes.premium_housing.reading.housing_premium", Number(prr.housing_premium.toFixed(6)), "Forrester bar 0.60 z(measure) - 0.40 z(vacancy), own-state tract peers pop>=300 (ACS 2020-2024)", cty, true, "computed"));
  }
  if (out.notes?.premium_housing?.premium_share != null) {
    figs.push(fig("notes.premium_housing.premium_share", out.notes.premium_housing.premium_share, "ACS 5-year 2020-2024 B25075 and B25063, county 80th-percentile top bands (cutoff is JUDGMENT)", cty, true, "judgment"));
  }
  if (out.demolition && out.demolition.applied) {
    const d = out.demolition;
    figs.push(fig("demolition.l_frac", d.l_frac, "computed net-by-tier scarcity loss (BOC policy [NEW-METHOD]; ACS 2020-2024 B25063/B25075 vs the project HUD MFI; B25002 vacancy)", cty, true, "judgment"));
    figs.push(fig("demolition.weighted_loss", d.weighted_loss, "computed net-by-tier scarcity loss (BOC policy [NEW-METHOD])", cty, true, "judgment"));
    figs.push(fig("demolition.effect_C_scale", d.effect_C_scale, "computed Effect C scale from net-by-tier scarcity (BOC policy [NEW-METHOD])", cty, true, "judgment"));
  }
  const av = (raw as any)?.assessed_value;
  if (av != null) {
    const src = (raw as any)?.assessed_value_source?.source;
    figs.push(fig("intake.assessed_value", av, `project-stated: ${src || "assessed value"}`, cty, false, "project-stated"));
  }
  return figs;
}

/** Daniel t928u: sourced commercial cost per use, own county only. */
export function commercialCostBlock(uses: { id: string; use_class: string; sqft: number }[], countyFips: string) {
  const rows: Record<string, unknown>[] = [];
  const missing: string[] = [];
  let cap = ZERO;
  for (const u of uses) {
    if (!(u.sqft > 0)) continue;
    const cls = resolveUseClass(u.use_class);
    const category = Object.hasOwn(COMMERCIAL_COST_CATEGORY, cls) ? COMMERCIAL_COST_CATEGORY[cls] : null;
    const row = category ? commercialCostFor(countyFips, category) : null;
    if (!row) {
      missing.push(`${u.id} (${cls}${category ? ` -> ${category}` : ": no RLB category"})`);
      rows.push({ use_id: u.id, use_class: cls, category, sourced: false });
      continue;
    }
    const perSf = row[COMMERCIAL_COST_POINT];
    cap = cap.add(RES_CAP_MULT.mul(u.sqft).mul(new Frac(String(perSf))));
    rows.push({
      use_id: u.id, use_class: cls, category, sqft: u.sqft, usd_per_sf: perSf, point: COMMERCIAL_COST_POINT,
      range_usd_per_sf: [row.low_usd_per_sf, row.high_usd_per_sf], area: row.area, area_rule: row.area_rule,
      citation: { publisher: row.publisher, table: row.table, url: row.url, vintage: row.vintage, accessed: row.accessed, sha256: row.source_sha256 },
      sourced: true,
    });
  }
  if (missing.length) {
    return {
      status: "COMMERCIAL_COST_NEEDED" as const,
      flag: "COMMERCIAL_COST_NEEDED",
      message: COMMERCIAL_COST_NEEDED_MESSAGE,
      detail: `No sourced commercial construction cost for county ${countyFips}: ${missing.join("; ")}. No commercial capital component is scored; no default, national or neighboring-area value is used.`,
      uses: rows,
      cap_usd: null as Frac | null,
    };
  }
  return { status: "sourced" as const, flag: null, message: null, detail: null, uses: rows, cap_usd: cap as Frac | null };
}

/** Daniel S17 (t934u): the run number is allocated only after the intake passes validation. */
export const RUN_ID_NOT_ALLOCATED =
  "NOT_ALLOCATED: the intake was rejected before it passed validation, so no run number was allocated and run_registry was not touched (Daniel S17)";

/** True when validateIntake rejects the intake. Such requests must never allocate a run number (S17). */
export function intakeRejected(raw: unknown, now: string = todayIso()): boolean {
  const v = validateIntake(raw, now);
  if (v.reasons.length) return true;
  return v.intake!.as_of > now; // the as_of upper bound is applied in scoreProject (BAD_DATE)
}

function emit(raw: unknown, now: string, opts: ScoreOptions, out: Record<string, any>, allocate = true): ScoreResult {
  const withAssessor = attachAssessor(out);
  let trace: { run_id: string | null } & ReturnType<typeof buildRunTrace>;
  try {
    trace = allocate ? buildRunId(raw, now, opts.preallocatedRun) : { run_id: null, ...buildRunTrace(raw, now) };
  } catch (err) {
    if (err instanceof RunRegistryNotDurableError) {
      const stamp = calendarStamp(now);
      return attachAssessor({
        status: "NOT_SCORABLE",
        formula_version: withAssessor.formula_version,
        disclaimer: withAssessor.disclaimer,
        current: withAssessor.current,
        data_outdated: withAssessor.data_outdated,
        data_outdated_label: withAssessor.data_outdated_label,
        reasons: [...(withAssessor.reasons || []), { code: "RUN_REGISTRY_NOT_DURABLE", detail: err.message }],
        tract_geoid: withAssessor.tract_geoid,
        county_fips: withAssessor.county_fips,
        pending_methods: withAssessor.pending_methods,
        run_id: `${UNSPECIFIED_PROJECT_ID}-${stamp}-r00`,
        trace_id: "run-registry-not-durable",
        label: "UNSET",
        run_label: "UNSET",
        figures: [],
        claims_check: "fail",
      }) as ScoreResult;
    }
    if (err instanceof RunIdCollisionError) {
      const stamp = calendarStamp(now);
      return attachAssessor({
        status: "NOT_SCORABLE",
        formula_version: withAssessor.formula_version,
        disclaimer: withAssessor.disclaimer,
        current: withAssessor.current,
        data_outdated: withAssessor.data_outdated,
        data_outdated_label: withAssessor.data_outdated_label,
        reasons: [...(withAssessor.reasons || []), { code: "RUN_ID_COLLISION", detail: err.message }],
        tract_geoid: withAssessor.tract_geoid,
        county_fips: withAssessor.county_fips,
        pending_methods: withAssessor.pending_methods,
        run_id: `${UNSPECIFIED_PROJECT_ID}-${stamp}-r00`,
        trace_id: "run-id-collision",
        label: "UNSET",
        run_label: "UNSET",
        figures: [],
        claims_check: "fail",
      }) as ScoreResult;
    }
    throw err;
  }
  const rk = (raw as any)?.run_kind;
  let label = rk === "PROJECT" || rk === "ANALOG" ? rk : "UNSET";
  let label_forced: string | undefined;
  // Daniel (8:36 AM): a synthetic source forces ANALOG.
  if (hasSyntheticSource(raw) && label === "PROJECT") {
    label_forced = `label forced to ANALOG: provenance has a synthetic source (run_kind was ${label})`;
    label = "ANALOG";
  }
  let figures = collectFigures(withAssessor, raw, withAssessor.county_fips);
  if (opts._testIncompleteClaim) {
    figures = [...figures, { path: "test.incomplete", value: 1, source: "", county: withAssessor.county_fips || "unknown", estimate: true }];
  }
  let check = claimsCheck(figures);
  if (label === "UNSET") check = { ok: false, missing: [...check.missing, "label"] };
  const meta = {
    run_id: trace.run_id,
    ...(trace.run_id === null ? { run_id_status: RUN_ID_NOT_ALLOCATED } : {}),
    trace_id: trace.trace_id,
    label,
    run_label: label,
    figures,
    claims_check: (check.ok ? "pass" : "fail") as "pass" | "fail",
    run_trace: {
      input_hash: trace.input_hash,
      manifest_hash: trace.manifest_hash,
      code_ref: trace.code_ref,
      trace_id: trace.trace_id,
    },
    provenance: echoProvenance(raw),
    ...(label_forced ? { label_forced } : {}),
  };
  if (withAssessor.status === "OK" && !check.ok) {
    return attachAssessor({
      status: "NOT_SCORABLE",
      formula_version: withAssessor.formula_version,
      disclaimer: withAssessor.disclaimer,
      current: withAssessor.current,
      data_outdated: withAssessor.data_outdated,
      data_outdated_label: withAssessor.data_outdated_label,
      reasons: [{ code: "CLAIMS_CHECK_FAILED", detail: `one or more figures are missing source, county, or estimate: ${check.missing.join(", ")}` }],
      tract_geoid: withAssessor.tract_geoid,
      county_fips: withAssessor.county_fips,
      ...meta,
      run_label: label,
    }) as ScoreResult;
  }
  return { ...withAssessor, ...meta } as ScoreResult;
}

export function scoreProject(rawIntake: unknown, opts: ScoreOptions = {}): ScoreResult {
  const disclaimer = EDUCATIONAL_DISCLAIMER;
  const now = opts.now ?? todayIso();
  const common = {
    formula_version: FORMULA_VERSION,
    disclaimer,
    current: true as boolean,
    data_outdated: [] as string[],
  };

  const checked = validateIntake(rawIntake, now);
  if (checked.reasons.length) {
    return emit(rawIntake, now, opts, {
      status: "NOT_SCORABLE",
      ...common,
      reasons: checked.reasons,
      tract_geoid: (rawIntake as any)?.tract_geoid,
      county_fips: (rawIntake as any)?.county_fips,
      tract_disclosure: (rawIntake as any)?._tract_disclosure,
      pending_methods: checked.usedImplausibleFloor ? [PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT] : undefined,
    }, false);
  }
  const intake = checked.intake!;
  const reasons: NotScorableReason[] = [];

  // S2: as_of must be at or before the (injectable) calendar date, and on or after the data vintage start.
  if (intake.as_of > now) {
    reasons.push({ code: "BAD_DATE", detail: `as_of ${intake.as_of} is after the calendar date ${now}` });
  }
  if (intake.as_of < AS_OF_MIN) {
    reasons.push({ code: "BAD_DATE", detail: `as_of ${intake.as_of} is before the pinned data vintage start ${AS_OF_MIN}` });
  }

  const rec = buildRecord(intake);
  const chosen = chooseIndicators(rec.geoid, rec.county_fips);
  reasons.push(...chosen.reasons);

  const extraNotes: Record<string, unknown> = {};
  const hudMfi = resolveHudMfi(intake, reasons, extraNotes);

  let rates: MortgageRates | null = null;
  const needsMortgage = (intake.tenure === "for_sale" || intake.tenure === "mixed") && rec.sale_bands.length > 0;
  const needsDemoScarcity = rec.existing.count > 0 && rec.site_action !== "adaptive_reuse";
  if (needsMortgage || needsDemoScarcity) {
    const tax = countyTaxRate(rec.county_fips);
    if (!tax) {
      reasons.push({
        code: "COUNTY_TAX_RATE_NEEDED",
        detail: `county tax rate needed (no ACS B25103/B25077 effective rate on file for ${rec.county_fips}; another county was not used)`,
      });
    } else {
      rates = loadMortgageRates(new Frac(String(tax.effective_rate)), HOMEOWNERS_INSURANCE_RATE_JUDGMENT);
    }
  }

  let saleNotes: ReturnType<typeof saleClassificationNotes> | undefined;
  if (hudMfi != null && (rec.rents.length || rec.sale_bands.length)) {
    rec.units = applyMixedRetier(rec.units, rec.rents, rec.sale_bands, hudMfi, rates);
    rec.total_units = rec.units.UH + rec.units.H + rec.units.PH;
    if (rates && rec.sale_bands.length) {
      saleNotes = saleClassificationNotes(rec.sale_bands, hudMfi, rates, rec.county_fips);
    }
  }

  // SCB-20261201: CBP 2023 size-class benchmark on the CLAIMED count, every use with a claim.
  // Flags never change status, score or verified jobs. Wages still come from QCEW and still
  // fail closed in effects() when the project's own county cell is missing or suppressed.
  const sizeClass: SizeClassResult[] = [];
  for (const u of rec.uses) {
    if (u.claimed_jobs == null) continue;
    sizeClass.push(evaluateSizeClass(rec.county_fips, u as any));
  }
  if (sizeClass.length) extraNotes.job_size_class_benchmark = sizeClass;
  const sizeFlagged = sizeClass.some((x) => x.flags.length > 0);

  // Freshness: sources this run actually uses
  const ga = isGeorgia(rec.county_fips);
  const used = ga ? ["ACS5", "LODES"] : ["ACS5_US", "LODES_US"];
  if (rec.total_units > 0) used.push(ga ? "BPS" : "BPS_US", ga ? "HUD_MFI" : "HUD_MFI_US");
  if (rec.uses.length) used.push("QCEW", "CBECS");
  if (sizeClass.length) used.push("CBP");
  if (rates) used.push("PMMS", ga ? "ACS_TAX" : "ACS_TAX_US");
  const fresh = freshnessFlags(used, now);
  if (fresh.unknownVintage.length) {
    reasons.push({
      code: "DATA_VINTAGE_UNKNOWN",
      detail: "data outdated: vintage unknown",
    });
  }

  if (reasons.length) {
    // S17: an as_of after the calendar date is an intake validation failure -> no run number.
    const allocate = !reasons.some((r) => r.code === "BAD_DATE");
    return emit(rawIntake, now, opts, {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons,
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    }, allocate);
  }

  if (valsMissing(chosen.vals)) {
    return emit(rawIntake, now, opts, {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons: [{ code: "NEED_MISSING", detail: "indicator values incomplete" }],
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    });
  }

  const needs = needFromVals(chosen.vals, stateFipsOf(rec.county_fips));
  const { eff, notes, vj, commercialCost } = effects(rec, chosen.vals, rec.county_fips, reasons);
  if (reasons.length) {
    return emit(rawIntake, now, opts, {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons,
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    });
  }

  const demo = netTierDemolition({
    siteAction: rec.site_action,
    existingBands: rec.existing.bands,
    existingCount: rec.existing.count,
    newUnits: rec.units,
    tractGeoid: rec.geoid,
    mfi: hudMfi,
    rates,
  });
  reasons.push(...demo.reasons);
  if (reasons.length) {
    return emit(rawIntake, now, opts, {
      status: "NOT_SCORABLE",
      ...common,
      current: fresh.outdated.length === 0,
      data_outdated: fresh.outdated,
      data_outdated_label: fresh.label,
      reasons,
      tract_geoid: rec.geoid,
      county_fips: rec.county_fips,
      indicator_flags: chosen.flags,
    });
  }
  if (demo.demolition && demo.demolition.applied) {
    eff.C = eff.C.mul(demo.scale).floor6().clamp01();
  }
  const demolition = rec.existing.count || rec.site_action === "adaptive_reuse"
    ? { ...demo.demolition, category_counts: rec.existing.category_counts, proposed_units: rec.total_units }
    : undefined;

  const pending_methods: string[] = [];
  if (demolition && (demolition as any).applied !== false && rec.existing.count > 0 && rec.site_action !== "adaptive_reuse") {
    pending_methods.push(PENDING_METHOD_IDS.DEMOLITION_NET_TIER_SCARCITY);
  }
  if (rec.site_action === "adaptive_reuse" && rec.existing.count > 0) {
    pending_methods.push(PENDING_METHOD_IDS.DEMOLITION_NET_TIER_SCARCITY);
  }
  if (rates) {
    pending_methods.push(PENDING_METHOD_IDS.HOMEOWNERS_INSURANCE_RATE_JUDGMENT);
    pending_methods.push(PENDING_METHOD_IDS.PMI_RATE_ESTIMATE);
  }
  if (sizeFlagged) pending_methods.push(PENDING_METHOD_IDS.JOB_COUNT_SIZE_CLASS_REVIEW);
  if (!ga) pending_methods.push(PENDING_METHOD_IDS.RANK_UNIVERSE_OWN_STATE);
  if (demolition && (demolition as any).applied === true) pending_methods.push(PENDING_METHOD_IDS.DEMOLITION_CROSS_TIER_NETTING_PENDING);
  // Label flagged uses (SCB-20261201 section 3).
  for (const row of (notes.uses as Record<string, unknown>[]) ?? []) {
    const b = sizeClass.find((x) => x.use_id === row.id);
    if (b && b.flags.length) row.jobs_label = b.label;
    else if (b && !row.jobs_label) row.jobs_label = b.label;
  }
  const nonresSfUsed = rec.uses.reduce((s, u) => s + (u.sqft || 0), 0);
  if (nonresSfUsed > 0) pending_methods.push(PENDING_METHOD_IDS.COMMERCIAL_COST_MAPPING_JUDGMENT);
  if (checked.usedImplausibleFloor) pending_methods.push(PENDING_METHOD_IDS.IMPLAUSIBLE_VALUE_FLOOR_JUDGMENT);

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
  return emit(rawIntake, now, opts, {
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
    ...(sizeFlagged ? { review_status: "FLAGGED_FOR_REVIEW" as const } : {}),
    aligned: al.code,
    needs: objDec(needs),
    effects: objDec(eff),
    weights: objDec(W),
    indicator_flags: chosen.flags,
    demolition,
    pending_methods,
    ...(commercialCost && commercialCost.flag ? { flags: [commercialCost.flag], commercial_cost_message: commercialCost.message } : {}),
    pending_method_details: Object.fromEntries(pending_methods.filter((id) => PENDING_METHOD_DETAILS[id]).map((id) => [id, PENDING_METHOD_DETAILS[id]!])),
    tract_disclosure: (intake as any)._tract_disclosure,
    notes: {
      ...notes,
      ...extraNotes,
      hud_mfi: hudMfi ?? null,
      sale_classification: saleNotes ?? null,
      alignment: al,
      preview_cap: PREVIEW_CAP,
      unsigned_preview: true,
      premium_housing: (() => {
        const p = premiumHousingForTract(rec.geoid);
        return p ? { ...p, reading: premiumReading(rec.geoid) } : { reading: premiumReading(rec.geoid) };
      })(),
      county_tax_rate: rates
        ? { rate: rates.taxRate.toDec(6), source: "ACS 5-year 2020-2024 B25103/B25077 official county medians" }
        : null,
    },
    run_label: "PROJECT",
  });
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
