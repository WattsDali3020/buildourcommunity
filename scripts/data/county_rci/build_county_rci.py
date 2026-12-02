#!/usr/bin/env python3
"""County R/C/I demand bars for every US county (static, precomputed; no DB, no network, no new math).

Educational. Proposed design, not live, not an offer. ANALOG-none (no project).

Implements the Forrester Systems Modeler's county spec (equation_spec.md sections 3-4, run RCI-e8eb718-20261201;
reference script county_bars_recompute.py) with Daniel's UNMODIFIED engine engine/forrester.py (sha256 pinned).

  R = 50 + 50 * mean(housing_premium, housing_worker, housing_underemployed)    (engine bar scores, each in [-1,1]; null if any is null)
  C, I (spec v1.2/v1.3-r02: AP-8 sub-bars, AP-18 sector split, AP-19 worker coverage) = two sub-bars and a headline:
      J_C = CBP 2023 jobs NAICS 44-45, 51 (minus 518210 data centers), 52-56, 61, 62, 71, 72, 81     "Shops, offices & services"
      J_I = CBP 2023 jobs NAICS 31-33, 42, 48-49                                                     "Factories, warehouses & transport"
      W_s = ACS C24070 private company + own-incorporated self-employed + private not-for-profit workers by industry
            (lines 16-56; excludes government, unincorporated self-employed, public administration);
            W_I = manufacturing + wholesale + transportation/warehousing/utilities x J_48-49 / (J_48-49 + J_22)
      sub-bar 1 "local workers needing jobs here" = 50 + 50*clip(z(ln W_s/J_s)/2)
      sub-bar 2 "job growth here" = 50 + 50*clip(z(g_s)/2), g_s = ln(J_s,2023 / J_s,2019) / 4, same split both years
      headline = 50 + 50*clip((0.5*z1 + 0.5*z2)/sum_w_avail/2); one sub-bar missing -> renormalise; both missing -> null
      JOB_CENTER badge when private workers / all CBP 2023 jobs < 0.8 x the US ratio. Growth driver = NAICS2 with the largest
      absolute 2019-2023 job change, with its CBP 2023 noise flag. Growth is null where the county FIPS differs across CBP vintages.
  Peers = every county-equivalent in the ACS 2020-2024 table (3,222). z = engine peer_stats / zscore (population SD).
  v1.3-r02: C/I headline null when W_s or J_s < 50 (AP-21); LOW_N flag when W_s or J_s < 500 (and growth when a year < 500);
  floor-null / undefined ratios are left out of the z and growth peer pools (AP-23); no tshare fill (AP-23, SPLIT_UNDEFINED);
  JOB_CENTER needs W_cov_total and J_total >= 50 (AP-28).
  Nine-bar drill-down = the engine's own bars on the same inputs.

INPUTS (sha256 pinned): ACS 2020-2024 table-based summary file .dat (county rows, SUMLEVEL 050) for B01003 B19301 C24010 B25024 B25034
  B25001 B25002 B23025 B17001 B25064, plus C24070 (workers by industry and class); CBP 2023 cbp23co.zip; CBP 2019 cbp19co.zip (growth only); Census cartographic boundary cb_2024_us_county_20m.zip (display only).

RULES: any missing or <= 0 input -> null with a reason code, never a guess. Census sentinels (<= -111111111) -> null. CBP size-class cell 'N'
  (withheld) -> 0 and sectors absent from the CBP file -> 0 (Modeler AP-3 / AP-4; judgment, listed in the page's method notes). The tax rate has no
  nationwide public source -> null (business_new_enterprise runs at coverage 0.85). Pre-1960 housing = B25034 lines 9-11 (NOT the RI fetcher's
  line 133, which also adds line 8, 1960-69). No LODES is used at county level, so the MI/AK/PR LODES gaps do not touch these bars.
"""
import argparse, csv, hashlib, importlib.util, io, json, math, os, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE_PATH = os.path.join(HERE, "engine", "forrester.py")
RUN_ID = "county-rci-20261201-r02"   # <project_id>-<YYYYMMDD>-r<NN>; no general run registry on the box (AUTO_PICK)
SPEC_SHA256 = "ea1f48558b0a3ce89efd3037b9ea2ca5084348d7c1534617db6f4fea7d4e1c37"   # equation_spec.md v1.3-r02 (FROZEN, Dec 1, 2026)
ENGINE_SHA256 = "5b40dbf96120472ba31d2c29a58fbc12871c3e59a3bb3eac7009f8733140364d"
ACS_TABLES = ["b01003", "b19301", "c24010", "b25024", "b25034", "b25001", "b25002", "b23025", "b17001", "b25064"]
BARS9 = ["business_new_enterprise", "business_mature", "business_declining_industry", "housing_premium", "housing_worker",
         "housing_underemployed", "labor_managerial", "labor_labor", "labor_underemployed"]
INDUS = ["31", "32", "33", "42", "48", "49"]  # engine _INDUS (forrester.py L51); also v1.2 I sectors (AP-18)
C_N = ["44", "45", "51", "52", "53", "54", "55", "56", "61", "62", "71", "72", "81"]   # v1.2 C sectors (AP-18), minus 518210
JC_FACTOR = 0.8   # v1.2 AP-19: JOB_CENTER when private workers / CBP jobs < 0.8 x the US ratio
NAICS2 = ["11", "21", "22", "23", "31", "32", "33", "42", "44", "45", "48", "49", "51", "52", "53", "54", "55", "56", "61", "62", "71", "72", "81", "92", "99"]
SIZE = ["n<5", "n5_9", "n10_19", "n20_49", "n50_99", "n100_249", "n250_499", "n500_999", "n1000"]
LOW_N = 500
DETAIL_FEATURES = ["small_est_share", "recent_housing_share", "per_capita_income", "commercial_tax_rate", "est_20plus_share",
                   "jobs_per_resident", "industrial_est_share", "production_transport_occ", "pre1960_housing_share",
                   "premium_ratio", "vacancy_rate", "worker_ratio", "underemployed_over_older_ratio", "median_gross_rent",
                   "prof_job_ratio", "labor_job_ratio", "unemployment_rate", "poverty_rate"]

def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

def load_pins():
    with open(os.path.join(HERE, "pins.json")) as f: return json.load(f)

def load_engine():
    got = sha256_file(ENGINE_PATH)
    if got != ENGINE_SHA256: raise SystemExit("engine sha256 mismatch: %s" % got)
    spec = importlib.util.spec_from_file_location("forrester", ENGINE_PATH)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

def num(x):
    try: v = float(x)
    except Exception: return None
    return None if v <= -111111111 else v   # Census sentinels (-666666666 etc.) -> null

def load_acs(acs_dir):
    """-> {table: {county fips5: {col: str}}} for SUMLEVEL 050 rows (GEO_ID 0500000US<fips>)."""
    D = {}
    for t in ACS_TABLES:
        out = {}
        with open(os.path.join(acs_dir, "acsdt5y2024-%s.dat" % t)) as fh:
            hdr = fh.readline().rstrip("\n").split("|")
            for l in fh:
                if not l.startswith("0500000US"): continue
                p = l.rstrip("\n").split("|"); out[p[0][9:]] = {hh: p[i] for i, hh in enumerate(hdr) if "_E" in hh}
        D[t] = out
    return D

def read_cbp(zip_path):
    cbp = {}
    with zipfile.ZipFile(zip_path) as z:
        name = [n for n in z.namelist() if n.lower().endswith(".txt")][0]
        for r in csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8")):
            g = r["fipstate"] + r["fipscty"]; n = r["naics"]
            c = cbp.setdefault(g, {"naics2": {}, "emp2": {}, "nf2": {}, "dc": 0, "size": None, "est": None, "emp": None, "flag": None})
            if n == "518210": c["dc"] = int(r["emp"])   # data centers (v1.2 AP-18: removed from C)
            if n == "------":
                c["est"] = int(r["est"]); c["emp"] = int(r["emp"]); c["flag"] = r["emp_nf"]
                c["size"] = {k: (0 if r[k] in ("N", "") else int(r[k])) for k in SIZE}   # 'N' -> 0 (Modeler AP-3)
            elif len(n) == 6 and n[2:] == "----":
                c["naics2"][n[:2]] = int(r["est"]); c["emp2"][n[:2]] = int(r["emp"]); c["nf2"][n[:2]] = r["emp_nf"]
    return cbp

def read_cbp19(zip_path):
    out = {}
    with zipfile.ZipFile(zip_path) as z:
        name = [n for n in z.namelist() if n.lower().endswith(".txt")][0]
        for r in csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8")):
            n = r["naics"]; g = r["fipstate"] + r["fipscty"]
            if n == "------" or (len(n) == 6 and n[2:] == "----"):
                out.setdefault(g, {})[n[:2] if n != "------" else "TOT"] = int(r["emp"])
            elif n == "518210":
                out.setdefault(g, {})["DC"] = int(r["emp"])
    return out

def load_c24070(path):
    """ACS C24070 (industry by class of worker), county rows only -> {fips: {col: str}}."""
    out = {}
    with open(path) as fh:
        hdr = fh.readline().rstrip("\n").split("|")
        for l in fh:
            if not l.startswith("0500000US"): continue
            p = l.rstrip("\n").split("|"); out[p[0][9:]] = {hh: p[i] for i, hh in enumerate(hdr) if "_E" in hh}
    return out

def read_geometry(zip_path):
    import shapefile  # pyshp, build-time only
    with zipfile.ZipFile(zip_path) as z:
        base = [n for n in z.namelist() if n.endswith(".shp")][0][:-4]
        r = shapefile.Reader(shp=io.BytesIO(z.read(base + ".shp")), dbf=io.BytesIO(z.read(base + ".dbf")), shx=io.BytesIO(z.read(base + ".shx")))
        feats = []
        for sr in r.iterShapeRecords():
            rec = sr.record.as_dict(); gi = sr.shape.__geo_interface__
            def ring(rg):
                out = []
                for p in rg:
                    q = [round(p[0], 3), round(p[1], 3)]
                    if not out or out[-1] != q: out.append(q)
                return out if len(out) >= 4 else None
            polys = [gi["coordinates"]] if gi["type"] == "Polygon" else gi["coordinates"]
            mp = []
            for poly in polys:
                rings = [ring(rg) for rg in poly]
                if rings[0] is not None: mp.append([rg for rg in rings if rg is not None])
            geom = {"type": "MultiPolygon", "coordinates": mp} if len(mp) != 1 else {"type": "Polygon", "coordinates": mp[0]}
            feats.append({"type": "Feature", "id": rec["GEOID"], "properties": {"g": rec["GEOID"], "n": rec["NAMELSAD"], "s": rec["STUSPS"]}, "geometry": geom})
        feats.sort(key=lambda f: f["id"])
    return {"type": "FeatureCollection", "features": feats}

def ratio(a, b): return None if a is None or not b else a / b
def r4(x, n=4): return None if x is None else round(x, n)

def jobs(e2, dc):
    """v1.2 AP-18: (C jobs, I jobs) from CBP NAICS2 employment; C excludes 518210 data centers."""
    return (sum(e2.get(k, 0) for k in C_N) - dc, sum(e2.get(k, 0) for k in INDUS))

def compute(D, cbp, C7):
    """Returns (munis for the engine, lr dict). Mirrors county_bars_recompute.py."""
    E = lambda t, g, n: num(D[t].get(g, {}).get("%s_E%03d" % (t.upper(), n)))
    munis = []
    for g in sorted(D["b01003"]):
        pop = E("b01003", g, 1)
        if pop is None: continue
        occ = E("c24010", g, 1)
        def o(m):
            a, b = E("c24010", g, m), E("c24010", g, m + 36); return None if a is None or b is None else a + b
        mg, sv, so, nt, pr = o(3), o(19), o(27), o(30), o(34)
        u = {"total": E("b25024", g, 1), "1_detached": E("b25024", g, 2), "1_attached": E("b25024", g, 3), "2_units": E("b25024", g, 4),
             "3_4_units": E("b25024", g, 5), "5_9_units": E("b25024", g, 6), "mobile_home": E("b25024", g, 10)}
        yb = E("b25034", g, 1)
        l60 = [E("b25034", g, i) for i in (9, 10, 11)]; l00 = [E("b25034", g, i) for i in (2, 3, 4)]
        pre60 = None if None in l60 else sum(l60); post00 = None if None in l00 else sum(l00)   # fail closed (no `or 0` fill)
        c = cbp.get(g)
        acs = {"population": pop, "per_capita_income": E("b19301", g, 1),
               "pct_mgmt_prof_occ": ratio(mg, occ), "pct_service_occ": ratio(sv, occ), "pct_sales_office_occ": ratio(so, occ),
               "pct_blue_collar_occ": None if nt is None or pr is None else ratio(nt + pr, occ), "pct_production_transport_occ": ratio(pr, occ),
               "units_in_structure": u if u["total"] else None, "vacancy_rate": ratio(E("b25002", g, 3), E("b25001", g, 1)),
               "unemployment_rate": ratio(E("b23025", g, 5), E("b23025", g, 3)), "poverty_rate": ratio(E("b17001", g, 2), E("b17001", g, 1)),
               "median_gross_rent": E("b25064", g, 1),
               "pct_built_before_1960": ratio(pre60, yb), "pct_built_2000_or_later": ratio(post00, yb)}
        cb = {"employment_total": c["emp"] if c else None, "establishments_total": c["est"] if c else None,
              "establishments_by_naics2": ({k: c["naics2"].get(k, 0) for k in NAICS2} if c else None),   # absent sector -> 0 (AP-4)
              "establishments_by_size_class": c["size"] if c else None}
        munis.append({"geoid": g, "name": g, "acs": acs, "cbp": cb, "tax": {"tax_rate_commercial_per_1000": None, "tax_rate_residential_per_1000": None},
                      "crime": {}, "schools": {}, "budget": {}})
    lr = {}
    for m in munis:
        g = m["geoid"]; c = cbp.get(g)
        if c is None: lr[g] = (None, None, None, "NO_CBP_ROW"); continue
        d = C7.get(g)
        def W7(k):   # v1.2 AP-19: private company + own-incorporated self-employed + private not-for-profit, industry offset k (2..14)
            if not d: return None
            v = [num(d.get("C24070_E%03d" % (base + k - 2))) for base in (16, 30, 44)]
            return None if any(x is None for x in v) else sum(v)
        w = {k: W7(k) for k in range(2, 15)}
        if any(v is None for v in w.values()) or c["emp"] is None: lr[g] = (None, None, None, "ACS_INDUSTRY_MISSING"); continue
        e2 = c["emp2"]; jC, jI = jobs(e2, c["dc"])
        t, u = e2.get("48", 0) + e2.get("49", 0), e2.get("22", 0)
        # spec v1.3-r02 AP-23: if CBP has no 48-49 and no 22 jobs the split is undefined. Those ACS workers are left unallocated
        # (not added to W_I or W_C) and the county is flagged SPLIT_UNDEFINED. The old tshare = 1.0 fill is removed (Auditor R2-2).
        if t + u > 0: tshare, split = t / (t + u), False
        else: tshare, split = 0.0, w[7] > 0
        wI = w[4] + w[5] + w[7] * tshare; wC = w[6] + w[8] + w[9] + w[10] + w[11] + w[12] + w[13]
        wAll = sum(w[k] for k in range(2, 14))   # all private-universe industries except public administration
        LC = wC / jC if jC > 0 and wC > 0 else None; LI = wI / jI if jI > 0 and wI > 0 else None
        lr[g] = (LC, LI, {"W_C": wC, "W_I": wI, "J_C": jC, "J_I": jI, "J_total": c["emp"], "W_total": wAll, "dc": c["dc"], "split_undefined": split}, None)
    return munis, lr

FLOOR_NULL = 50   # spec v1.3-r02 AP-21: C or I headline null when W_s or J_s < 50 ("not enough data"); 50-499 = LOW_N flag only

def in_pool(lr, g, side):
    """v1.3-r02 AP-23: only counties that get a headline (W and J >= 50, ratio defined) enter the z peer pool."""
    LC, LI, raw, _ = lr[g]
    if not raw: return False
    W, J = round(raw["W_" + side]), raw["J_" + side]
    return W >= FLOOR_NULL and J >= FLOOR_NULL and (LC if side == "C" else LI) is not None

def in_gpool(G, g, side):
    gx = G[g][2]
    if not gx: return False
    return min(gx[side]) >= FLOOR_NULL and (G[g][0] if side == "C" else G[g][1]) is not None

def run_engine(eng, munis, lr):
    res = eng.score_all({"municipalities": munis, "generated_at": "county_rci build", "state": "US counties (ACS 2020-24, CBP 2023)"})
    rows = {r["geoid"]: r for r in res["municipalities"]}
    stC = eng.peer_stats([math.log(lr[g][0]) for g in lr if in_pool(lr, g, "C")])
    stI = eng.peer_stats([math.log(lr[g][1]) for g in lr if in_pool(lr, g, "I")])
    return res, rows, stC, stI

def bar100(x, st, eng):
    return None if not x else 50 + 50 * max(-1, min(1, eng.zscore(math.log(x), st) / 2))

def R_of(b):
    s = [b[k]["score"] for k in ("housing_premium", "housing_worker", "housing_underemployed")]
    return None if any(v is None for v in s) else 50 + 50 * sum(s) / 3

def growth(cbp, cbp19, g):
    """Annualised log growth of CBP jobs 2019 -> 2023: (commercial-type, industrial). None where undefined (incl. FIPS absent in a vintage)."""
    a, b = cbp.get(g), cbp19.get(g)
    if not a or not b or a["emp"] is None or "TOT" not in b: return (None, None, None)
    jC23, jI23 = jobs(a["emp2"], a["dc"]); jC19, jI19 = jobs(b, b.get("DC", 0))   # v1.2: same split both years
    gC = math.log(jC23 / jC19) / 4 if jC23 > 0 and jC19 > 0 else None
    gI = math.log(jI23 / jI19) / 4 if jI23 > 0 and jI19 > 0 else None
    drv = {}
    for nm, secs, net in (("C", C_N, jC23 - jC19), ("I", INDUS, jI23 - jI19)):   # top driver: largest absolute NAICS2 job change
        ch = {k: a["emp2"].get(k, 0) - b.get(k, 0) for k in secs}; k = max(ch, key=lambda x: abs(ch[x]))
        drv[nm] = [k, ch[k], net, a["nf2"].get(k)]
    return (gC, gI, {"C": (jC19, jC23), "I": (jI19, jI23), "driver": drv})

def head(z1, z2, eng):
    parts = [(0.5, z) for z in (z1, z2) if z is not None]
    if not parts: return None
    w = sum(p[0] for p in parts)
    if w < eng.COVERAGE_MIN: return None
    return 50 + 50 * max(-1, min(1, sum(p[0] * p[1] for p in parts) / w / 2))

def sub100(z): return None if z is None else 50 + 50 * max(-1, min(1, z / 2))

def build(acs_dir, cbp_zip, bnd_zip, out_dir, cbp19_zip, c24070_path):
    eng = load_engine(); pins = load_pins()
    for t in ACS_TABLES:
        n = "acsdt5y2024-%s.dat" % t
        if sha256_file(os.path.join(acs_dir, n)) != pins[n]: raise SystemExit("input sha256 mismatch: " + n)
    for n, p in (("cbp23co.zip", cbp_zip), ("cbp19co.zip", cbp19_zip), ("cb_2024_us_county_20m.zip", bnd_zip)):
        if sha256_file(p) != pins[n]: raise SystemExit("input sha256 mismatch: " + n)
    if sha256_file(c24070_path) != pins["acsdt5y2024-c24070.dat"]: raise SystemExit("input sha256 mismatch: c24070")
    D = load_acs(acs_dir); C7 = load_c24070(c24070_path); cbp = read_cbp(cbp_zip); cbp19 = read_cbp19(cbp19_zip); gj = read_geometry(bnd_zip)
    names = {f["id"]: (f["properties"]["n"], f["properties"]["s"]) for f in gj["features"]}
    munis, lr = compute(D, cbp, C7)
    _v = [v[2] for v in lr.values() if v[2]]
    NAT_WJ = sum(r["W_total"] for r in _v) / sum(r["J_total"] for r in _v); JC_CUT = JC_FACTOR * NAT_WJ
    assert len(munis) == len(names) == 3222 and {m["geoid"] for m in munis} == set(names), "county set differs from boundaries"
    res, rows, stC, stI = run_engine(eng, munis, lr)
    G = {g: growth(cbp, cbp19, g) for g in lr}
    sgC = eng.peer_stats([G[g][0] for g in G if in_gpool(G, g, "C")]); sgI = eng.peer_stats([G[g][1] for g in G if in_gpool(G, g, "I")])
    counties, detail = [], {}
    for m in munis:
        g = m["geoid"]; name, st = names[g]; b = rows[g]["bars"]
        LC, LI, raw, why = lr[g]
        rec = {"g": g, "n": name, "s": st, "p": m["acs"]["population"]}
        Rv = R_of(b)
        gC, gI, gcounts = G[g]
        shortC = not in_pool(lr, g, "C") and bool(raw) and (round(raw["W_C"]) < FLOOR_NULL or raw["J_C"] < FLOOR_NULL)
        shortI = not in_pool(lr, g, "I") and bool(raw) and (round(raw["W_I"]) < FLOOR_NULL or raw["J_I"] < FLOOR_NULL)
        z1C = eng.zscore(math.log(LC), stC) if in_pool(lr, g, "C") else None; z1I = eng.zscore(math.log(LI), stI) if in_pool(lr, g, "I") else None
        z2C = eng.zscore(gC, sgC) if in_gpool(G, g, "C") else None; z2I = eng.zscore(gI, sgI) if in_gpool(G, g, "I") else None
        rec["R"] = r4(Rv, 2)   # 2 decimals: avoids double rounding vs the Modeler
        rec["C"] = None if shortC else r4(head(z1C, z2C, eng), 2); rec["I"] = None if shortI else r4(head(z1I, z2I, eng), 2)
        # sub-bars: [bar 0-100, z, US-county percentile]; growth also carries the annual log growth
        rec["Cw"] = [r4(sub100(z1C), 2), r4(z1C, 3), None if z1C is None else r4(eng.percentile(math.log(LC), stC), 1)]
        rec["Cg"] = [r4(sub100(z2C), 2), r4(z2C, 3), None if z2C is None else r4(eng.percentile(gC, sgC), 1), r4(gC, 4)]
        rec["Iw"] = [r4(sub100(z1I), 2), r4(z1I, 3), None if z1I is None else r4(eng.percentile(math.log(LI), stI), 1)]
        rec["Ig"] = [r4(sub100(z2I), 2), r4(z2I, 3), None if z2I is None else r4(eng.percentile(gI, sgI), 1), r4(gI, 4)]
        rec["LR_C"] = r4(LC); rec["LR_I"] = r4(LI)
        if raw:
            rec["w"] = [int(round(raw["W_C"])), int(raw["J_C"]), int(round(raw["W_I"])), int(raw["J_I"])]   # W_C, J_C, W_I, J_I
            rec["wj"] = [int(round(raw["W_total"])), int(raw["J_total"])]   # private-universe resident workers, all CBP jobs
            if raw["dc"]: rec["dc"] = raw["dc"]
            # v1.3-r02 AP-28: badge only when W_cov_total >= 50 and J_total >= 50
            if raw["J_total"] and raw["J_total"] >= FLOOR_NULL and raw["W_total"] >= FLOOR_NULL and raw["W_total"] / raw["J_total"] < JC_CUT: rec["job_center"] = True
            if raw["split_undefined"]: rec["su"] = 1   # SPLIT_UNDEFINED (AP-23): transportation/utility workers left unallocated
        if gcounts:
            rec["Cj"] = list(gcounts["C"]); rec["Ij"] = list(gcounts["I"])   # [jobs 2019, jobs 2023], same sector split
            rec["Cd"] = gcounts["driver"]["C"]; rec["Id"] = gcounts["driver"]["I"]   # [naics2, job change, net change, CBP 2023 noise flag]
        flags = []
        for side in ("C", "I"):   # v1.3-r02: LOW_N on workers or jobs < 500 (50-149 is the caution band), and on growth
            if raw and (round(raw["W_" + side]) < LOW_N or raw["J_" + side] < LOW_N): flags.append(side)
            if gcounts and min(gcounts[side]) < LOW_N: flags.append(side + "_growth")
        if flags: rec["low_n"] = flags
        x = {}
        if Rv is None: x["R"] = "HOUSING_INPUT_MISSING"
        if rec["C"] is None: x["C"] = why or ("BELOW_FLOOR_50" if shortC else None) or ("PR_NO_CBP_COVERAGE" if g.startswith("72") else "COMMERCIAL_RATIO_NOT_DEFINED")
        if rec["I"] is None: x["I"] = why or ("BELOW_FLOOR_50" if shortI else None) or ("PR_NO_CBP_COVERAGE" if g.startswith("72") else "INDUSTRIAL_RATIO_NOT_DEFINED")
        if x:
            if g.startswith("72"): x["C"] = x["I"] = "PR_NO_CBP_COVERAGE"
            rec["x"] = x
        # growth-missing reason per bar (FactChecker P15): FIPS absent in a CBP vintage vs zero sector jobs vs below the 50 floor
        gxr = {}
        for side, z2 in (("C", z2C), ("I", z2I)):
            if z2 is not None or g.startswith("72") or not raw: continue
            if not gcounts: gxr[side] = "GROWTH_FIPS_MISMATCH"
            elif min(gcounts[side]) == 0: gxr[side] = "GROWTH_ZERO_JOBS"
            else: gxr[side] = "GROWTH_BELOW_FLOOR_50"
        if gxr: rec["gx"] = gxr
        rec["b"] = {k: [r4(b[k]["score"]), b[k]["coverage"]] for k in BARS9}
        d = {}
        for bk in BARS9:
            for c in b[bk]["components"]:
                if c["feature"] in d or c["feature"] not in DETAIL_FEATURES: continue
                d[c["feature"]] = [None if c["value"] is None else float("%.4g" % c["value"]), None if c.get("z") is None else round(c["z"], 2)]
        detail[g] = d
        counties.append(rec)
    counties.sort(key=lambda c: c["g"])
    cnt = {"counties": len(counties), "R": sum(1 for c in counties if c["R"] is not None), "C": sum(1 for c in counties if c["C"] is not None),
           "I": sum(1 for c in counties if c["I"] is not None), "low_n_C": sum(1 for c in counties if "C" in c.get("low_n", [])),
           "low_n_I": sum(1 for c in counties if "I" in c.get("low_n", [])),
           "job_center": sum(1 for c in counties if c.get("job_center")), "growth_null_C": sum(1 for c in counties if c["Cg"][0] is None),
           "growth_null_I": sum(1 for c in counties if c["Ig"][0] is None)}
    fstats = res["feature_stats"]
    meta = {
        "title": "County R/C/I demand bars (static, precomputed)",
        "run_id": RUN_ID, "run_kind": "ANALOG", "run_date": "2026-12-01",
        "label": "ANALOG-none (no project). Model reading from Daniel's nine-bar Forrester engine; peer-relative; not a forecast. Educational. Proposed design, not live, not an offer.",
        "spec": "Forrester Systems Modeler equation_spec.md v1.3-r02 (sha256 %s) sections 3-4, run RCI-e8eb718-20261201" % SPEC_SHA256,
        "z_pool": {"C": {"n": stC["n"], "mean": round(stC["mean"], 4), "sd": round(stC["sd"], 4)}, "I": {"n": stI["n"], "mean": round(stI["mean"], 4), "sd": round(stI["sd"], 4)}}, "national_private_workers_per_job": round(NAT_WJ, 4), "job_center_cut": round(JC_CUT, 4),
        "engine": {"file": "scripts/data/county_rci/engine/forrester.py", "sha256": ENGINE_SHA256, "version": eng.VERSION, "modified": False},
        "equations": {
            "R": "50 + 50 * mean(housing_premium, housing_worker, housing_underemployed); null if any of the three is null",
            "C": "headline = 50 + 50 * clip((0.5*z1 + 0.5*z2)/sum_w/2, -1, 1); z1 = z(ln W_C/J_C); J_C = CBP jobs NAICS 44-45, 51 minus 518210, 52-56, 61, 62, 71, 72, 81; W_C = ACS C24070 private-class workers in retail, information, finance/real estate, professional/admin, education/health, arts/food, other services; z2 = z(ln(J_C 2023 / J_C 2019) / 4)",
            "I": "headline = 50 + 50 * clip((0.5*z1 + 0.5*z2)/sum_w/2, -1, 1); z1 = z(ln W_I/J_I); J_I = CBP jobs NAICS 31-33, 42, 48-49; W_I = ACS C24070 private-class workers in manufacturing + wholesale + transportation/warehousing/utilities x J_48-49/(J_48-49 + J_22); z2 = z(ln(J_I 2023 / J_I 2019) / 4)",
            "job_center": "badge when private-class resident workers (all industries except public administration) / all CBP 2023 jobs < 0.8 x the US ratio",
            "growth_driver": "NAICS2 sector with the largest absolute 2019-2023 job change, shown with its CBP 2023 noise flag (G low, H medium, J high noise)",
            "peers": "R: all 3,222 county-equivalents; C and I: counties with W and J >= 50 and a defined ratio (v1.3-r02 AP-23); population SD",
            "low_n": "flag when resident workers or jobs of that kind (2023, or 2019 or 2023 for growth) are below %d; the number is not changed. Below %d the figure is null (not enough data)" % (LOW_N, FLOOR_NULL)},
        "scale": "0 to 100. 50 = the typical U.S. county. Above 50: more resident workers of that kind than local jobs of that kind (C, I) or housing indicators above the typical county (R). Two standard deviations from typical saturate at 0 or 100.",
        "mapping": {"R": {"group": "Housing", "bars": ["housing_premium", "housing_worker", "housing_underemployed"]},
                    "C": {"group": "Workers and jobs (not engine bars)", "bars": []},
                    "I": {"group": "Workers and jobs (not engine bars)", "bars": []}},
        "bars": {k: {"label": eng.BARS[k]["label"], "group": eng.BARS[k]["group"], "polarity": eng.BARS[k]["polarity"],
                     "components": [{"feature": f, "weight": w, "sign": s} for f, w, s in eng.BARS[k]["components"]], "notes": eng.BARS[k]["notes"]} for k in BARS9},
        "features": {k: {"formula": ("no nationwide public source; null for every county" if k == "commercial_tax_rate" else eng.FEATURES[k][2]), "peer_mean": fstats[k]["mean"], "peer_sd": fstats[k]["sd"], "peer_n": fstats[k]["n"]} for k in DETAIL_FEATURES},
        "sources": {
            "acs": {"label": "American Community Survey 5-year, county (B01003, B19301, C24010, B25024, B25034, B25001, B25002, B23025, B17001, B25064)",
                    "vintage": "2020-2024", "expires_on": "2027-12-31", "expiry_rule": "vintage_end + 36 months (same rule as the nationwide data branch)",
                    "url": "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/"},
            "acs_industry": {"label": "American Community Survey 5-year, county, C24070 (industry by class of worker); workers side of C and I", "vintage": "2020-2024", "expires_on": "2027-12-31",
                             "url": "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/"},
            "cbp": {"label": "County Business Patterns, county (establishments by NAICS2 and size class; employment, week of March 12, 2023). Excludes government, self-employed, most agriculture; employment carries Census noise infusion.",
                    "vintage": "2023", "expires_on": "2027-12-31", "expiry_rule": "JUDGMENT: vintage_end + 48 months (2023 is the latest CBP; Census has announced no 2024 release)",
                    "url": "https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip"},
            "cbp_2019": {"label": "County Business Patterns 2019, county (employment by NAICS2); used only for the 2019 to 2023 job-growth sub-bar", "vintage": "2019", "expires_on": "2027-12-31",
                         "expiry_rule": "tied to the 2023 vintage it is compared with", "url": "https://www2.census.gov/programs-surveys/cbp/datasets/2019/cbp19co.zip"},
            "geometry": {"label": "Census cartographic boundary, counties and county-equivalents, 1:20,000,000, coordinates rounded to 3 decimals (about 100 m); display only",
                         "vintage": "2024", "url": "https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_20m.zip"}},
        "refresh": "Rebuild with build_county_rci.py when Census publishes a new ACS 5-year (each December) or a new CBP year. The page shows a stale label once a source passes its review date.",
        "judgments": ["CBP size-class cells marked N (withheld) are counted as 0 (Modeler AP-3).", "Sectors absent from a county's CBP file are counted as 0 (AP-4).",
                      "Storefronts and local businesses = NAICS 44-45, 51 (data centers 518210 removed), 52-56, 61, 62, 71, 72, 81; industrial = NAICS 31-33, 42, 48-49. Farms, mining, utilities, construction and government are on neither bar (AP-18, Daniel decision 9).",
                      "Resident workers are near-matched to County Business Patterns: private companies, incorporated self-employed and private non-profits; transportation and utilities are split using the county's own job mix (AP-19). Private-household, railroad and farm-production workers remain a known mismatch (AP-22).",
                      "Where a county has no transportation or utility jobs at all, that split is undefined: those resident workers are left out of both bars and the county is flagged (AP-23). No split is guessed.",
                      "Storefronts or industrial is Not scorable when the county has fewer than 50 resident workers or 50 local jobs of that kind; 50 to 499 shows the number with a low-count note (AP-21). Counties below the floor are left out of the comparison statistics (AP-23).",
                      "The job-center badge compares the county with the U.S. ratio of resident workers to jobs (cut at 0.8 of it), and needs at least 50 workers and 50 jobs (AP-19, AP-22, AP-28).", "Comparison group: all US counties with enough data for that figure (AP-7, AP-23).", "C and I are a 50/50 blend of a worker-to-jobs reading and a 2019-2023 job-growth reading (AP-8). Growth is blank where a county code differs between the 2019 and 2023 files (Connecticut, some Alaska areas); no crosswalk is applied."],
        "gaps": {"PR_NO_CBP_COVERAGE": "78 Puerto Rico municipios: CBP has no PR rows, so C and I are null; R is computed from ACS.",
                 "NO_CBP_ROW": "Kalawao County HI (15005) and King County TX (48269) have no CBP county row: C and I are null with this reason.",
                 "growth_fips_mismatch": "Job growth (2019 to 2023) is blank where the county code is absent in either CBP vintage; the headline then uses the worker sub-bar alone.",
                 "commercial_tax_rate": "No nationwide public source; null for every county; business_new_enterprise runs at coverage 0.85.",
                 "premium_housing": "housing_premium uses the engine's detached-home measure for now (Modeler AP-5)."},
        "counts": cnt,
        "reason_codes": {"PR_NO_CBP_COVERAGE": "Puerto Rico is not in County Business Patterns, so there is not enough data for this bar.",
                         "NO_CBP_ROW": "This county has no County Business Patterns 2023 row, so there is not enough data for this bar.",
                         "ACS_INDUSTRY_MISSING": "The workers-by-industry table has no usable value for this county.",
                         "COMMERCIAL_RATIO_NOT_DEFINED": "The commercial worker or job count is zero or missing.",
                         "BELOW_FLOOR_50": "Fewer than 50 resident workers or 50 local jobs of this kind, so there is not enough data for this bar.",
                         "GROWTH_FIPS_MISMATCH": "Job growth not available: this county\u2019s code differs between the 2019 and 2023 business files, so the figure uses the worker reading alone.",
                         "GROWTH_ZERO_JOBS": "Job growth not available: the business files show no jobs of this kind here in 2019 or in 2023, so the figure uses the worker reading alone.",
                         "GROWTH_BELOW_FLOOR_50": "Job growth not available: fewer than 50 jobs of this kind here in 2019 or in 2023, so the figure uses the worker reading alone.",
                         "SPLIT_UNDEFINED": "This county has no transportation, warehousing or utility jobs in County Business Patterns 2023, so its transportation and utility workers are not counted on either bar (no guessed split).",
                         "INDUSTRIAL_RATIO_NOT_DEFINED": "The industrial worker or job count is zero or missing.",
                         "HOUSING_INPUT_MISSING": "At least one housing input is missing for this county."},
    }
    os.makedirs(out_dir, exist_ok=True)
    def dump(name, obj):
        p = os.path.join(out_dir, name)
        with open(p, "w", encoding="utf-8", newline="\n") as f: json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
        return p
    outs = {"county_rci.json": dump("county_rci.json", {"meta": meta, "counties": counties}),
            "county_rci_detail.json": dump("county_rci_detail.json", detail),
            "counties.geojson": dump("counties.geojson", gj)}
    man = {"builder": "scripts/data/county_rci/build_county_rci.py", "engine_sha256": ENGINE_SHA256, "inputs_sha256": pins,
           "outputs": {k: {"sha256": sha256_file(p), "bytes": os.path.getsize(p)} for k, p in outs.items()}, "counts": cnt}
    with open(os.path.join(out_dir, "MANIFEST.json"), "w", newline="\n") as f: json.dump(man, f, indent=1, sort_keys=True); f.write("\n")
    return meta, counties

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--acs-dir", default="/workspace/artifacts/builds/nationwide_data_20261201/raw/acs")
    ap.add_argument("--cbp-zip", default="/workspace/urban-dynamics/data/ri/raw/cbp/cbp23co.zip")
    ap.add_argument("--cbp19-zip", default="/workspace/artifacts/research/county_demand_bars_20261201/sources/cbp19co.zip")
    ap.add_argument("--boundaries-zip", default="/workspace/artifacts/builds/county_demand_bars_plan_20261201/evidence/cb_2024_us_county_20m.zip")
    ap.add_argument("--c24070", default="/workspace/artifacts/research/county_demand_bars_20261201/sources/acsdt5y2024-c24070.dat")
    ap.add_argument("--out", default="client/public/data/county-rci")
    a = ap.parse_args()
    meta, counties = build(a.acs_dir, a.cbp_zip, a.boundaries_zip, a.out, a.cbp19_zip, a.c24070)
    print(json.dumps(meta["counts"]))
