#!/usr/bin/env python3
"""Offline checks on the nationwide build outputs (no network).  Exit 1 on any failure.
   usage: check_outputs.py OUT_DIR [--ga-indicators path/to/ga_tract_indicators.csv] [--ga-inputs path/to/ga_tract_inputs.json]"""
import argparse, csv, gzip, json, sys
from collections import Counter, defaultdict
ap = argparse.ArgumentParser(); ap.add_argument("out"); ap.add_argument("--ga-indicators"); ap.add_argument("--ga-inputs", help="ga_tract_inputs.json (Forrester shape) to compare against tract_inputs_forrester.ndjson.gz")
a = ap.parse_args(); fails = []; info = []
def ok(cond, msg): (info if cond else fails).append(("PASS " if cond else "FAIL ") + msg)
rd = lambda n: list(csv.DictReader(gzip.open(f"{a.out}/{n}", "rt")))
T = rd("tract_indicators_v04.csv.gz"); C = rd("county_indicators_v04.csv.gz"); S = {r["geoid"]: r for r in rd("tract_status.csv.gz")}
R = {r["county_geoid"]: r for r in rd("county_reference.csv.gz")}; H = rd("hud_income_limits_fy26_areas.csv.gz")
ACS_COLS = ["pop","units","pre1970","othervac","commute45","rentburden","crowd","mp","poverty","medval","medhh"]
# 1 keys
ok(len(T) == len({r["geoid"] for r in T}) == 85382, f"85,382 unique 11-digit tract GEOIDs (got {len(T)})")
ok(all(len(r["geoid"]) == 11 and r["geoid"].isdigit() for r in T), "all tract keys are 11-digit FIPS GEOIDs")
ok(len(C) == 3222 and all(len(r["geoid"]) == 5 for r in C), f"3,222 county / county-equivalent rows keyed by 5-digit FIPS (got {len(C)})")
ok(set(S) == {r["geoid"] for r in T}, "tract_status covers exactly the indicator tracts")
# 2 county-equivalents present
want = {"22071": "Orleans Parish LA", "51760": "Richmond city VA", "51710": "Norfolk city VA", "24510": "Baltimore city MD", "29510": "St. Louis city MO",
        "32510": "Carson City NV", "02020": "Anchorage AK", "02290": "Yukon-Koyukuk Census Area AK", "09110": "Capitol Planning Region CT", "72127": "San Juan PR"}
cg = {r["geoid"] for r in C}
for k, v in want.items(): ok(k in cg, f"county-equivalent present: {k} {v}")
ok(not any(g.startswith("09") and g[2:5] in ("001","003","005","007","009","011","013","015") for g in cg), "CT uses planning regions (no legacy CT county FIPS)")
ok("13245" in cg and "51760" in cg and R["51760"]["state"] == "VA", "Richmond city VA (51760) and Richmond County GA (13245) are separate FIPS rows")
# 3 LODES gaps -> NOT_SCORABLE, jobs empty (never 0, never copied)
for st in ("AK", "PR", "MI"):
    rows = [s for s in S.values() if s["state"] == st]; g = {s["geoid"] for s in rows}
    ok(rows and all(s["status"] == "NOT_SCORABLE" and "LODES8_WAC_" in s["not_scorable_reasons"] for s in rows), f"{st}: all {len(rows)} tracts NOT_SCORABLE with a LODES reason")
    ok(all(r["jobs"] == "" and r["jobs_per_worker"] == "" for r in T if r["geoid"] in g), f"{st}: jobs and jobs_per_worker empty (null) on every tract")
    ok(all(R[c]["status"] == "NOT_SCORABLE" for c in R if R[c]["state"] == st), f"{st}: every county NOT_SCORABLE")
other = [s for s in S.values() if s["state"] not in ("AK", "PR", "MI") and s["status"] == "NOT_SCORABLE"]
ok(all(s["not_scorable_reasons"] == "ZERO_POPULATION" for s in other), f"outside AK/PR/MI, NOT_SCORABLE only for zero-population tracts ({len(other)})")
# 4 every null has a reason
miss = 0
for r in T:
    nr = json.loads(S[r["geoid"]]["null_reasons_json"])
    for k in ACS_COLS + ["jobs", "res_workers", "jobs_per_worker", "workers_per_unit"]:
        if r[k] == "" and k not in nr: miss += 1
ok(miss == 0, f"every null v0.4 tract value has a reason code ({miss} without)")
# 5 no substitution: no tract or county outside Cherokee carries Cherokee's indicator vector; no duplicated vectors across populated tracts
cher = next(r for r in C if r["geoid"] == "13057"); vec = lambda r: tuple(r[k] for k in ACS_COLS[2:])
ok(sum(1 for r in T + C if r["geoid"] != "13057" and vec(r) == vec(cher)) == 0, "no geography outside 13057 carries Cherokee's county indicator vector")
for k in ACS_COLS[2:]:
    ok(sum(1 for r in T if r[k] != "" and r[k] == cher[k] and not r["geoid"].startswith("13057")) < 0.01 * len(T), f"Cherokee value for {k} is not mass-copied (coincidental equals < 1%)")
# all-null rows (e.g. group-quarters-only 98xxxx tracts) are trivially equal, so they are excluded
pop = [r for r in T if r["pop"] not in ("", "0") and any(r[k] != "" for k in ACS_COLS[2:])]
cnt = Counter(vec(r) + (r["jobs"], r["res_workers"]) for r in pop)
dups = sum(n for n in cnt.values() if n > 1)
ok(dups == 0, f"no two populated tracts with any ACS value share an identical full indicator+LODES vector ({dups} duplicates)")
# county jobs = sum of own tracts only
tj = defaultdict(int); has = defaultdict(bool)
for r in T:
    if r["jobs"] != "": tj[r["geoid"][:5]] += int(r["jobs"]); has[r["geoid"][:5]] = True
ok(all((r["jobs"] == "" and not has[r["geoid"]]) or (r["jobs"] != "" and int(r["jobs"]) == tj[r["geoid"]]) for r in C), "county jobs = sum of that county's own tracts (null where LODES missing)")
# 6 HUD by own FIPS, not pinned Atlanta
hb = defaultdict(set)
for h in H: hb[h["fips"][:5]].add((h["hud_area_code"], h["median2026"]))
bad = [c for c, r in R.items() if r["hud_area_code"] and {(r["hud_area_code"], str(r["hud_fy26_mfi"]))} != hb[c]]
ok(not bad, f"each single-area county's HUD MFI equals the HUD FY26 row for its own FIPS ({len(bad)} mismatches)")
atl = sum(1 for r in R.values() if r["hud_fy26_mfi"] == "117800"); atl_h = len({h["fips"][:5] for h in H if h["median2026"] == "117800"})
ok(atl == atl_h, f"$117,800 (Atlanta MFI) appears only where HUD publishes it ({atl} counties vs {atl_h} HUD county FIPS)")
ok(R["13121"]["hud_fy26_mfi"] == "117800" and R["51760"]["hud_fy26_mfi"] != "117800", f"Fulton GA = 117800; Richmond city VA = {R['51760']['hud_fy26_mfi']} ({R['51760']['hud_area_name']})")
multi = [c for c, r in R.items() if r["hud_null_reason"]]
ok(all(R[c]["hud_fy26_mfi"] == "" for c in multi), f"{len(multi)} counties spanning several HUD town areas left null with a reason (no area picked)")
# 6b LODES year: 2024 wherever published (Daniel t891u), never an older year
M = json.load(open(f"{a.out}/MANIFEST.json"))
ok(M["lodes_year"] == "2024", f"MANIFEST lodes_year = 2024 (got {M['lodes_year']})")
lodes_raw = [k for k in M["raw_files"] if k.startswith("lodes/") and ("_wac_" in k or "_rac_" in k)]
ok(all(k.endswith("_2024.csv.gz") for k in lodes_raw), f"every LODES WAC/RAC file fetched is year 2024 ({len(lodes_raw)} files, no older year)")
unpub = sorted(k for k in lodes_raw if M["raw_files"][k]["status"] != "OK")
ok(all(M["raw_files"][k]["status"] in ("HTTP_404_NOT_PUBLISHED", "ABSENT_FROM_CACHE_OFFLINE") for k in unpub), "unavailable 2024 files: " + ", ".join(x.split("/")[1] for x in unpub))
ok(all(s["lodes_year"] in ("2024", "") for s in S.values()) and all((s["lodes_year"] == "") == (s["state"] in ("AK", "MI", "PR")) for s in S.values()),
   "tract lodes_year is 2024 everywhere except AK/MI/PR (blank, NOT_SCORABLE)")
ok(all(r["lodes_wac_year"] in ("2024", "") and r["lodes_rac_year"] in ("2024", "") for r in R.values()), "county LODES years are 2024 or blank")
# 7 GA parity with the existing v0.4 table (ACS columns derived identically)
if a.ga_indicators:
    G = {r["geoid"]: r for r in csv.DictReader(open(a.ga_indicators))}; N = {r["geoid"]: r for r in T if r["geoid"].startswith("13")}
    cols = ACS_COLS + ["workers_per_unit"] + [c for c in G[next(iter(G))] if c.startswith("cv_")]
    diff = [(g, c) for g in G for c in cols if G[g][c] != N[g][c]]
    ok(set(G) == set(N), f"GA tract set identical to ga_tract_indicators.csv ({len(G)} vs {len(N)})")
    ok(not diff, f"GA ACS indicator + CV columns byte-identical to v0.4 table ({len(diff)} cell diffs)")
    jd = sum(1 for g in G if G[g]["jobs"] != N[g]["jobs"])
    info.append(f"INFO GA jobs differ from v0.4 table in {jd}/{len(G)} tracts: expected, v0.4 table = LODES 2023, this build = LODES 2024")
if a.ga_inputs:
    # compare the Forrester-shape GA file field by field; allowed differences are only the two documented GA-file quirks
    GI = {r["geoid"]: r for r in json.load(open(a.ga_inputs))["municipalities"]}; NF = {}
    for l in gzip.open(f"{a.out}/tract_inputs_forrester.ndjson.gz", "rt"):
        if l[10:12] == "13": d = json.loads(l); NF[d["geoid"]] = d
    ok(set(GI) == set(NF), f"ga_tract_inputs.json tract set identical to national GA records ({len(GI)} vs {len(NF)})")
    sent = lambda v: isinstance(v, (int, float)) and v < -1e8
    def same(gv, nv):
        if sent(gv): return nv is None                     # GA kept an ACS special value as a number; national = null + reason
        if isinstance(gv, list): return isinstance(nv, list) and len(gv) == len(nv) and all(same(x, y) for x, y in zip(gv, nv))
        if isinstance(gv, dict): return isinstance(nv, dict) and all(same(gv[k], nv.get(k)) for k in gv)
        return gv == nv
    bad = []; pci = 0; sc = 0
    for g, r in GI.items():
        n = NF.get(g)
        if n is None: continue
        for k in ("name", "county", "land_sqmi", "lat", "lon"):
            if r[k] != n[k]: bad.append((g, k))
        for k, v in r["acs"].items():
            if k == "per_capita_income": pci += v != n["acs"].get(k); continue   # GA file copied B19013 here; national uses B19301
            if sent(v): sc += 1
            if not same(v, n["acs"].get(k)): bad.append((g, "acs." + k))
    ok(not bad, f"ga_tract_inputs.json matches national GA records on geography + all ACS fields except the documented quirks ({len(bad)} unexpected diffs{': ' + str(bad[:5]) if bad else ''})")
    info.append(f"INFO ga_tract_inputs.json quirks not copied: per_capita_income differs on {pci}/{len(GI)} tracts (GA = median household income; national = B19301); {sc} scalar ACS special-value cells (other than per_capita_income) kept as numbers in GA are null here")
for l in info + fails: print(l)
print(f"\n{len(info)} pass/info, {len(fails)} fail")
sys.exit(1 if fails else 0)
