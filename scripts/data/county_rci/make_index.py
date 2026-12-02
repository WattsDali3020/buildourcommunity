#!/usr/bin/env python3
"""Derive the light first-paint file county_rci_index.json from county_rci.json (PR2 performance, 9:25 PM scope).
The map needs only each county's name, state and three headline values to colour itself; the full records
(sub-bars, drivers, reasons, nine bars) and the detail file are fetched only when a state or county is picked.
No new numbers: values are copied, never recomputed. Educational. Proposed design, not live, not an offer."""
import hashlib, json, os
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, "..", "..", "..", "client", "public", "data", "county-rci")
def sha(p): return hashlib.sha256(open(p, "rb").read()).hexdigest()
def main(out=OUT):
    src = os.path.join(out, "county_rci.json"); d = json.load(open(src))
    idx = {"run_id": d["meta"]["run_id"], "source_file": "county_rci.json", "source_sha256": sha(src),
           "fields": ["g", "n", "s", "R", "C", "I"],
           "counties": [[c["g"], c["n"], c["s"], c["R"], c["C"], c["I"]] for c in d["counties"]]}
    p = os.path.join(out, "county_rci_index.json")
    with open(p, "w") as fh: json.dump(idx, fh, separators=(",", ":"))
    return p
if __name__ == "__main__":
    p = main(); print(p, os.path.getsize(p), sha(p))
