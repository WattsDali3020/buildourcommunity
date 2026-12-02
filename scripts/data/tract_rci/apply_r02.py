"""Overlay the Modeler's tract/block-group r02 values onto the compact map files.

Run RCI-TRACT-e8eb718-20261201 (ANALOG). The Modeler's tract_bars_recompute.py
(research/county_demand_bars_20261201, r02 rules: floor <50 -> null, 50-149 LOW_N,
floor-null rows out of the z pools, same-county peers, JOB_CENTER vs county ratio)
was re-run unchanged except that its output paths point to a scratch folder and it
also dumps every scored area (all_scored.json). The re-run's tracts_{13057,26163,54047}.json
are byte-identical to the Modeler's files (see evidence modeler_rerun_cmp.txt).

Changelog: Dec 1, 2026 11:30 PM ET, label-only data change (hub R1-2): run ID RCI-TRACT-e8eb718-20261201 ->
RCI-TRACT-e8eb718-20261201-r01, kind ANALOG -> COUNTY RUN. No value changed (23,215 scored areas re-diffed, 0 value diffs).

This script copies those values into client/public/data/tract-rci/{st}_{tract,bg}.json.
Geometry and the housing sub-bar readings (Rs) come from build_tract_rci.py.
No value is filled from a neighbouring area: an area with no Modeler record is shown as
not scorable (POP_UNDER_300).
"""
import argparse, gzip, hashlib, json, os, re

RUN_ID = "RCI-TRACT-e8eb718-20261201-r01"   # hub R1-2 (Dec 1, 2026 11:22 PM ET); label-only change from RCI-TRACT-e8eb718-20261201
RUN_KIND = "COUNTY RUN"                    # real-county outputs (hub R1-2), not ANALOG
DATA_CENTER_LIMIT = "LODES is 2-digit; 518210 cannot be removed"
LODES = {"13": {"lodes_year": 2024, "lodes_growth_from": 2019, "lodes_year_fallback": False, "lodes_note": None},
         "54": {"lodes_year": 2024, "lodes_growth_from": 2019, "lodes_year_fallback": False, "lodes_note": None},
         "26": {"lodes_year": 2021, "lodes_growth_from": 2017, "lodes_year_fallback": True,
                "lodes_note": "OUTDATED: MI LODES WAC 2022-2024 not published; 2021 used (hub pick H-LODES)"}}
ALL_SCORED_DEFAULT = "/workspace/artifacts/builds/tract_bg_zoom_20261201/v2_r02/modeler_rerun/all_scored.json.gz"   # evidence copy (sha256 in rerun_identity.txt)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

def json_sha(p):
    """sha256 of the uncompressed all_scored.json (same value for the .json and the .json.gz evidence copy)."""
    h = hashlib.sha256()
    with (gzip.open(p, "rb") if p.endswith(".gz") else open(p, "rb")) as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

def peer(s):
    """Modeler peer_label -> compact code: county (c), state fallback too few (s), state fallback zero variance (s0)."""
    m = re.search(r"\(n=(\d+)", s or "")
    if not m: return None
    n = int(m.group(1))
    if s.startswith("county"): return ["c", n]
    if "too few" in s: return ["s", n]
    if "zero variance" in s: return ["s0", n]
    raise ValueError("unknown peer label: %r" % s)

def overlay(feat, s):
    rec = {k: v for k, v in feat.items() if k in ("g", "pop", "q")}
    rec["R"] = s["R"]; rec["C"] = s["C"]; rec["I"] = s["I"]
    rec["Cs"] = list(s["C_sub"]); rec["Is"] = list(s["I_sub"])
    if s["R"] is not None and feat.get("Rs") is not None: rec["Rs"] = feat["Rs"]
    if s.get("R_partial"): rec["rp"] = 1
    if s.get("LOW_N"): rec["ln"] = list(s["LOW_N"])
    if s.get("JOB_CENTER"): rec["jc"] = 1
    rec["wj"] = [s.get("W_over_J"), s.get("county_W_over_J")]
    p = peer(s.get("peer"))
    if p: rec["p"] = p
    r = s["raw"]
    rec["w"] = [r["W_C"], r["J_C"], r["J_C0"], r["W_I"], r["J_I"], r["J_I0"]]
    nz = [k for k in ("C", "I") if r["J_" + k] == 0]
    if nz: rec["nj"] = nz
    if s.get("new_firm_job_share_0to5y") is not None: rec["nf"] = [s["new_firm_job_share_0to5y"], s.get("z_new_firm")]
    # Null reasons, compact: "ne" lists the bars the Modeler nulled as "not enough data" (C/I floor <50; R fewer than 2 housing bars).
    ne = []
    for k in ("R", "C", "I"):
        r_ = s.get(k + "_reason")
        if r_ is None: continue
        if r_ not in ("not enough data", "not enough data: fewer than 2 housing bars"): raise ValueError("unknown reason %r" % r_)
        ne.append(k)
    if ne: rec["ne"] = ne
    if feat.get("f"): rec["f"] = feat["f"]
    return rec

def apply(all_scored, data_dir, states=("13", "26", "54")):
    with (gzip.open(all_scored, "rt") if all_scored.endswith(".gz") else open(all_scored)) as fh: A = json.load(fh)
    idx_p = os.path.join(data_dir, "index.json")
    with open(idx_p) as fh: index = json.load(fh)
    report = {}
    for st in states:
        for lvl, lv in ((11, "tract"), (12, "bg")):
            S = A["%s_%d" % (st, lvl)]["scored"]
            fp = os.path.join(data_dir, "%s_%s.json" % (st, lv))
            with open(fp) as fh: fc = json.load(fh)
            feats = []; n_sc = n_x = 0
            for f in fc["features"]:
                s = S.get(f["g"])
                if s is None:
                    feats.append({"g": f["g"], "pop": f.get("pop"), "q": f["q"], "x": f.get("x") if f.get("x") in ("POP_UNDER_300", "NO_ACS_ROW") else "POP_UNDER_300"}); n_x += 1
                else:
                    feats.append(overlay(f, s)); n_sc += 1
            missing = sorted(set(S) - set(f["g"] for f in fc["features"]))
            fc["features"] = feats; fc["run_id"] = RUN_ID
            with open(fp, "w") as fh: json.dump(fc, fh, separators=(",", ":"), sort_keys=True)
            e = index["states"][st]
            e["files"][lv].update({"bytes": os.path.getsize(fp), "sha256": sha(fp), "features": len(feats)})
            e["counts"][lv] = {"scored": n_sc, "not_scorable": n_x, "no_geometry_match": len(missing),
                               "R_null": sum(1 for f in feats if "x" not in f and f["R"] is None),
                               "C_null": sum(1 for f in feats if "x" not in f and f["C"] is None),
                               "I_null": sum(1 for f in feats if "x" not in f and f["I"] is None),
                               "low_n": sum(1 for f in feats if f.get("ln")), "job_center": sum(1 for f in feats if f.get("jc"))}
            e.update(LODES[st]); e["data_center_limitation"] = DATA_CENTER_LIMIT
            report["%s_%s" % (st, lv)] = e["counts"][lv]
    index.update({"run_id": RUN_ID, "label": RUN_KIND, "data_center_limitation": DATA_CENTER_LIMIT,
                  "spec": "equation_spec_tract.md v1.3-r02 (tract freeze); page text from equation_spec.md v1.3-r04, restamped 11:24 PM ET Dec 1, 2026 (sha256 ce619dc2...); numbers pinned to county v1.3-r02 (ea1f4855...)",
                  "rules": {"floor_null_below": 50, "low_n_below": 150, "peers": "same-county areas with population >= 300 (own state when fewer than 5)",
                            "job_center": "workers living here / jobs here below 0.8 x the county ratio, with at least 50 of each", "neighbor_fill": False},
                  "modeler_values": {"script": "tract_bars_recompute.py (research/county_demand_bars_20261201)", "all_scored_sha256": json_sha(all_scored)}})
    index["reason_codes"]["NOT_ENOUGH_DATA"] = "Not enough data: fewer than 50 workers or jobs of this kind."
    with open(idx_p, "w") as fh: json.dump(index, fh, indent=1, sort_keys=True)
    return report

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--all-scored", default=ALL_SCORED_DEFAULT)
    ap.add_argument("--data", default=os.path.join(ROOT, "client", "public", "data", "tract-rci"))
    a = ap.parse_args()
    print(json.dumps(apply(a.all_scored, a.data), indent=1))
