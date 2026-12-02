"""Build data/us/us_commercial_cost.csv from RLB's openly published North America Quarterly
Construction Cost Report, Q3 2026 (page 10, "Indicative Construction Costs"), Daniel t928u.

Why this source: it is free to download (no login), names its publisher, vintage and units
("hard construction costs ... U.S. dollars per square foot of gross floor area"), and gives values
per named city. RSMeans city indexes are licensed; Census value-put-in-place is national only;
Census BPS publishes residential valuation only. The table has no labels on its second half
(industrial/parking/etc.), so only the labeled OFFICES and RETAIL columns are used.

Area rule: a city's figure applies ONLY to the county (counties for New York City) that contains the
named city. No metro widening, no neighboring county, no national or default number.
Usage: python3 build_commercial_cost.py <rlb.txt from pdftotext -layout> <out.csv> <pdf sha256> <retrieved ISO>
"""
import csv, re, sys

src, out, sha, retrieved = sys.argv[1:5]
URL = "https://www.rlb.com/wp-content/uploads/sites/4/2026/09/Q3-2026-QCR.pdf"
# County that contains the named city (Census county FIPS). New York City spans five counties.
CITY_COUNTIES = {
    "Austin": ["48453"], "Boston": ["25025"], "Charlotte": ["37119"], "Chicago": ["17031"],
    "Dallas": ["48113"], "Denver": ["08031"], "Honolulu": ["15003"], "Las Vegas": ["32003"],
    "Los Angeles": ["06037"], "Miami": ["12086"], "Minneapolis": ["27053"], "Nashville": ["47037"],
    "New York": ["36005", "36047", "36061", "36081", "36085"], "Phoenix": ["04013"], "Portland": ["41051"],
    "San Francisco": ["06075"], "Seattle": ["53033"], "Washington, D.C.": ["11001"],
}
COLS = ["office_prime", "office_secondary", "retail_shopping_center", "retail_strip"]
text = open(src).read()
start = text.index("INDICATIVE CONSTRUCTION COSTS")
block = text[start:text.index("Canada", start)]
rows = []
for city, fips_list in CITY_COUNTIES.items():
    m = re.search(r"^" + re.escape(city) + r"\s+((?:\d+\s+){13}\d+)\s*$", block, re.M)
    assert m, city
    nums = [int(x) for x in m.group(1).split()]
    vals = dict(zip([f"{c}_{lh}" for c in COLS for lh in ("low", "high")], nums[:8]))
    for fips in fips_list:
        for c in COLS:
            rows.append({
                "county_fips": fips, "area": city, "area_rule": "county containing the named city",
                "category": c, "low_usd_per_sf": vals[f"{c}_low"], "high_usd_per_sf": vals[f"{c}_high"],
                "publisher": "Rider Levett Bucknall (RLB)",
                "table": "North America Quarterly Construction Cost Report Q3 2026, p.10 Indicative Construction Costs (USD/sf GFA, hard cost)",
                "url": URL, "vintage": "Q3 2026 (data current to mid-Q3 2026)", "accessed": retrieved, "source_sha256": sha,
            })
with open(out, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), lineterminator="\n")
    w.writeheader(); w.writerows(rows)
print(len(rows), "rows,", len({r["county_fips"] for r in rows}), "counties,", len(CITY_COUNTIES), "cities")
