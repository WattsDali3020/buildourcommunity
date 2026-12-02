#!/usr/bin/env python3
"""Forrester Urban Dynamics scoring engine (stdlib only, deterministic, no network).

Input : data/ri/ri_municipalities.json  (every value carries provenance)
Output: data/ri/ri_scores.json

MODEL (all choices are explicit constants/tables below; nothing is learned or random)
  1. FEATURES  - named ratios/shares computed from named raw inputs (FEATURES table).
  2. PEER NORMALISATION (statewide RI peer set = all municipalities with a non-null feature value)
       z    = (x - mean) / population_sd            (sd == 0 -> z = 0)
       pct  = 100 * (n_less + 0.5 * n_equal) / n    (mid-rank percentile, 0..100)
  3. NINE DEMAND BARS (Forrester stocks)   bar = clip( sum_i(w_i * s_i * z_i) / sum_i(w_i) / 2 , -1, +1 )
       i over components whose feature is available; s_i = +-1.  +1 = demand exceeds supply (surplus), -1 = deficit.
       z of +-2 sd maps to +-1.   Each bar has a POLARITY: +1 means surplus is healthy growth pressure,
       -1 means surplus is stress (declining industry, underemployed housing/labor).  signed = score * polarity.
       status: green if signed >= +0.25, red if signed <= -0.25, else yellow.
  4. FEEDBACK RING (8 items)   score = sum_i(w_i * p_i) / sum_i(w_i)   with p_i = pct (s_i=+1) or 100-pct (s_i=-1), 0..100.
       direction 'good' = higher score is better; 'bad' = higher score is worse.  goodness g = score (good) or 100-score (bad).
       status: green if g >= 60, red if g < 40, else yellow.
  5. OVERALL = 0.5 * mean(signed bars) + 0.5 * mean((g-50)/50 over ring items); average of the groups that have data.
       green if >= +0.10, red if <= -0.10, else yellow. Requires >= 5 bars and >= 4 ring items scored.
  6. MISSING INPUTS: a feature with any null input is null. A metric renormalises over available components;
       coverage = sum(w available)/sum(w all); confidence = coverage * proxy_cap (1.0 direct, <1 for proxies);
       metric score is null if coverage < 0.5. Nothing is ever imputed.
Statuses are PEER-RELATIVE (vs. other RI municipalities), not absolute judgements.

CLI: python scoring/forrester.py data/ri/ri_municipalities.json -o data/ri/ri_scores.json
"""
import argparse, hashlib, json, math, os, sys

VERSION = "1.0.0"
COVERAGE_MIN = 0.5
BAR_THRESH = 0.25
RING_GREEN, RING_RED = 60.0, 40.0
OVERALL_THRESH = 0.10
MIN_BARS, MIN_RING = 5, 4

# ---------------------------------------------------------------- feature library
def _ln_ratio(a, b):
    if a is None or b is None or a <= 0 or b <= 0: return None
    return math.log(a / b)

def _share(num, den):
    return None if not den else num / den

_SIZE = ["n<5", "n5_9", "n10_19", "n20_49", "n50_99", "n100_249", "n250_499", "n500_999", "n1000"]
def _sec(d, keys): return sum(d.get(k, 0.0) for k in keys)

_PROF = ["51", "52", "54", "55", "61", "62"]                       # information, finance, professional, mgmt, education, health
_LABOR = ["23", "31", "32", "33", "42", "44", "45", "48", "49", "56", "72", "81"]  # construction, mfg, wholesale, retail, transport, admin, food, other svcs
_INDUS = ["31", "32", "33", "42", "48", "49"]                        # manufacturing, wholesale, transportation/warehousing
_WORKER_UNITS = ["1_attached", "2_units", "3_4_units", "5_9_units", "mobile_home"]

# name: (input paths, fn(*values) -> value|None, formula text)
FEATURES = {
 "small_est_share": (["cbp.establishments_by_size_class", "cbp.establishments_total"],
    lambda s, t: _share(s["n<5"] + s["n5_9"], t), "(est with <10 employees) / (all establishments)"),
 "est_20plus_share": (["cbp.establishments_by_size_class", "cbp.establishments_total"],
    lambda s, t: _share(sum(s[k] for k in _SIZE[3:]), t), "(est with 20+ employees) / (all establishments)"),
 "jobs_per_resident": (["cbp.employment_total", "acs.population"],
    lambda e, p: _share(e, p), "CBP employment / ACS population"),
 "per_capita_income": (["acs.per_capita_income"], lambda x: x, "ACS per-capita income"),
 "commercial_tax_rate": (["tax.tax_rate_commercial_per_1000"], lambda x: x, "commercial tax rate per $1,000"),
 "residential_tax_rate": (["tax.tax_rate_residential_per_1000"], lambda x: x, "residential tax rate per $1,000"),
 "recent_housing_share": (["acs.pct_built_2000_or_later"], lambda x: x,
    "share of housing built 2000+ (PROXY for recent permits; permits data not in hand)"),
 "industrial_est_share": (["cbp.establishments_by_naics2", "cbp.establishments_total"],
    lambda n, t: _share(_sec(n, _INDUS), t), "(NAICS 31-33,42,48-49 establishments) / (all establishments)"),
 "production_transport_occ": (["acs.pct_production_transport_occ"], lambda x: x, "share of workers in production/transport occupations"),
 "pre1960_housing_share": (["acs.pct_built_before_1960"], lambda x: x, "share of housing built before 1960"),
 "premium_ratio": (["acs.pct_mgmt_prof_occ", "acs.units_in_structure"],
    lambda m, u: _ln_ratio(m, _share(u["1_detached"], u["total"])),
    "ln( mgmt/professional worker share / detached single-family share of units )"),
 "vacancy_rate": (["acs.vacancy_rate"], lambda x: x, "housing vacancy rate"),
 "worker_ratio": (["acs.pct_service_occ", "acs.pct_sales_office_occ", "acs.pct_blue_collar_occ", "acs.units_in_structure"],
    lambda a, b, c, u: _ln_ratio(a + b + c, _share(sum(u[k] for k in _WORKER_UNITS), u["total"])),
    "ln( (service+sales/office+blue-collar worker share) / (attached,2-9 unit,mobile-home share of units) )"),
 "underemployed_over_older_ratio": (["acs.unemployment_rate", "acs.poverty_rate", "acs.pct_built_before_1960"],
    lambda u, p, o: _ln_ratio((u + p) / 2.0, o),
    "ln( mean(unemployment rate, poverty rate) / share of housing built before 1960 )"),
 "median_gross_rent": (["acs.median_gross_rent"], lambda x: x, "ACS median gross rent"),
 "prof_job_ratio": (["cbp.establishments_by_naics2", "cbp.establishments_total", "acs.pct_mgmt_prof_occ"],
    lambda n, t, m: _ln_ratio(_share(_sec(n, _PROF), t), m),
    "ln( professional-sector establishment share (NAICS 51,52,54,55,61,62) / resident mgmt-professional worker share )"),
 "labor_job_ratio": (["cbp.establishments_by_naics2", "cbp.establishments_total", "acs.pct_service_occ", "acs.pct_sales_office_occ", "acs.pct_blue_collar_occ"],
    lambda n, t, a, b, c: _ln_ratio(_share(_sec(n, _LABOR), t), a + b + c),
    "ln( labor-sector establishment share (NAICS 23,31-33,42,44-45,48-49,56,72,81) / resident labor worker share )"),
 "unemployment_rate": (["acs.unemployment_rate"], lambda x: x, "ACS unemployment rate"),
 "poverty_rate": (["acs.poverty_rate"], lambda x: x, "ACS poverty rate"),
 # ring
 "violent_crime_rate": (["crime.violent_crime_rate_per_100k"], lambda x: x, "violent crimes per 100k (CIUS 2025)"),
 "property_crime_rate": (["crime.property_crime_rate_per_100k"], lambda x: x, "property crimes per 100k (CIUS 2025)"),
 "ela_pct": (["schools.metrics.ela_pct_meeting_exceeding"], lambda x: x, "% meeting/exceeding ELA"),
 "math_pct": (["schools.metrics.math_pct_meeting_exceeding"], lambda x: x, "% meeting/exceeding math"),
 "grad_rate": (["schools.metrics.grad_rate_4yr"], lambda x: x, "4-year graduation rate"),
 "chronic_absenteeism": (["schools.metrics.chronic_absenteeism_pct"], lambda x: x, "chronic absenteeism %"),
 "industrial_est_density": (["cbp.establishments_by_naics2", "land_sqmi"],
    lambda n, a: _share(_sec(n, _INDUS), a), "NAICS 31-33,42,48-49 establishments per sq mi land"),
 "commute_minutes_density": (["acs.aggregate_commute_minutes", "land_sqmi"],
    lambda m, a: _share(m, a), "aggregate commute minutes per sq mi land (vehicle-activity proxy)"),
 "mean_commute_minutes": (["acs.mean_commute_minutes"], lambda x: x, "mean commute minutes"),
 "population_density": (["acs.population", "land_sqmi"], lambda p, a: _share(p, a), "residents per sq mi land"),
 "employment_density": (["cbp.employment_total", "land_sqmi"], lambda e, a: _share(e, a), "CBP jobs per sq mi land"),
 "median_home_value": (["acs.median_home_value"], lambda x: x, "ACS median home value"),
 "levy_per_capita": (["budget.tax_levy_total_usd", "acs.population"], lambda l, p: _share(l, p), "total property tax levy / population"),
 "nonresidential_levy_share": (["budget.tax_levy_commercial_industrial_usd", "budget.tax_levy_tangible_usd", "budget.tax_levy_total_usd"],
    lambda c, t, tot: _share(c + t, tot), "(commercial/industrial + tangible levy) / total levy"),
}

# ---------------------------------------------------------------- metric definitions
# components: (feature, weight, sign)
BARS = {
 "business_new_enterprise": dict(group="Business", label="New enterprise", polarity=1,
    components=[("small_est_share", .40, 1), ("recent_housing_share", .20, 1), ("per_capita_income", .25, 1), ("commercial_tax_rate", .15, -1)],
    proxy_cap=1.0, notes="Recent building permits are not in hand; share of housing built 2000+ is used as a labeled growth proxy (20% weight)."),
 "business_mature": dict(group="Business", label="Mature business", polarity=1,
    components=[("est_20plus_share", .50, 1), ("jobs_per_resident", .50, 1)], proxy_cap=1.0, notes=""),
 "business_declining_industry": dict(group="Business", label="Declining industry", polarity=-1,
    components=[("industrial_est_share", .40, 1), ("production_transport_occ", .30, 1), ("pre1960_housing_share", .30, 1)],
    proxy_cap=1.0, notes="Surplus = obsolete-industry concentration (stress)."),
 "housing_premium": dict(group="Housing", label="Premium housing", polarity=1,
    components=[("premium_ratio", .60, 1), ("vacancy_rate", .40, -1)], proxy_cap=1.0, notes=""),
 "housing_worker": dict(group="Housing", label="Worker housing", polarity=1,
    components=[("worker_ratio", .60, 1), ("vacancy_rate", .40, -1)], proxy_cap=1.0, notes=""),
 "housing_underemployed": dict(group="Housing", label="Underemployed housing", polarity=-1,
    components=[("underemployed_over_older_ratio", .70, 1), ("median_gross_rent", .30, 1)], proxy_cap=1.0,
    notes="Surplus = unmet low-rent housing need (stress). Older (pre-1960) stock is the low-rent supply proxy."),
 "labor_managerial": dict(group="Labor", label="Managerial-professional", polarity=1,
    components=[("prof_job_ratio", 1.0, 1)], proxy_cap=1.0, notes="Jobs approximated by establishment share, not job counts."),
 "labor_labor": dict(group="Labor", label="Labor", polarity=1,
    components=[("labor_job_ratio", .60, 1), ("unemployment_rate", .40, -1)], proxy_cap=1.0, notes=""),
 "labor_underemployed": dict(group="Labor", label="Underemployed labor", polarity=-1,
    components=[("unemployment_rate", .40, 1), ("poverty_rate", .40, 1), ("jobs_per_resident", .20, -1)], proxy_cap=1.0,
    notes="Surplus = idle/low-income labor (stress)."),
}
RING = {
 "crime": dict(label="Crime", direction="bad", components=[("violent_crime_rate", .5, 1), ("property_crime_rate", .5, 1)], proxy_cap=1.0, notes=""),
 "education": dict(label="Education quality", direction="good",
    components=[("ela_pct", .25, 1), ("math_pct", .25, 1), ("grad_rate", .25, 1), ("chronic_absenteeism", .25, -1)], proxy_cap=1.0,
    notes="Regional districts mapped to member towns via the documented crosswalk."),
 "health": dict(label="Health", direction="good", components=[], proxy_cap=0.0,
    null_reason="No health outcome data in hand (CDC PLACES / RI DOH not retrieved). Not proxied: no honest free proxy among held inputs.", notes=""),
 "pollution": dict(label="Pollution", direction="bad",
    components=[("industrial_est_density", .5, 1), ("commute_minutes_density", .5, 1)], proxy_cap=0.5,
    notes="PROXY: no emissions/air-quality data held. Industrial establishment density + commute-minute density."),
 "traffic": dict(label="Traffic", direction="bad",
    components=[("mean_commute_minutes", .4, 1), ("population_density", .3, 1), ("employment_density", .3, 1)], proxy_cap=0.5,
    notes="PROXY: no traffic counts held. Commute time + residential and job density."),
 "land_value": dict(label="Land value", direction="good",
    components=[("median_home_value", .6, 1), ("median_gross_rent", .4, 1)], proxy_cap=0.75,
    notes="PROXY: assessed land values not held; ACS home value and rent used."),
 "city_cash_flow": dict(label="City cash flow", direction="good",
    components=[("levy_per_capita", .5, 1), ("nonresidential_levy_share", .5, 1)], proxy_cap=0.5,
    notes="PROXY (revenue side only): municipal expenditures/budgets are stubbed, so net cash flow cannot be computed."),
 "tax_rate": dict(label="Tax rate", direction="bad",
    components=[("residential_tax_rate", .5, 1), ("commercial_tax_rate", .5, 1)], proxy_cap=1.0, notes=""),
}

def _build_formulas():
    F = {"normalization": {
            "z": "z = (x - mean)/sd over the 39 RI municipalities with a non-null value (population sd; sd=0 -> 0)",
            "pct": "pct = 100*(n_less + 0.5*n_equal)/n over the same peer set",
            "bar": "bar = clip(sum(w*s*z)/sum(w over available)/2, -1, +1)",
            "ring": "ring = sum(w*p)/sum(w over available), p = pct if s=+1 else 100-pct",
            "confidence": "confidence = (sum(w available)/sum(w all)) * proxy_cap; metric null if coverage < %.2f" % COVERAGE_MIN},
         "thresholds": {
            "bar": {"green": "polarity*score >= +%.2f" % BAR_THRESH, "red": "polarity*score <= -%.2f" % BAR_THRESH, "yellow": "otherwise"},
            "ring": {"green": "goodness >= %g" % RING_GREEN, "red": "goodness < %g" % RING_RED, "yellow": "otherwise",
                     "goodness": "score if direction=good else 100-score"},
            "overall": {"formula": "0.5*mean(signed bars) + 0.5*mean((goodness-50)/50)", "green": ">= +%.2f" % OVERALL_THRESH,
                        "red": "<= -%.2f" % OVERALL_THRESH, "yellow": "otherwise", "requires": "%d+ bars and %d+ ring items scored" % (MIN_BARS, MIN_RING),
                        "meaning": "green=growth, yellow=stagnation, red=decline; PEER-RELATIVE to RI"}},
         "features": {k: {"inputs": v[0], "formula": v[2]} for k, v in FEATURES.items()},
         "bars": {}, "ring": {}}
    for k, d in BARS.items():
        F["bars"][k] = {"group": d["group"], "label": d["label"], "scale": "[-1,+1] demand surplus(+)/deficit(-)", "polarity": d["polarity"],
                        "formula": "clip((" + " ".join("%+.2f*z(%s)" % (w * s, f) for f, w, s in d["components"]) + ")/sum_w/2,-1,1)",
                        "components": [{"feature": f, "weight": w, "sign": s} for f, w, s in d["components"]],
                        "proxy_cap": d["proxy_cap"], "notes": d["notes"]}
    for k, d in RING.items():
        F["ring"][k] = {"label": d["label"], "scale": "0-100", "direction": d["direction"],
                        "formula": ("null (%s)" % d["null_reason"]) if not d["components"] else
                                   "(" + " ".join("%+.2f*pct(%s)" % (w * s, f) for f, w, s in d["components"]) + ")/sum_w   [sign -1 => 100-pct]",
                        "components": [{"feature": f, "weight": w, "sign": s} for f, w, s in d["components"]],
                        "proxy_cap": d["proxy_cap"], "is_proxy": d["proxy_cap"] < 1.0, "notes": d.get("notes", ""), "null_reason": d.get("null_reason")}
    return F
FORMULAS = _build_formulas()

# ---------------------------------------------------------------- helpers
def _r(x, n=4):
    return None if x is None else round(x, n)

def _finite(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)

def resolve(m, path):
    """Return (value, provenance, reason) for a dotted path into a municipality record."""
    if path == "land_sqmi":
        v = m.get("land_sqmi"); return v, m.get("geo_provenance"), (None if _finite(v) else "land area missing")
    cur, prov = m, None
    for seg in path.split("."):
        if isinstance(cur, dict) and seg not in cur and isinstance(cur.get("value"), dict):
            cur = cur["value"]
        if not isinstance(cur, dict) or seg not in cur:
            return None, prov, "input '%s' absent" % path
        cur = cur[seg]
        if isinstance(cur, dict) and "provenance" in cur: prov = cur["provenance"]
    reason = None
    if isinstance(cur, dict) and "value" in cur:
        reason = cur.get("reason"); cur = cur["value"]
    if cur is None: return None, prov, reason or "null in source data"
    return cur, prov, None

def feature_value(m, name):
    paths, fn, _ = FEATURES[name]
    vals, ins, missing = [], [], []
    for p in paths:
        v, pv, why = resolve(m, p)
        ins.append({"name": p, "value": v if not isinstance(v, float) else round(v, 6), "provenance": pv})
        if v is None: missing.append({"input": p, "reason": why})
        vals.append(v)
    if missing: return None, ins, missing
    try:
        out = fn(*vals)
    except (KeyError, TypeError, ZeroDivisionError, ValueError):
        return None, ins, [{"input": name, "reason": "feature not computable from inputs"}]
    if out is None or not _finite(out):
        return None, ins, [{"input": name, "reason": "feature not computable (non-positive/zero denominator)"}]
    return out, ins, []

def peer_stats(values):
    xs = [v for v in values if v is not None]
    n = len(xs)
    if n == 0: return {"n": 0, "mean": None, "sd": None, "min": None, "max": None}
    mean = sum(xs) / n
    sd = math.sqrt(sum((x - mean) ** 2 for x in xs) / n)
    return {"n": n, "mean": mean, "sd": sd, "min": min(xs), "max": max(xs), "_xs": sorted(xs)}

def zscore(x, st):
    if x is None or not st["n"]: return None
    return 0.0 if st["sd"] == 0 else (x - st["mean"]) / st["sd"]

def percentile(x, st):
    if x is None or not st["n"]: return None
    xs = st["_xs"]; less = sum(1 for v in xs if v < x); eq = sum(1 for v in xs if v == x)
    return 100.0 * (less + 0.5 * eq) / len(xs)

def _status_bar(signed):
    return "green" if signed >= BAR_THRESH else ("red" if signed <= -BAR_THRESH else "yellow")
def _status_ring(g):
    return "green" if g >= RING_GREEN else ("red" if g < RING_RED else "yellow")
def _status_overall(s):
    return "green" if s >= OVERALL_THRESH else ("red" if s <= -OVERALL_THRESH else "yellow")

class ProvIndex:
    def __init__(self): self.items = {}
    def ref(self, prov):
        if prov is None: return None
        key = hashlib.sha1(json.dumps(prov, sort_keys=True).encode()).hexdigest()[:10]
        self.items.setdefault(key, prov)
        return key

def _metric(m, spec, kind, feats, stats, pidx):
    comps, wsum, wavail, acc, missing_all = [], 0.0, 0.0, 0.0, []
    for f, w, s in spec["components"]:
        v, ins, miss = feats[m["geoid"]][f]
        wsum += w
        c = {"feature": f, "weight": w, "sign": s, "value": _r(v, 6),
             "inputs": [{"name": i["name"], "value": i["value"], "provenance_ref": pidx.ref(i["provenance"])} for i in ins]}
        if v is None:
            c["missing"] = miss; missing_all += miss
        else:
            wavail += w
            if kind == "bar":
                z = zscore(v, stats[f]); c["z"] = _r(z); acc += w * s * z
            else:
                p = percentile(v, stats[f]); c["pct"] = _r(p, 2); acc += w * (p if s > 0 else 100.0 - p)
        comps.append(c)
    out = {"formula_id": None, "proxy": spec["proxy_cap"] < 1.0, "components": comps, "missing_inputs": missing_all}
    if not spec["components"]:
        out.update(score=None, status=None, confidence=0.0, coverage=0.0, null_reason=spec.get("null_reason")); return out
    cov = wavail / wsum
    out["coverage"] = _r(cov, 3); out["confidence"] = _r(cov * spec["proxy_cap"], 3)
    if cov < COVERAGE_MIN:
        out.update(score=None, status=None, null_reason="insufficient inputs (coverage %.2f < %.2f)" % (cov, COVERAGE_MIN)); return out
    if kind == "bar":
        score = max(-1.0, min(1.0, acc / wavail / 2.0)); signed = score * spec["polarity"]
        out.update(score=_r(score), signed=_r(signed), status=_status_bar(signed), polarity=spec["polarity"], null_reason=None)
    else:
        score = acc / wavail; g = score if spec["direction"] == "good" else 100.0 - score
        out.update(score=_r(score, 2), goodness=_r(g, 2), status=_status_ring(g), direction=spec["direction"], null_reason=None)
    return out

def score_all(data):
    munis = data["municipalities"]
    names = sorted({f for d in list(BARS.values()) + list(RING.values()) for f, _, _ in d["components"]})
    feats = {m["geoid"]: {n: feature_value(m, n) for n in names} for m in munis}
    stats = {n: peer_stats([feats[g][n][0] for g in feats]) for n in names}
    pidx = ProvIndex(); rows = []
    for m in munis:
        bars = {k: _metric(m, d, "bar", feats, stats, pidx) for k, d in BARS.items()}
        ring = {k: _metric(m, d, "ring", feats, stats, pidx) for k, d in RING.items()}
        for k in bars: bars[k]["formula_id"] = "bars." + k
        for k in ring: ring[k]["formula_id"] = "ring." + k
        sb = [b["signed"] for b in bars.values() if b["score"] is not None]
        sr = [(r["goodness"] - 50.0) / 50.0 for r in ring.values() if r["score"] is not None]
        conf = (sum(b["confidence"] for b in bars.values()) + sum(r["confidence"] for r in ring.values())) / (len(bars) + len(ring))
        ov = {"score": None, "status": None, "confidence": _r(conf, 3), "bars_scored": len(sb), "ring_scored": len(sr),
              "bars_mean_signed": _r(sum(sb) / len(sb)) if sb else None, "ring_mean_goodness_scaled": _r(sum(sr) / len(sr)) if sr else None,
              "formula": "0.5*bars_mean_signed + 0.5*ring_mean_goodness_scaled"}
        if len(sb) >= MIN_BARS and len(sr) >= MIN_RING:
            s = 0.5 * sum(sb) / len(sb) + 0.5 * sum(sr) / len(sr)
            ov["score"] = _r(s); ov["status"] = _status_overall(s)
        else:
            ov["null_reason"] = "needs >=%d bars and >=%d ring items" % (MIN_BARS, MIN_RING)
        rows.append({"geoid": m["geoid"], "name": m["name"], "county": m.get("county"), "lat": m.get("lat"), "lon": m.get("lon"),
                     "overall": ov, "bars": bars, "ring": ring})
    counts = {"green": 0, "yellow": 0, "red": 0}
    for r in rows:
        if r["overall"]["status"]: counts[r["overall"]["status"]] += 1
    nstat = {k: {"n": v["n"], "mean": _r(v["mean"], 6), "sd": _r(v["sd"], 6), "min": _r(v["min"], 6), "max": _r(v["max"], 6)} for k, v in stats.items()}
    return {"meta": {"module": "scoring/forrester.py", "version": VERSION, "method": "RI statewide peer normalisation (z-score for bars, mid-rank percentile for ring)",
                     "peer_set": "all RI municipalities with a non-null feature value", "input_generated_at": data.get("generated_at"),
                     "state": data.get("state"), "deterministic": True,
                     "caveat": "Statuses are relative to RI peers, not absolute. Proxied/null metrics are flagged per metric."},
            "formulas": FORMULAS, "feature_stats": nstat, "provenance_index": pidx.items,
            "summary": {"municipalities": len(rows), "scored": sum(1 for r in rows if r["overall"]["score"] is not None),
                        "status_counts": counts,
                        "null_metric_counts": {k: sum(1 for r in rows if r["bars" if k in BARS else "ring"][k]["score"] is None) for k in list(BARS) + list(RING)}},
            "municipalities": rows}

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("input"); ap.add_argument("-o", "--output", default="data/ri/ri_scores.json")
    a = ap.parse_args(argv)
    with open(a.input, encoding="utf-8") as f: data = json.load(f)
    res = score_all(data)
    with open(a.output, "w", encoding="utf-8") as f: json.dump(res, f, indent=1, ensure_ascii=False)
    s = res["summary"]; print("scored %d/%d  status %s -> %s" % (s["scored"], s["municipalities"], s["status_counts"], a.output))
    return 0

if __name__ == "__main__":
    sys.exit(main())
