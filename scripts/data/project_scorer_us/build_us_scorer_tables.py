#!/usr/bin/env python3
"""Build compact nationwide project-scorer tables (non-Georgia states + nationwide QCEW/CBP).

Georgia (state 13) keeps its pinned r3 ga_*.json tables so GA results do not move; this
script writes GA rows only for QCEW/CBP (same official files; Cherokee parity is checked)
and a GA parity report for the derived housing bands / premium cutoffs.

Inputs (all official downloads; sha256s go to the manifest):
  --nat   nationwide build out-data/ (data/nationwide-tract-inputs @ 03c9d7b)
  --raw   raw/ folder of this build (QCEW, CBP, BPS, LODES xwalks)
  --acs   folder holding acsdt5y2024-b25103.dat and acsdt5y2024-b25077.dat
Outputs to --out (server/services/projectScorer/data/us).
No value is copied between counties or states. Missing stays empty with a reason.
"""
import argparse, csv, gzip, hashlib, io, json, os, sys, zipfile
from collections import defaultdict

ap = argparse.ArgumentParser()
ap.add_argument("--nat", required=True)
ap.add_argument("--raw", required=True)
ap.add_argument("--acs", required=True)
ap.add_argument("--ga-data", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--report", required=True)
A = ap.parse_args()
os.makedirs(A.out, exist_ok=True)
os.makedirs(os.path.join(A.out, "tracts"), exist_ok=True)
REPORT = {}

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()

VALUE_LOWER = [0, 10000, 15000, 20000, 25000, 30000, 35000, 40000, 50000, 60000, 70000, 80000, 90000, 100000, 125000, 150000, 175000, 200000, 250000, 300000, 400000, 500000, 750000, 1000000, 1500000, 2000000]
RENT_LOWER = [0, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 900, 1000, 1250, 1500, 2000, 2500, 3000, 3500]
IND_COLS = ["pop","units","pre1970","othervac","commute45","rentburden","crowd","mp","poverty","medval","medhh","jobs","res_workers","jobs_per_worker","workers_per_unit","cv_pre1970","cv_othervac","cv_commute45","cv_rentburden","cv_crowd","cv_mp","cv_poverty","cv_medval","cv_medhh"]

def band_label(lowers, i, money=True):
    lo = lowers[i]
    if i + 1 < len(lowers):
        return f"${lo:,} to ${lowers[i+1]-1:,} and higher"
    return f"${lo:,} or more"

def p80_index(c):
    tot = sum(c)
    if tot <= 0:
        return None
    cum = 0
    for i, x in enumerate(c):
        cum += x
        if cum >= 0.8 * tot:
            return i
    return None

def clean(x):
    return 0 if x is None or x < 0 else int(round(x))

# ---------------- HUD New England tract -> HUD area (official LODES8 geography crosswalks) --------------
hud_rows = {}
with gzip.open(os.path.join(A.nat, "hud_income_limits_fy26_areas.csv.gz"), "rt") as f:
    for r in csv.DictReader(f):
        hud_rows[r["fips"]] = r
county_ref = {}
with gzip.open(os.path.join(A.nat, "county_reference.csv.gz"), "rt") as f:
    for r in csv.DictReader(f):
        county_ref[r["county_geoid"]] = r
multi = {g for g, r in county_ref.items() if r["hud_null_reason"]}
REPORT["hud_multi_area_counties"] = sorted(multi)
# cousub (state+county+cousub 10 digits) -> (area code, area name, mfi)
cousub_area = {}
for fips, r in hud_rows.items():
    if fips[2:5] and fips[5:] != "99999":
        cousub_area[fips] = (r["hud_area_code"], r["hud_area_name"], int(r["median2026"]), r["county_town_name"])
tract_hud = {}  # tract -> (code, name, mfi, towns) or ("", reason)
ne_stats = defaultdict(lambda: {"tracts": 0, "single_area": 0, "multi_area": 0, "unmatched": 0})
for st in ["ct", "me", "ma", "nh", "ri"]:
    p = os.path.join(A.raw, f"{st}_xwalk.csv.gz")
    t2c = defaultdict(set)
    with gzip.open(p, "rt") as f:
        for r in csv.DictReader(f):
            tr = r["trct"]
            if tr[:5] in multi:
                t2c[tr].add(r["ctycsub"])
    for tr, subs in t2c.items():
        st_s = ne_stats[tr[:5]]
        # 9999999999 = blocks with no county subdivision in the LEHD crosswalk (water); ignored when
        # the tract has real towns, otherwise the tract stays null with that reason.
        if len(subs) > 1:
            subs = {s for s in subs if s != "9999999999"}
        st_s["tracts"] += 1
        areas = set()
        miss = [s for s in subs if s not in cousub_area]
        for s in subs:
            if s in cousub_area:
                areas.add(cousub_area[s][:3])
        if miss:
            tract_hud[tr] = ("", f"HUD_TOWN_NOT_MATCHED:{';'.join(sorted(miss))}")
            st_s["unmatched"] += 1
        elif len(areas) == 1:
            a = next(iter(areas))
            towns = sorted(cousub_area[s][3] for s in subs)
            tract_hud[tr] = (a[0], a[1], a[2], "|".join(towns))
            st_s["single_area"] += 1
        else:
            tract_hud[tr] = ("", "TRACT_SPANS_MULTIPLE_HUD_AREAS:" + ";".join(sorted(a[0] for a in areas)))
            st_s["multi_area"] += 1
REPORT["hud_new_england_tracts"] = dict(ne_stats)

# ---------------- ACS county tax rates (B25103 / B25077 official county medians) ----------------
def read_dat(p, col):
    out = {}
    with open(p) as f:
        hdr = f.readline().rstrip("\n").split("|")
        i = hdr.index(col)
        for line in f:
            parts = line.rstrip("\n").split("|")
            g = parts[0]
            if g.startswith("0500000US"):
                try:
                    out[g[9:]] = float(parts[i])
                except ValueError:
                    out[g[9:]] = None
    return out
tax = read_dat(os.path.join(A.acs, "acsdt5y2024-b25103.dat"), "B25103_E001")
val = read_dat(os.path.join(A.acs, "acsdt5y2024-b25077.dat"), "B25077_E001")

# ---------------- BPS 2025 county (imputed totals, same columns as ga_bps_2025.json) ----------------
bps = {}
with open(os.path.join(A.raw, "co2025a.txt")) as f:
    for line in f.readlines()[3:]:
        p = [x.strip() for x in line.split(",")]
        if len(p) < 18 or not p[1].isdigit():
            continue
        g = p[1] + p[2]
        bps[g] = (int(p[7]), int(p[8]), int(p[16]), int(p[17]))

# ---------------- counties ----------------
cind = {}
with gzip.open(os.path.join(A.nat, "county_indicators_v04.csv.gz"), "rt") as f:
    for r in csv.DictReader(f):
        cind[r["geoid"]] = r
cforr = {}
with gzip.open(os.path.join(A.nat, "county_inputs_forrester.ndjson.gz"), "rt") as f:
    for l in f:
        d = json.loads(l)
        cforr[d["geoid"]] = d
CCOLS = ["geoid", "state", "name", "status", "not_scorable_reasons"] + IND_COLS + [
    "hud_area_code", "hud_area_name", "hud_fy26_mfi", "hud_null_reason",
    "tax_median_re_taxes", "tax_median_value", "tax_effective_rate",
    "bps_units_1unit", "bps_val_1unit", "bps_units_5plus", "bps_val_5plus",
    "prem_value_idx", "prem_value_lower", "prem_value_owner_units", "prem_rent_idx", "prem_rent_lower", "prem_cash_rent_units"]
county_premium = {}
ga_parity = {"premium_county_idx_mismatch": 0, "premium_counties": 0}
with open(os.path.join(A.out, "us_counties.csv"), "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(CCOLS)
    for g in sorted(county_ref):
        ref = county_ref[g]
        ind = cind.get(g, {})
        acs = cforr.get(g, {}).get("acs", {})
        vb = [clean(x) for x in (acs.get("value_brackets") or [0] * 27)[1:27]]
        rb = [clean(x) for x in (acs.get("rent_brackets") or [0] * 27)[2:26]]
        vi, ri = p80_index(vb), p80_index(rb)
        county_premium[g] = (vi, ri)
        t, v = tax.get(g), val.get(g)
        rate = (t / v) if (t is not None and v is not None and t > 0 and v > 0) else None
        b = bps.get(g)
        row = [g, ref["state"], ref["name"], ref["status"], ref["not_scorable_reasons"]]
        row += [ind.get(c, "") for c in IND_COLS]
        row += [ref["hud_area_code"], ref["hud_area_name"], ref["hud_fy26_mfi"], ref["hud_null_reason"].split("(")[0]]
        row += ["" if t is None or t <= 0 else int(t), "" if v is None or v <= 0 else int(v), "" if rate is None else repr(rate)]
        row += list(b) if b else ["", "", "", ""]
        row += ["" if vi is None else vi, "" if vi is None else VALUE_LOWER[vi], sum(vb), "" if ri is None else ri, "" if ri is None else RENT_LOWER[ri], sum(rb)]
        w.writerow(row)
# GA parity for premium county cutoffs
gaP = json.load(open(os.path.join(A.ga_data, "ga_premium_housing.json")))
for g, r in gaP["counties"].items():
    ga_parity["premium_counties"] += 1
    if county_premium.get(g) != (r["value_top_band_index"], r["rent_top_band_index"]):
        ga_parity["premium_county_idx_mismatch"] += 1

# ---------------- tracts (per state, non-GA) ----------------
tstat = {}
with gzip.open(os.path.join(A.nat, "tract_status.csv.gz"), "rt") as f:
    for r in csv.DictReader(f):
        tstat[r["geoid"]] = r
tind = {}
with gzip.open(os.path.join(A.nat, "tract_indicators_v04.csv.gz"), "rt") as f:
    for r in csv.DictReader(f):
        tind[r["geoid"]] = r
TCOLS = ["geoid", "county_fips", "status", "not_scorable_reasons"] + IND_COLS + [
    "housing_units", "vacancy_rate", "premium_share", "hud_area_code", "hud_fy26_mfi", "hud_null_reason", "hud_towns", "v", "r"]
gaH = json.load(open(os.path.join(A.ga_data, "ga_housing_bands.json")))
gaPt = gaP["tracts"]
ga_parity.update({"bands_tracts": 0, "bands_mismatch": 0, "premium_share_tracts": 0, "premium_share_max_abs_diff": 0.0})
by_state = defaultdict(list)
tract_counts = defaultdict(lambda: {"tracts": 0, "not_scorable": 0, "hud_tract_level": 0, "hud_null": 0})
with gzip.open(os.path.join(A.nat, "tract_inputs_forrester.ndjson.gz"), "rt") as f:
    for l in f:
        d = json.loads(l)
        g = d["geoid"]
        st = tstat[g]["state"]
        acs = d["acs"]
        vb = [clean(x) for x in (acs.get("value_brackets") or [0] * 27)[1:27]]
        rb = [clean(x) for x in (acs.get("rent_brackets") or [0] * 27)[2:26]]
        cg = g[:5]
        vi, ri = county_premium.get(cg, (None, None))
        den = sum(vb) + sum(rb)
        prem = None
        if den > 0 and vi is not None and ri is not None:
            prem = (sum(vb[vi:]) + sum(rb[ri:])) / den
        if st == "GA":
            ga_parity["bands_tracts"] += 1
            h = gaH["tracts"].get(g)
            if not h or h["v"] != vb or h["r"] != rb:
                ga_parity["bands_mismatch"] += 1
            pt = gaPt.get(g)
            if pt and pt["premium_share"] is not None and prem is not None:
                ga_parity["premium_share_tracts"] += 1
                ga_parity["premium_share_max_abs_diff"] = max(ga_parity["premium_share_max_abs_diff"], abs(pt["premium_share"] - prem))
            continue
        ti = tind.get(g, {})
        cr = county_ref[cg]
        if cg in multi:
            th = tract_hud.get(g)
            if th and th[0]:
                hc, hm, hn, towns = th[0], th[2], "", th[3]
                tract_counts[st]["hud_tract_level"] += 1
            else:
                hc, hm, hn, towns = "", "", (th[1] if th else "TRACT_NOT_IN_XWALK"), ""
                tract_counts[st]["hud_null"] += 1
        else:
            hc, hm, hn, towns = "", "", "", ""
        vr = acs.get("vacancy_rate")
        row = [g, cg, tstat[g]["status"], tstat[g]["not_scorable_reasons"]] + [ti.get(c, "") for c in IND_COLS]
        row += [clean(acs.get("housing_units")), "" if vr is None else repr(vr), "" if prem is None else repr(prem), hc, hm, hn, towns,
                " ".join(map(str, vb)), " ".join(map(str, rb))]
        by_state[st].append(row)
        tract_counts[st]["tracts"] += 1
        if tstat[g]["status"] != "INPUTS_PRESENT":
            tract_counts[st]["not_scorable"] += 1
for st, rows in by_state.items():
    with open(os.path.join(A.out, "tracts", f"{st}.csv"), "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(TCOLS)
        for r in sorted(rows):
            w.writerow(r)
REPORT["tract_counts_by_state"] = dict(tract_counts)
REPORT["ga_parity"] = ga_parity

# ---------------- QCEW 2025 annual + 2026 Q1, own_code 5, all counties ----------------
INDS = ["10", "1024", "31-33", "44-45", "445", "493", "54", "621", "722"]
q = {}
def unq(s): return s.strip('"')
with open(os.path.join(A.raw, "qcew_2025_annual_county_own5.csv")) as f:
    rd = csv.reader(f); hdr = next(rd); ix = {h: i for i, h in enumerate(hdr)}
    for r in rd:
        g, ind = r[ix["area_fips"]], r[ix["industry_code"]]
        disc = r[ix["disclosure_code"]].strip()
        sup = disc != ""
        q[(g, ind)] = {
            "a_disc": disc, "a_estabs": "" if sup else r[ix["annual_avg_estabs"]], "a_emp": "" if sup else r[ix["annual_avg_emplvl"]],
            "a_pay": "" if sup else r[ix["avg_annual_pay"]],
        }
with open(os.path.join(A.raw, "qcew_2026q1_county_own5.csv")) as f:
    rd = csv.reader(f); hdr = next(rd); ix = {h: i for i, h in enumerate(hdr)}
    for r in rd:
        g, ind = r[ix["area_fips"]], r[ix["industry_code"]]
        disc = r[ix["disclosure_code"]].strip()
        sup = disc != ""
        e = q.setdefault((g, ind), {"a_disc": "", "a_estabs": "", "a_emp": "", "a_pay": "", "a_missing": True})
        e.update({"q1_disc": disc, "q1_estabs": "" if sup else r[ix["qtrly_estabs"]], "q1_month3_emp": "" if sup else r[ix["month3_emplvl"]],
                  "q1_avg_wkly_wage": "" if sup else r[ix["avg_wkly_wage"]]})
QCOLS = ["county_fips", "industry", "annual_2025_disclosure", "annual_2025_estabs", "annual_2025_emp", "annual_2025_avg_pay",
         "q1_2026_disclosure", "q1_2026_estabs", "q1_2026_month3_emp", "q1_2026_avg_wkly_wage"]
qcount = defaultdict(lambda: {"counties": set(), "total_pay_disclosed": set()})
with open(os.path.join(A.out, "us_qcew_county_own5.csv"), "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(QCOLS)
    for (g, ind), e in sorted(q.items()):
        if "a_missing" in e:
            a = ["NOT_IN_ANNUAL_FILE", "", "", ""]
        else:
            a = [e["a_disc"], e["a_estabs"], e["a_emp"], e["a_pay"]]
        w.writerow([g, ind] + a + [e.get("q1_disc", "NOT_IN_Q1_FILE" if "q1_disc" not in e else e["q1_disc"]), e.get("q1_estabs", ""), e.get("q1_month3_emp", ""), e.get("q1_avg_wkly_wage", "")])
        st = county_ref.get(g, {}).get("state", "??")
        qcount[st]["counties"].add(g)
        if ind == "10" and e.get("a_pay"):
            qcount[st]["total_pay_disclosed"].add(g)
REPORT["qcew_by_state"] = {s: {"counties_in_file": len(v["counties"]), "counties_with_total_private_pay": len(v["total_pay_disclosed"])} for s, v in qcount.items()}
c = q.get(("13057", "31-33"))
REPORT["qcew_cherokee_parity"] = {"31-33": c, "10": q.get(("13057", "10")), "54": q.get(("13057", "54"))}

# ---------------- CBP 2023 establishments by employment size class (county + state, SCB-20261201) ----------------
# Keys per the Modeler spec: 2-digit sector rows plus every 3-digit manufacturing subsector (31x-33x).
CBP_FIXED = {"------": "10", "31----": "31-33", "44----": "44-45", "445///": "445", "493///": "493", "54----": "54", "621///": "621", "722///": "722"}
def cbp_key_ok(nc):
    if nc in CBP_FIXED:
        return True
    return len(nc) == 6 and nc.endswith("///") and nc[:2] in ("31", "32", "33")
def cbp_ind(nc):
    return CBP_FIXED.get(nc, nc[:3])
SIZE = ["n<5", "n5_9", "n10_19", "n20_49", "n50_99", "n100_249", "n250_499", "n500_999", "n1000", "n1000_1", "n1000_2", "n1000_3", "n1000_4"]
def cbp_val(r, c):
    v = (r.get(c) or "").strip()
    return "" if v in ("N", "") else v
n = 0
with open(os.path.join(A.out, "us_cbp2023_size_classes.csv"), "w", newline="") as fo:
    w = csv.writer(fo, lineterminator="\n")
    w.writerow(["level", "fips", "industry", "naics_cbp", "est", "emp", "emp_nf"] + SIZE)
    with zipfile.ZipFile(os.path.join(A.raw, "cbp23co.zip")) as z, z.open("cbp23co.txt") as fb:
        for r in csv.DictReader(io.TextIOWrapper(fb, encoding="latin-1")):
            nc = r["naics"].strip()
            if not cbp_key_ok(nc) or r["fipscty"] == "999":
                continue
            w.writerow(["county", r["fipstate"] + r["fipscty"], cbp_ind(nc), nc, r["est"].strip(), cbp_val(r, "emp"), r["emp_nf"].strip()] + [cbp_val(r, c) for c in SIZE])
            n += 1
    with zipfile.ZipFile(os.path.join(A.raw, "cbp23st.zip")) as z, z.open("cbp23st.txt") as fb:
        for r in csv.DictReader(io.TextIOWrapper(fb, encoding="latin-1")):
            nc = r["naics"].strip()
            if not cbp_key_ok(nc) or r.get("lfo", "").strip() != "-":
                continue
            w.writerow(["state", r["fipstate"], cbp_ind(nc), nc, r["est"].strip(), cbp_val(r, "emp"), r["emp_nf"].strip()] + [cbp_val(r, c) for c in SIZE])
            n += 1
REPORT["cbp_rows"] = n

# ---------------- sha256 of inputs/outputs ----------------
ins = {}
for p in ["county_indicators_v04.csv.gz", "county_inputs_forrester.ndjson.gz", "county_reference.csv.gz", "hud_income_limits_fy26_areas.csv.gz",
          "tract_indicators_v04.csv.gz", "tract_inputs_forrester.ndjson.gz", "tract_status.csv.gz"]:
    ins["nationwide/" + p] = sha(os.path.join(A.nat, p))
for p in ["2025_annual_singlefile.zip", "2026_qtrly_singlefile.zip", "cbp23co.zip", "cbp23st.zip", "co2025a.txt", "ct_xwalk.csv.gz", "me_xwalk.csv.gz", "ma_xwalk.csv.gz", "nh_xwalk.csv.gz", "ri_xwalk.csv.gz",
          "qcew_2025_annual_county_own5.csv", "qcew_2026q1_county_own5.csv"]:
    ins["raw/" + p] = sha(os.path.join(A.raw, p))
for p in ["acsdt5y2024-b25103.dat", "acsdt5y2024-b25077.dat"]:
    ins["acs/" + p] = sha(os.path.join(A.acs, p))
outs = {}
for root, _, files in os.walk(A.out):
    for fn in files:
        if fn.endswith(".csv"):
            p = os.path.join(root, fn)
            outs[os.path.relpath(p, A.out)] = sha(p)
REPORT["input_sha256"] = ins
REPORT["output_sha256"] = dict(sorted(outs.items()))
json.dump(REPORT, open(A.report, "w"), indent=1, default=lambda o: sorted(o) if isinstance(o, set) else str(o))
print(json.dumps({k: REPORT[k] for k in ["ga_parity", "qcew_cherokee_parity", "cbp_rows", "hud_new_england_tracts"]}, indent=1, default=str))
