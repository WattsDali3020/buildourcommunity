#!/usr/bin/env python3
"""PR3: "Empty or worn-out buildings" layer (ACS only). Builds client/public/data/vacancy/ from the Modeler's distress
generator output (Modeler run DV-e8eb718-20261201, distress_check.py, FROZEN PR3; shipped label DV-e8eb718-20261201-r01, Auditor R1-1), widened to every county in GA/MI/WV plus all US
county rows by a path-and-export-only patch (make_wide_generator.py). Rates, floors, peer sets and percentiles are the
Modeler's, copied, never recomputed or filled from a neighbor (AP-30/31). Percentile = share of peers strictly below
(bisect_left/n), not mid-rank.

Display rules (Legal pr2_pr3_page_wording_20261201.md sec. 3, sha 8e89d532; suppression [Judgment] from the county-bars memo):
- no raw count under 5 is shown; no share when the denominator is under 20 or the count is 1-4.
  Builder pick (AP-72): a count of 0 is also under 5, so the whole reading is suppressed (no count, share or percentile).
- complementary suppression inside each county (the county row is the parent total shown on the page): when any tract
  reading in the county is hidden, more of the smallest shown tracts are hidden until at least 2 are hidden and the hidden
  cells other than the largest add up to at least 5, so a hidden small count can't be recovered by subtraction.
- a suppressed reading carries no count, share or percentile.
Two separate readings, never combined: o = other-vacant (B25004 line 8 / B25001), b = built before 1960 (B25034 lines 9-11 / B25034 total).
Reading codes: {"n": count, "d": denominator, "s": share % (1 dp), "p": percentile} or {"x": reason} with reason
units (fewer than 50 housing units), pop (population under 300), small (count under 5), comp (complementary), missing.
"""
import argparse, gzip, hashlib, io, json, os, tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
RUN_ID = "DV-e8eb718-20261201-r01"  # Auditor R1-1: shipped/displayed label; the Modeler's JSON keeps the bare ID
RUN_KIND = "COUNTY RUN"   # AP-73: display label, same rule as the bars (hub R1-2); the Modeler's own JSON keeps its internal label
STATES = ("13", "26", "54")
MIN_COUNT = 5
MIN_DENOM = 20
WIDE_DEFAULT = "/workspace/artifacts/builds/pr3_vacancy_layer_20261202/input/distress_wide.tar.gz"

def load_wide(path):
    """Reads the widened generator output (a dir, or a .tar.gz of it). Returns (us, {county: payload})."""
    files = {}
    if path.endswith(".tar.gz"):
        with tarfile.open(path, "r:gz") as tf:
            for m in tf.getmembers():
                if m.isfile() and m.name.endswith(".json"):
                    files[os.path.basename(m.name)] = json.load(tf.extractfile(m))
    else:
        for dp, _, fs in os.walk(path):
            for f in fs:
                if f.endswith(".json"): files[f] = json.load(open(os.path.join(dp, f)))
    us = files.pop("us_counties.json")
    per = {v["county"]: v for k, v in files.items() if k.startswith("distress_")}
    return us, per

def reason_code(text):
    if text is None: return None
    return "units" if "housing units" in text else "pop" if "population" in text else "missing"

def reading(count, denom, rate, pctile, rsn):
    """Primary rule only. Returns (shipped dict, true count used for complementary checks)."""
    if rsn: return {"x": rsn}, count
    if count is None or denom is None or rate is None: return {"x": "missing"}, count
    if count < MIN_COUNT or denom < MIN_DENOM: return {"x": "small"}, count
    return {"n": int(round(count)), "d": int(round(denom)), "s": round(100 * count / denom, 1), "p": pctile}, count

def complementary(cells, parent_shown):
    """cells: {geoid: [shipped, true_count]} for one county and one reading. Hides more of the smallest shown cells."""
    if not parent_shown: return 0
    hidden = [g for g, (r, _) in cells.items() if "x" in r]
    if not hidden: return 0
    tc = lambda g: cells[g][1] or 0
    shown = sorted((g for g, (r, _) in cells.items() if "x" not in r), key=lambda g: (tc(g), g))
    added = 0
    while shown and (len(hidden) < 2 or sum(tc(g) for g in hidden) - max(tc(g) for g in hidden) < MIN_COUNT):
        g = shown.pop(0); cells[g][0] = {"x": "comp"}; hidden.append(g); added += 1
    return added

def county_readings(row):
    raw = row.get("raw") or {}
    rsn = reason_code(row.get("reason"))
    o, _ = reading(raw.get("other_vacant_units"), raw.get("units"), row.get("other_vacant_rate"), row.get("other_vacant_pctile"), rsn)
    b, _ = reading(raw.get("pre1960_units"), raw.get("yearbuilt_units"), row.get("pre1960"), row.get("pre1960_pctile"), rsn)
    return o, b

def build(wide, out):
    us, per = load_wide(wide)
    os.makedirs(out, exist_ok=True)
    meta = {"run_id": RUN_ID, "run_kind": RUN_KIND, "source": "U.S. Census Bureau, American Community Survey 5-year, 2020-2024",
            "tables": {"o": "B25004 line 8 (Other vacant) / B25001 (housing units)", "b": "B25034 lines 9-11 (built 1959 or earlier) / B25034 total"},
            "percentile": "share of peers strictly below (bisect_left/n)", "spec": "distress_vacancy_feed.md FROZEN PR3 / v1.3-r02 (Modeler)"}
    cty_out = {}
    for g, row in sorted(us["counties"].items()):
        o, b = county_readings(row); cty_out[g] = {"o": o, "b": b}
    payload = dict(meta, level="county", peer={"group": "us_counties_units50", "n": us["peer_n"]}, counties=cty_out)
    written = {"us_counties.json": payload}
    stats = {}
    for st in STATES:
        tr_out, peers, comp_n = {}, {}, 0
        for cty, p in sorted(per.items()):
            if not cty.startswith(st): continue
            pt = p["peer_tract"]; peers[cty] = {"mode": pt["mode"], "n": pt["n"], "in_county_pool": pt["in_county_pool"]}
            par_o, par_b = cty_out[cty]["o"], cty_out[cty]["b"]
            cells = {"o": {}, "b": {}}
            for g, t in p["tracts"].items():
                assert g.startswith(cty) and t["geoid"] == g, g   # own FIPS only, never a neighbour
                raw = t["raw"] or {}; rsn = reason_code(t["reason"])
                o, oc = reading(raw.get("other_vacant_units"), raw.get("units"), t["other_vacant_rate"], t["other_vacant_pctile"], rsn)
                b, bc = reading(raw.get("pre1960_units"), raw.get("yearbuilt_units"), t["pre1960"], t["pre1960_pctile"], rsn)
                cells["o"][g] = [o, oc]; cells["b"][g] = [b, bc]
            comp_n += complementary(cells["o"], "x" not in par_o) + complementary(cells["b"], "x" not in par_b)
            for g in cells["o"]: tr_out[g] = {"o": cells["o"][g][0], "b": cells["b"][g][0]}
        written[f"{st}_tract.json"] = dict(meta, level="tract", state=st, peers=peers, tracts=dict(sorted(tr_out.items())))
        stats[st] = {"counties": len(peers), "tracts": len(tr_out), "complementary_hidden": comp_n,
                     "shown_o": sum(1 for v in tr_out.values() if "x" not in v["o"]), "shown_b": sum(1 for v in tr_out.values() if "x" not in v["b"])}
    index = dict(meta, files={})
    for name, obj in written.items():
        data = json.dumps(obj, separators=(",", ":"), sort_keys=False).encode()
        open(os.path.join(out, name), "wb").write(data)
        index["files"][name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    index["states"] = stats
    open(os.path.join(out, "index.json"), "w").write(json.dumps(index, indent=1))
    return index

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--wide", default=WIDE_DEFAULT)
    ap.add_argument("--out", default=os.path.join(ROOT, "client", "public", "data", "vacancy"))
    a = ap.parse_args()
    print(json.dumps(build(a.wide, a.out)["states"], indent=1))
