"""Builder patch (PR3): copy of the Modeler's distress_check.py with ONLY these changes:
1. HERE -> scratch dir (never writes into the Modeler's folder);
2. rec_for also returns pre1960_units / yearbuilt_units (counts behind the existing pre1960 share);
3. EXPORT_COUNTIES widened to every county in GA (13), MI (26), WV (54); the three named counties keep their names;
4. tract raw gets pre1960_units / yearbuilt_units; county_row gets a raw block; every US county row is dumped to us_counties.json.
Rates, floors, peer sets and the percentile function are untouched."""
# Usage: python make_wide_generator.py <Modeler distress_check.py> <scratch out dir> > distress_check_wide.py
# then: python distress_check_wide.py  (writes only into <scratch out dir>; never into the Modeler's folder)
import json, sys
SRC, OUT = sys.argv[1], sys.argv[2]
assert "county_demand_bars" not in OUT, "never write into the Modeler's folder"
src = open(SRC).read()
def R(o, n):
    global src
    assert src.count(o) == 1, o
    src = src.replace(o, n)
R('HERE = os.path.dirname(os.path.abspath(__file__))', 'HERE = ' + json.dumps(OUT))
R('''            "other_vacant_units": ov, "vacant_units": tv, "seasonal_units": seas}''',
  '''            "other_vacant_units": ov, "vacant_units": tv, "seasonal_units": seas,
            "pre1960_units": None if not yb else sum(v(Y, g, f"B25034_E{i:03d}") or 0 for i in (9, 10, 11)), "yearbuilt_units": yb}''')
R('''# ---- JSON for the three front-door counties ----''',
  '''# ---- Builder: widen the export to every county in GA, MI, WV ----
for _g in sorted(counties):
    if _g[:2] in ("13", "26", "54") and _g not in EXPORT_COUNTIES:
        EXPORT_COUNTIES[_g] = ""
# ---- JSON for the three front-door counties ----''')
R('''                      "seasonal_units": r["seasonal_units"], "units": r["units"], "population": r["population"]}''',
  '''                      "seasonal_units": r["seasonal_units"], "units": r["units"], "population": r["population"],
                      "pre1960_units": r["pre1960_units"], "yearbuilt_units": r["yearbuilt_units"]}''')
R('''                  "reason": crr, "peer": f"US counties (n={len(pool_cty)})"}''',
  '''                  "reason": crr, "peer": f"US counties (n={len(pool_cty)})",
                  "raw": {k: cr[k] for k in ("other_vacant_units", "vacant_units", "seasonal_units", "units", "population", "pre1960_units", "yearbuilt_units")}}''')
R('''# tests
def acs_n(cty):''',
  '''# ---- Builder: dump every US county row (US peers, units >= 50) ----
_us = {}
for _g, _r in counties.items():
    _rr = reason(_r, "county")
    _us[_g] = {"geoid": _g, "units": _r["units"], "population": _r["population"],
               "other_vacant_rate": None if _rr else _r["other_vacant_rate"], "pre1960": None if _rr else _r["pre1960"],
               "other_vacant_pctile": None if _rr else pct(srt_cty["other_vacant_rate"], _r["other_vacant_rate"]),
               "pre1960_pctile": None if _rr else pct(srt_cty["pre1960"], _r["pre1960"]),
               "reason": _rr, "raw": {k: _r[k] for k in ("other_vacant_units", "units", "pre1960_units", "yearbuilt_units")}}
json.dump({"run_id": "DV-e8eb718-20261201", "peer_n": len(pool_cty), "counties": _us}, open(f"{HERE}/us_counties.json", "w"), indent=0)  # Modeler bare ID on the intermediate dump only; build_vacancy_layer.py ships DV-e8eb718-20261201-r01 (Auditor R1-1)
# tests
def acs_n(cty):''')
sys.stdout.write(src)
