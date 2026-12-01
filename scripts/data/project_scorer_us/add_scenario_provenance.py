#!/usr/bin/env python3
"""Write provenance-carrying copies of the 200 synthetic stress scenarios (ANALOG).

Inputs (never modified): /workspace/artifacts/research/scenario_stress_100_20261201/{scenarios,team_scenarios}.jsonl
Output: <out_dir>/{scenarios,team_scenarios}.jsonl, same rows plus
  project_id  = scenario id lowercased (non [a-z0-9-] -> '-')
  provenance  = {fact: {value, source, date, source_type: "synthetic"}} for each fact the row provides.
Rule: a fact gets provenance only when the row has a value for it. assessed_value and job_count
additionally need the row's own source field (land.assessed_value_source / use.job_count_source);
without it the fact is left unsourced so the scorer refuses with FACT_SOURCE_MISSING. Nothing is invented.
"""
import json, re, sys, pathlib

SRC = pathlib.Path("/workspace/artifacts/research/scenario_stress_100_20261201")
out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
stats = {}

def pid(s):
    p = re.sub(r"[^a-z0-9-]+", "-", s.lower()).strip("-")
    return p[:64]

for name in ["scenarios.jsonl", "team_scenarios.jsonl"]:
    rows_out = []
    st = {"rows": 0, "facts": {}}
    for line in (SRC / name).read_text().splitlines():
        if not line.strip():
            continue
        s = json.loads(line)
        st["rows"] += 1
        date = s.get("as_of") or "2026-12-01"
        base = f"synthetic stress scenario {s['id']} ({name}), not a real project"
        prog = s.get("program") or {}
        land = s.get("land") or {}
        prov = {}
        def put(f, v, src):
            if v in (None, "", [], {}):
                return
            prov[f] = {"value": v, "source": src, "date": date, "source_type": "synthetic"}
        put("location", s.get("tract_geoid"), base + ", field tract_geoid")
        put("use", s.get("subtype") or s.get("category"), base + ", field subtype/category")
        size = {}
        if land.get("acres_reported"):
            size["acres"] = land["acres_reported"][0].get("value")
        if prog.get("units"):
            size["units"] = prog["units"]
        put("size", size or None, base + ", fields land.acres_reported/program.units")
        price = prog.get("rents") or prog.get("sale_bands") or prog.get("sale_prices")
        put("price_rent", price, base + ", fields program.rents/sale_bands")
        if land.get("assessed_value_total") is not None and land.get("assessed_value_source"):
            src = land["assessed_value_source"]
            put("assessed_value", land["assessed_value_total"], base + ", " + (src if isinstance(src, str) else json.dumps(src)))
        put("existing_homes_removed", prog.get("existing_units_demolished", 0), base + ", field program.existing_units_demolished")
        uses = prog.get("uses") or []
        jobs = [u.get("claimed_jobs") for u in uses if u.get("claimed_jobs") is not None]
        if jobs and all(u.get("job_count_source") for u in uses if u.get("claimed_jobs") is not None):
            put("job_count", jobs, base + ", uses[].job_count_source")
        for f in prov:
            st["facts"][f] = st["facts"].get(f, 0) + 1
        s2 = dict(s)
        s2["project_id"] = pid(s["id"])
        s2["provenance"] = prov
        rows_out.append(json.dumps(s2))
    (out / name).write_text("\n".join(rows_out) + "\n")
    stats[name] = st
(out / "provenance_fixture_stats.json").write_text(json.dumps(stats, indent=2))
print(json.dumps(stats, indent=2))
