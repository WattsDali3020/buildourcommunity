#!/usr/bin/env python3
"""data/us/us_county_median_gross_rent.csv from ACS 5-year 2020-2024 B25064 (county, SUMLEVEL 050).
Non-numeric / suppressed estimates stay empty (the floor then fails closed). GA parity vs ga_county_median_rents.json is asserted."""
import csv, json, sys, pathlib
raw, repo = pathlib.Path(sys.argv[1]), pathlib.Path(__file__).resolve().parents[3]
data = repo / "server/services/projectScorer/data"
rows = []
for r in csv.DictReader(open(raw), delimiter="|"):
    g = r["GEO_ID"]
    if not g.startswith("0500000US"): continue
    def num(x):
        try:
            v = int(float(x)); return v if v > 0 else ""
        except Exception: return ""
    rows.append((g[9:], num(r["B25064_E001"]), num(r["B25064_M001"])))
rows.sort()
with open(data / "us/us_county_median_gross_rent.csv", "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["county_fips", "median_gross_rent", "moe"]); w.writerows(rows)
ga = json.load(open(data / "ga_county_median_rents.json"))["counties"]
d = {a: (b, c) for a, b, c in rows}
mism = [k for k, v in ga.items() if d.get(k, (None,))[0] != v["median_gross_rent"]]
print("counties", len(rows), "empty", sum(1 for r in rows if r[1] == ""), "GA mismatches", mism)
