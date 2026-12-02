#!/usr/bin/env python3
"""Tract and block-group R/C/I (Modeler equation_spec_tract.md, run RCI-TRACT-e8eb718-20261201). Label ANALOG.
Port of the Modeler's tract_bars_recompute.py using the same unmodified engine as the county build
(scripts/data/county_rci/engine/forrester.py, sha 5b40dbf9...). No network, no DB. Educational. Proposed design, not live, not an offer.

  Peers (AP-9): own-state tracts (or block groups) with population >= 300. Areas under 300 are drawn but not scored.
  R (AP-13): 50 + 50 * mean of the available housing bars (premium, worker, underemployed); needs >= 2 of 3; flagged R_partial at 2.
  C, I (AP-10): LODES 8.5 RAC (resident workers by industry of job) / WAC (jobs located here), same year.
     industrial = CNS05 (31-33) + CNS06 (42) + CNS08 (48-49); commercial = CNS07 + CNS09..CNS19 (v1.2 AP-18).
     sub-bar 1 = z(ln LR_s); sub-bar 2 = z(g_s), g_s = ln(J_s,t / J_s,t0) / (t - t0); t = 2024, t0 = 2019 (MI: 2021, 2017, "outdated").
     headline = 50 + 50 * clip((0.5 z1 + 0.5 z2) / sum_w / 2, -1, 1).  JOB_CENTER if J_C + J_I > W_C + W_I.  LOW_N if J_s < 100.
  AK and PR: "not enough data" for C and I (hub pick H-LODES). R still computed from ACS.
  BG fallbacks (AP-12): poverty (B17001 has no BG rows) and median gross rent / per-capita income where null take the tract value, flagged.
  Comparison group for map shading (hub pick, Dec 1, 2026): each tract / block group is ranked against the others in the SAME county
     (percentile of the bar value above); counties with < 5 scored areas are not ranked. Never filled from a neighbour.
  Firm-age panel (AP-11): LODES WAC JT02 CFA01-03 share (firm age 0-5 years, national firm), drill-down only.

Outputs, per state (lazy-loaded by the /map page when a county in that state is picked):
  client/public/data/tract-rci/<st>_tract.json, <st>_bg.json  (GeoJSON, simplified, values in properties)
  client/public/data/tract-rci/index.json                    (states built, vintages, sizes, sha256)
"""
import argparse, collections, csv, gzip, hashlib, importlib.util, io, json, math, os, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
ENG_PATH = os.path.join(ROOT, "scripts", "data", "county_rci", "engine", "forrester.py")
ENGINE_SHA = "5b40dbf96120472ba31d2c29a58fbc12871c3e59a3bb3eac7009f8733140364d"
RUN_ID = "tract-rci-20261201-r01"   # Legal L44 pattern ([level]-rci-YYYYMMDD-rNN); was RCI-TRACT-e8eb718-20261201 (AUTO_PICK)
TABLES = ["b01003", "b19301", "c24010", "b25024", "b25034", "b25001", "b25002", "b23025", "b17001", "b25064"]
# state FIPS -> (postal, lowercase LODES code, year t, year t0, note). Only states listed here are built.
LODES_YEARS = {"13": ("GA", "ga", 2024, 2019, None), "54": ("WV", "wv", 2024, 2019, None),
               "26": ("MI", "mi", 2021, 2017, "outdated (2021): Michigan LODES workplace files for 2022-2024 are not published")}
NO_LODES = {"02": "Alaska: not enough data (no LODES workplace files after 2016)", "72": "Puerto Rico: not enough data (not in LODES)"}
IND = ["CNS05", "CNS06", "CNS08"]
COM = ["CNS07"] + ["CNS%02d" % i for i in range(9, 20)]   # v1.2 AP-18: 44-45, 51-56, 61, 62, 71, 72, 81 (LODES cannot remove 518210 data centers)
CNS = ["CNS%02d" % i for i in range(1, 21)]
NAICS_OF = {"CNS01": "11", "CNS02": "21", "CNS03": "22", "CNS04": "23", "CNS05": "31", "CNS06": "42", "CNS07": "44", "CNS08": "48", "CNS09": "51",
            "CNS10": "52", "CNS11": "53", "CNS12": "54", "CNS13": "55", "CNS14": "56", "CNS15": "61", "CNS16": "62", "CNS17": "71", "CNS18": "72", "CNS19": "81", "CNS20": "92"}
MIN_POP = 300
LOW_N = 100

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

def load_engine():
    assert sha(ENG_PATH) == ENGINE_SHA, "engine modified"
    spec = importlib.util.spec_from_file_location("forrester", ENG_PATH); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m

def num(x):
    try: v = float(x)
    except Exception: return None
    return None if v <= -111111111 else v

def load_acs(acs_dir, st):
    D = {}
    pre = tuple("%sUS%s" % (sl, st) for sl in ("1400000", "1500000"))
    for t in TABLES:
        out = {}
        with open(os.path.join(acs_dir, "acsdt5y2024-%s.dat" % t)) as fh:
            hdr = fh.readline().rstrip("\n").split("|")
            idx = [(i, h) for i, h in enumerate(hdr) if "_E" in h]
            for l in fh:
                if not l.startswith(pre): continue
                p = l.rstrip("\n").split("|"); out[p[0][9:]] = {h: p[i] for i, h in idx}
        D[t] = out
    return D

def lodes(fn, key, lvl, cols):
    d = {}
    with gzip.open(fn, "rt") as fh:
        for r in csv.DictReader(fh):
            g = r[key][:lvl]; x = d.setdefault(g, collections.Counter())
            for c in cols: x[c] += int(r[c])
    return d

def load_lodes(lodes_dir, ab, y, y0, lvl):
    p = lambda kind, jt, yr: os.path.join(lodes_dir, "%s_%s_S000_%s_%d.csv.gz" % (ab, kind, jt, yr))
    return {"wac": lodes(p("wac", "JT00", y), "w_geocode", lvl, ["C000"] + CNS),
            "rac": lodes(p("rac", "JT00", y), "h_geocode", lvl, ["C000"] + CNS),
            "wac0": lodes(p("wac", "JT00", y0), "w_geocode", lvl, ["C000"] + IND + COM),
            "fa": lodes(p("wac", "JT02", y), "w_geocode", lvl, ["C000", "CFA01", "CFA02", "CFA03", "CFA04", "CFA05"])}

def ratio(a, b): return None if a is None or not b else a / b

def record(D, L, g, lvl):
    E = lambda t, gg, n: num(D[t].get(gg, {}).get("%s_E%03d" % (t.upper(), n)))
    flags = []
    pop = E("b01003", g, 1)
    if pop is None: return None
    tp = g[:11]
    def fb(t, n):
        v = E(t, g, n)
        if v is None and lvl == 12:
            v = E(t, tp, n)
            if v is not None: flags.append("%s_%03d=TRACT_PARENT" % (t.upper(), n))
        return v
    occ = E("c24010", g, 1)
    def o(m):
        a, b = E("c24010", g, m), E("c24010", g, m + 36); return None if a is None or b is None else a + b
    mg, sv, so, nt, pr = o(3), o(19), o(27), o(30), o(34)
    u = {"total": E("b25024", g, 1), "1_detached": E("b25024", g, 2), "1_attached": E("b25024", g, 3), "2_units": E("b25024", g, 4),
         "3_4_units": E("b25024", g, 5), "5_9_units": E("b25024", g, 6), "mobile_home": E("b25024", g, 10)}
    yb = E("b25034", g, 1); pre60 = sum(E("b25034", g, i) or 0 for i in (9, 10, 11)); post00 = sum(E("b25034", g, i) or 0 for i in (2, 3, 4))
    if lvl == 12 and E("b17001", g, 1) is None:
        pv = ratio(E("b17001", tp, 2), E("b17001", tp, 1)); flags.append("POVERTY=TRACT_PARENT")
    else: pv = ratio(E("b17001", g, 2), E("b17001", g, 1))
    W = L["wac"].get(g, collections.Counter()) if L else collections.Counter()
    R_ = L["rac"].get(g, collections.Counter()) if L else collections.Counter()
    acs = {"population": pop, "per_capita_income": fb("b19301", 1), "pct_mgmt_prof_occ": ratio(mg, occ), "pct_service_occ": ratio(sv, occ),
           "pct_sales_office_occ": ratio(so, occ), "pct_blue_collar_occ": None if nt is None or pr is None else ratio(nt + pr, occ),
           "pct_production_transport_occ": ratio(pr, occ), "units_in_structure": u if u["total"] else None,
           "vacancy_rate": ratio(E("b25002", g, 3), E("b25001", g, 1)), "unemployment_rate": ratio(E("b23025", g, 5), E("b23025", g, 3)),
           "poverty_rate": pv, "median_gross_rent": fb("b25064", 1), "pct_built_before_1960": ratio(pre60, yb), "pct_built_2000_or_later": ratio(post00, yb)}
    cbp = {"employment_total": W["C000"] or None, "establishments_total": W["C000"] or None,
           "establishments_by_naics2": {NAICS_OF[k]: W[k] for k in CNS} if W["C000"] else None, "establishments_by_size_class": None}
    return {"geoid": g, "name": g, "acs": acs, "cbp": cbp, "tax": {}, "crime": {}, "schools": {}, "budget": {}, "_flags": flags, "_W": W, "_R": R_}

def head(z1, z2):
    p = [(0.5, z) for z in (z1, z2) if z is not None]
    if not p: return None
    return 50 + 50 * max(-1, min(1, sum(a * b for a, b in p) / sum(a for a, _ in p) / 2))

def sub(z): return None if z is None else 50 + 50 * max(-1, min(1, z / 2))
def r1(x): return None if x is None else round(x, 1)

MIN_PEERS = 5   # Modeler v1.3 AP-25: same-county peers need >= 5 areas with pop >= 300, else own-state peers
ACS_FEATS = ("vacancy_rate", "poverty_rate", "pct_built_before_1960", "median_gross_rent", "unemployment_rate")
PEER_CODE = {"county": "c", "state_fallback": "s", "state_fallback_sd0": "s0"}

def score_level(eng, D, L, st, lvl, y, y0):
    """Port of the Modeler's tract_bars_recompute.py v1.3 (AP-24..27): peers are same-county areas with pop >= 300;
    own-state peers when the county has < 5 (AP-25) or a zero-variance ACS input (AP-26, R and the nine bars);
    C/I use county stats with per-feature state fallback on zero variance; JOB_CENTER = W_all/J_all < 0.8 x the county's
    own LODES C000 ratio (AP-24), else 0.8 x the state ratio (AP-27). Never fills an area from a neighbour."""
    keys = sorted(g for g in D["b01003"] if g.startswith(st) and len(g) == lvl)
    recs_all = {g: record(D, L, g, lvl) for g in keys}
    recs = [r for r in recs_all.values() if r and (r["acs"]["population"] or 0) >= MIN_POP]
    res_st = eng.score_all({"municipalities": recs, "generated_at": "2026-12-01", "state": st})
    rows_st = {r["geoid"]: r for r in res_st["municipalities"]}
    rows, peer_of, st_of, fa_st_of, info = dict(rows_st), {}, {}, {}, {}
    by_cty = collections.defaultdict(list)
    for r in recs: by_cty[r["geoid"][:5]].append(r)
    if L:
        LRs = {}
        for r in recs:
            W, R_ = r["_W"], r["_R"]; jI = sum(W[k] for k in IND); jC = sum(W[k] for k in COM); wI = sum(R_[k] for k in IND); wC = sum(R_[k] for k in COM)
            w0 = L["wac0"].get(r["geoid"], collections.Counter()); jI0 = sum(w0[k] for k in IND); jC0 = sum(w0[k] for k in COM)
            yrs = y - y0
            LRs[r["geoid"]] = {"LR_C": wC / jC if jC > 0 and wC > 0 else None, "LR_I": wI / jI if jI > 0 and wI > 0 else None,
                               "gC": math.log(jC / jC0) / yrs if jC > 0 and jC0 > 0 else None, "gI": math.log(jI / jI0) / yrs if jI > 0 and jI0 > 0 else None,
                               "raw": [wC, jC, jC0, wI, jI, jI0], "all": [R_["C000"], W["C000"]]}
        def stats_of(gs):
            return {k: eng.peer_stats([(math.log(LRs[g][k]) if k.startswith("LR") else LRs[g][k]) for g in gs if LRs[g][k] is not None]) for k in ("LR_C", "LR_I", "gC", "gI")}
        st_state = stats_of(list(LRs))
        fa = L["fa"]
        def fashare(g):
            x = fa.get(g)
            if not x or not x["C000"]: return None
            return (x["CFA01"] + x["CFA02"] + x["CFA03"]) / x["C000"]
        faS = {g: fashare(g) for g in LRs}
        st_new_st = eng.peer_stats([v for v in faS.values() if v is not None])
        cty_W, cty_J = collections.Counter(), collections.Counter()
        for g, rec in L["rac"].items():
            if len(g) == lvl: cty_W[g[:5]] += rec["C000"]
        for g, rec in L["wac"].items():
            if len(g) == lvl: cty_J[g[:5]] += rec["C000"]
        sJ = sum(cty_J.values()); state_ratio = sum(cty_W.values()) / sJ if sJ else None
    for cty, rc in by_cty.items():
        gs = [r["geoid"] for r in rc]; n = len(gs)
        acs_sd0 = [ft for ft in ACS_FEATS if (lambda s_: s_["n"] >= 2 and s_["sd"] == 0)(eng.peer_stats([r["acs"][ft] for r in rc if r["acs"].get(ft) is not None]))]
        if n < MIN_PEERS:
            peer_of[cty] = ("state_fallback", n)
            if L: st_of[cty] = st_state; fa_st_of[cty] = st_new_st
            continue
        res_c = eng.score_all({"municipalities": rc, "generated_at": "2026-12-01", "state": cty})
        if acs_sd0: peer_of[cty] = ("state_fallback_sd0", n)
        else:
            peer_of[cty] = ("county", n)
            for r in res_c["municipalities"]: rows[r["geoid"]] = r
        if L:
            cst = stats_of(gs); mix = dict(cst)
            for k, s_ in cst.items():
                if s_["n"] >= 2 and s_["sd"] == 0: mix[k] = st_state[k]
            st_of[cty] = mix
            sn = eng.peer_stats([faS[g] for g in gs if faS[g] is not None])
            fa_st_of[cty] = st_new_st if (sn["n"] >= 2 and sn["sd"] == 0) else sn
    info = {"too_few": sum(1 for v in peer_of.values() if v[0] == "state_fallback"), "sd0": sum(1 for v in peer_of.values() if v[0] == "state_fallback_sd0"),
            "county": sum(1 for v in peer_of.values() if v[0] == "county"), "counties": len(by_cty)}
    out = {}
    for g in keys:
        r = recs_all[g]
        if r is None or (r["acs"]["population"] or 0) < MIN_POP:
            out[g] = {"x": "POP_UNDER_300", "pop": None if r is None else int(r["acs"]["population"])}
            continue
        cty = g[:5]; pm, pn = peer_of[cty]
        b = rows[g]["bars"]; s3 = [b[k]["score"] for k in ("housing_premium", "housing_worker", "housing_underemployed")]
        av = [v for v in s3 if v is not None]
        rec = {"pop": int(r["acs"]["population"]), "R": r1(50 + 50 * sum(av) / len(av)) if len(av) >= 2 else None, "p": [PEER_CODE[pm], pn]}
        if len(av) == 2: rec["rp"] = 1
        rec["Rs"] = [None if v is None else round(v, 2) for v in s3]   # housing sub-bars (engine scores, -1..+1); shown as Higher-cost / Mid-range / Lower-cost homes
        fl = sorted(set(x.split("=")[0] for x in r["_flags"]))
        if fl: rec["f"] = fl
        if L:
            v = LRs[g]; stt = st_of[cty]
            z = lambda k: None if v[k] is None or stt[k]["n"] < 1 else eng.zscore(math.log(v[k]) if k.startswith("LR") else v[k], stt[k])
            rec["C"] = r1(head(z("LR_C"), z("gC"))); rec["I"] = r1(head(z("LR_I"), z("gI")))
            rec["Cs"] = [r1(sub(z("LR_C"))), r1(sub(z("gC")))]; rec["Is"] = [r1(sub(z("LR_I"))), r1(sub(z("gI")))]
            wC, jC, jC0, wI, jI, jI0 = v["raw"]
            rec["w"] = [wC, jC, jC0, wI, jI, jI0]
            W_all, J_all = v["all"]; twj = W_all / J_all if J_all else None
            cwj = cty_W.get(cty, 0) / cty_J[cty] if cty_J.get(cty) else None
            cut = 0.8 * cwj if cwj is not None else (0.8 * state_ratio if state_ratio is not None else None)
            if twj is not None and cut is not None and twj < cut and W_all >= 50 and J_all >= 50: rec["jc"] = 1   # AP-28 floor also gates the badge
            rec["wj"] = [None if twj is None else round(twj, 3), None if cwj is None else round(cwj, 3)]
            ln = [k for k, j in (("C", jC), ("I", jI)) if j < LOW_N]
            if ln: rec["ln"] = ln
            nz = [k for k, j in (("C", jC), ("I", jI)) if j == 0]
            if nz: rec["nj"] = nz          # no jobs of that kind located here (AP-14 label)
            nf = faS.get(g); sn = fa_st_of[cty]
            if nf is not None: rec["nf"] = [round(nf, 3), None if sn["n"] < 1 else round(eng.zscore(nf, sn), 2)]
        else:
            rec["C"] = rec["I"] = None; rec["x"] = "NO_LODES"
        out[g] = rec
    return out, len(recs), info

# ---- geometry: Douglas-Peucker simplification, coordinates rounded ----
def _dp(pts, tol):
    if len(pts) < 3: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop(); ax, ay = pts[a]; bx, by = pts[b]; dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy
        best, bi = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if L2 == 0: d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2)); qx, qy = ax + t * dx, ay + t * dy; d = (px - qx) ** 2 + (py - qy) ** 2
            if d > best: best, bi = d, i
        if bi > 0 and best > tol * tol:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]

def read_shapes(zip_path, tol, nd):
    import shapefile
    with zipfile.ZipFile(zip_path) as z:
        base = [n for n in z.namelist() if n.endswith(".shp")][0][:-4]
        r = shapefile.Reader(shp=io.BytesIO(z.read(base + ".shp")), dbf=io.BytesIO(z.read(base + ".dbf")), shx=io.BytesIO(z.read(base + ".shx")))
        out = {}
        for sr in r.iterShapeRecords():
            rec = sr.record.as_dict(); gi = sr.shape.__geo_interface__
            polys = [gi["coordinates"]] if gi["type"] == "Polygon" else gi["coordinates"]
            mp = []
            for poly in polys:
                rings = []
                for k, rg in enumerate(poly):
                    s = _dp([tuple(p) for p in rg], tol); q = []
                    for x, y in s:
                        pt = [round(x, nd), round(y, nd)]
                        if not q or q[-1] != pt: q.append(pt)
                    if len(q) >= 4: rings.append(q)
                    elif k == 0: break
                if rings: mp.append(rings)
            if not mp: continue
            geom = {"type": "MultiPolygon", "coordinates": mp} if len(mp) != 1 else {"type": "Polygon", "coordinates": mp[0]}
            out[rec["GEOID"]] = (rec.get("NAMELSAD") or rec.get("NAME"), geom)
    return out

def encode(geom, nd):
    """Compact geometry: list of polygons -> rings -> flat delta-encoded integers in units of 10^-nd degrees.
    Decoded by client/src/lib/tractRci.ts decodeGeometry(). Cuts file size about 2-3x vs plain GeoJSON."""
    k = 10 ** nd
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    out = []
    for poly in polys:
        rr = []
        for ring in poly:
            flat, px, py = [], 0, 0
            for x, y in ring:
                ix, iy = int(round(x * k)), int(round(y * k)); flat += [ix - px, iy - py]; px, py = ix, iy
            rr.append(flat)
        out.append(rr)
    return out

def build(acs_dir, lodes_dir, bnd_dir, out_dir, states, tol=0.0003, nd=4):
    eng = load_engine(); os.makedirs(out_dir, exist_ok=True)
    index = {"run_id": RUN_ID, "label": "ANALOG", "spec": "equation_spec_tract.md (Modeler, Dec 1, 2026; sha256 750d8170...eb46, builds on county v1.3-r02 ea1f4855)", "engine_sha256": ENGINE_SHA,
             "spec_version": "tract v1.3 (same-county peers, AP-24..27)",
             "comparison_group": "Tracts (or block groups) in the same county with population >= 300; own-state areas when the county has fewer than %d or an input does not vary within the county (Modeler v1.3 AP-24..26)" % MIN_PEERS,
             "peer_codes": {"c": "same county", "s": "own state: fewer than %d areas in this county" % MIN_PEERS, "s0": "own state for homes: an input does not vary within this county"},
             "levels": {"tract": "census tract", "bg": "block group"},
             "sources": {"acs": {"label": "U.S. Census Bureau, American Community Survey 5-year, tracts and block groups", "vintage": "2020-2024", "expires_on": "2027-12-31"},
                         "lodes": {"label": "U.S. Census Bureau, LEHD Origin-Destination Employment Statistics (LODES 8.5), workplace and residence area files", "release": "data vintage 20261014_0725",
                                   "url": "https://lehd.ces.census.gov/data/lodes/LODES8/"},
                         "geometry": {"label": "U.S. Census Bureau cartographic boundary files 1:500,000, tracts and block groups", "vintage": "2024", "url": "https://www2.census.gov/geo/tiger/GENZ2024/shp/",
                                      "encoding": "tract-rci-compact-1 (delta-encoded integers, see client/src/lib/tractRci.ts)", "simplified": "Douglas-Peucker tolerance %.4f degrees, coordinates rounded to %d decimals" % (tol, nd)}},
             "reason_codes": {"POP_UNDER_300": "Fewer than 300 residents: not compared with other areas (peer rule).",
                              "NO_LODES": "Not enough data: Census job-location files (LODES) do not cover this state for recent years.",
                              "NO_JOBS": "No jobs of this kind are located here, so the worker reading cannot be computed."},
             "no_lodes_states": NO_LODES, "states": {}}
    for st in states:
        ab_info = LODES_YEARS.get(st)
        D = load_acs(acs_dir, st)
        entry = {"files": {}, "counts": {}}
        if ab_info:
            postal, ab, y, y0, note = ab_info
            entry.update({"postal": postal, "lodes_year": y, "growth_from": y0, "note": note})
        for lvl, lv in ((11, "tract"), (12, "bg")):
            L = load_lodes(lodes_dir, ab_info[1], ab_info[2], ab_info[3], lvl) if ab_info else None
            vals, n, pinfo = score_level(eng, D, L, st, lvl, *(ab_info[2:4] if ab_info else (None, None)))
            shapes = read_shapes(os.path.join(bnd_dir, "cb_2024_%s_%s_500k.zip" % (st, lv)), tol, nd)
            feats = []
            for g in sorted(shapes):
                name, geom = shapes[g]
                p = {"g": g}; p.update(vals.get(g, {"x": "NO_ACS_ROW"}))   # name derived from GEOID client-side (tractRci.ts areaName)
                p["q"] = encode(geom, nd)
                feats.append(p)
            fc = {"format": "tract-rci-compact-1", "scale": 10 ** nd, "level": lv, "state": st, "features": feats}
            fn = "%s_%s.json" % (st, lv); fp = os.path.join(out_dir, fn)
            with open(fp, "w") as fh: json.dump(fc, fh, separators=(",", ":"), sort_keys=True)
            entry["files"][lv] = {"file": fn, "bytes": os.path.getsize(fp), "sha256": sha(fp), "features": len(feats)}
            entry["counts"][lv] = {"peers": n, "R_null": sum(1 for f in feats if f.get("R") is None and "x" not in f),
                                   "C_null": sum(1 for f in feats if f.get("C") is None and f.get("x") in (None, "NO_LODES")),
                                   "I_null": sum(1 for f in feats if f.get("I") is None and f.get("x") in (None, "NO_LODES")),
                                   "pop_under_300": sum(1 for f in feats if f.get("x") == "POP_UNDER_300"),
                                   "no_geometry_match": len(set(vals) - set(shapes)), "peer_fallback": pinfo}
        index["states"][st] = entry
        print(st, json.dumps(entry["counts"]), {k: v["bytes"] for k, v in entry["files"].items()}, flush=True)
    with open(os.path.join(out_dir, "index.json"), "w") as fh: json.dump(index, fh, indent=1, sort_keys=True)
    return index

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--acs-dir", default="/workspace/artifacts/builds/nationwide_data_20261201/raw/acs")
    ap.add_argument("--lodes-dir", default="/workspace/artifacts/research/county_demand_bars_20261201/sources/lodes")
    ap.add_argument("--boundaries-dir", default="/workspace/artifacts/builds/tract_rci_inputs_20261201/boundaries")
    ap.add_argument("--out", default=os.path.join(ROOT, "client", "public", "data", "tract-rci"))
    ap.add_argument("--states", default="13,26,54")
    a = ap.parse_args()
    build(a.acs_dir, a.lodes_dir, a.boundaries_dir, a.out, a.states.split(","))
