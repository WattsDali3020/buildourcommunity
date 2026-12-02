"""Tests for the tract / block-group build. Run from repo root:
   python -m unittest scripts/data/tract_rci/test_tract_rci.py -v
Golden: golden_test_output_tract.txt = the Modeler's test_output_tract.txt (run RCI-TRACT-e8eb718-20261201), copied unchanged."""
import ast, glob, hashlib, json, os, re, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(ROOT, "client", "public", "data", "tract-rci")
sys.path.insert(0, HERE)
import build_tract_rci as b

INDEX = json.load(open(os.path.join(OUT, "index.json")))
def load(st, lv): return json.load(open(os.path.join(OUT, "%s_%s.json" % (st, lv))))
BY = {}
for st in INDEX["states"]:
    for lv in ("tract", "bg"):
        for f in load(st, lv)["features"]: BY[f["g"]] = f

def golden():
    rows, counts, cur = {}, {}, None
    for l in open(os.path.join(HERE, "golden_test_output_tract.txt")):
        m = re.match(r"== (\w\w) (tract|block group)s \(peers = same-county", l)
        if m: cur = (m.group(1), "tract" if m.group(2) == "tract" else "bg"); counts[cur] = {}; continue
        m = re.match(r"\s+peer fallback: (\d+) counties too few, (\d+) zero-variance ACS, (\d+) used county peers \(of (\d+) counties", l)
        if m: counts[cur]["pf"] = {"too_few": int(m.group(1)), "sd0": int(m.group(2)), "county": int(m.group(3)), "counties": int(m.group(4))}; continue
        m = re.match(r"\s+null headline: R (\d+), C (\d+), I (\d+)", l)
        if m: counts[cur].update(R=int(m.group(1)), C=int(m.group(2)), I=int(m.group(3))); continue
        m = re.match(r"\s+(\d{11,12}): R=(\S+) C=(\S+) \[(\S+), (\S+)\] I=(\S+) \[(\S+), (\S+)\] JOB_CENTER=(\w+) \(W/J=(\S+) cut=(\S+) vs (\S+), (\w+)\) LOW_N=(\[.*?\]) peer=(.+?) \(n=(\d+)[^)]*\) newfirm=(\S+) \(z (\S+)\) null_bars=\[.*?\] raw=(\{.*?\})", l)
        if m:
            v = lambda s: None if s == "None" else float(s)
            rows[m.group(1)] = dict(R=v(m.group(2)), C=v(m.group(3)), Cs=[v(m.group(4)), v(m.group(5))], I=v(m.group(6)), Is=[v(m.group(7)), v(m.group(8))],
                                    jc=m.group(9) == "True", wj=v(m.group(10)), cwj=v(m.group(12)), ln=ast.literal_eval(m.group(14)), peer=m.group(15), pn=int(m.group(16)),
                                    nf=v(m.group(17)), nfz=v(m.group(18)), raw=ast.literal_eval(m.group(19)))
    return rows, counts

def close(a, b):  # build stores 1 decimal; Modeler prints integers
    return (a is None and b is None) or (a is not None and b is not None and abs(a - b) <= 0.55)

class Golden(unittest.TestCase):
    def test_shown_areas_match_modeler(self):
        rows, _ = golden(); self.assertEqual(len(rows), 18)
        for g, e in rows.items():
            f = BY[g]
            for k in ("R", "C", "I"): self.assertTrue(close(f.get(k), e[k]), (g, k, f.get(k), e[k]))
            for k in ("Cs", "Is"):
                for a, x in zip(f[k], e[k]): self.assertTrue(close(a, x), (g, k, f[k], e[k]))
            self.assertEqual(bool(f.get("jc")), e["jc"], g); self.assertEqual(f.get("ln", []), e["ln"], g)
            self.assertAlmostEqual(f["nf"][0], e["nf"], places=3); self.assertAlmostEqual(f["nf"][1], e["nfz"], places=2)
            r = e["raw"]; self.assertEqual(f["w"], [r["W_C"], r["J_C"], r["J_C0"], r["W_I"], r["J_I"], r["J_I0"]], g)
            self.assertEqual(f["wj"], [e["wj"], e["cwj"]], g)
            self.assertEqual(f["p"], [("c" if e["peer"] == "county" else "s" if "too few" in e["peer"] else "s0"), e["pn"]], g)
    def test_peer_and_null_counts_match_modeler(self):
        _, counts = golden(); code = {"GA": "13", "MI": "26", "WV": "54"}
        self.assertEqual(len(counts), 6)
        for (ab, lv), c in counts.items():
            got = INDEX["states"][code[ab]]["counts"][lv]
            if "pf" in c: self.assertEqual(got["peer_fallback"], c["pf"], (ab, lv))
            self.assertEqual((got["R_null"], got["C_null"], got["I_null"]), (c["R"], c["C"], c["I"]), (ab, lv))

class Integrity(unittest.TestCase):
    def test_file_hashes_and_sizes(self):
        for st, e in INDEX["states"].items():
            for lv, fe in e["files"].items():
                p = os.path.join(OUT, fe["file"]); self.assertEqual(hashlib.sha256(open(p, "rb").read()).hexdigest(), fe["sha256"]); self.assertEqual(os.path.getsize(p), fe["bytes"])
                self.assertLess(fe["bytes"], 3_500_000, "per-file payload budget (AUTO_PICK: 3.5 MB per state file for the pilot)")
    def test_michigan_labeled_outdated_2021(self):
        e = INDEX["states"]["26"]; self.assertEqual(e["lodes_year"], 2021); self.assertEqual(e["growth_from"], 2017); self.assertIn("outdated (2021)", e["note"])
        self.assertIn("02", INDEX["no_lodes_states"]); self.assertIn("72", INDEX["no_lodes_states"])
    def test_small_areas_not_scored_and_no_imputation(self):
        for f in BY.values():
            if f.get("x") == "POP_UNDER_300":
                for k in ("R", "C", "I"): self.assertNotIn(k, f)
            for k in ("R", "C", "I"):
                v = f.get(k)
                if v is not None: self.assertTrue(0 <= v <= 100)
    def test_bg_poverty_flagged_as_tract_parent(self):
        bgs = [f for f in BY.values() if len(f["g"]) == 12 and "x" not in f]
        self.assertTrue(bgs); self.assertTrue(all("POVERTY" in f.get("f", []) for f in bgs))
    def test_same_county_peer_group(self):
        # v1.3: each scored area carries its comparison group; own-state only when the county has < 5 scored areas (or zero variance)
        for st in INDEX["states"]:
            for lv in ("tract", "bg"):
                fs = load(st, lv)["features"]; by = {}
                for f in fs:
                    if "p" in f: by.setdefault(f["g"][:5], []).append(f)
                    else: self.assertIn(f.get("x"), ("POP_UNDER_300", "NO_ACS_ROW"), f["g"])
                for cty, ff in by.items():
                    codes = {tuple(f["p"]) for f in ff}; self.assertEqual(len(codes), 1, cty)
                    code, n = codes.pop()
                    if code == "s": self.assertLess(n, b.MIN_PEERS)
                    else: self.assertGreaterEqual(n, b.MIN_PEERS)
        self.assertIn("same county", INDEX["comparison_group"])

    def test_no_jobs_flag(self):
        f = BY["54047954200"]; self.assertIsNone(f["I"]); self.assertIn("I", f["nj"])
    def test_geometry_decodes_and_is_in_state(self):
        bbox = {"13": (-85.7, -80.7, 30.3, 35.1), "26": (-90.5, -82.1, 41.6, 48.4), "54": (-82.7, -77.6, 37.1, 40.7)}
        for st in INDEX["states"]:
            fc = load(st, "tract"); k = fc["scale"]
            for f in fc["features"][:200]:
                for poly in f["q"]:
                    x = y = 0
                    for i in range(0, len(poly[0]), 2):
                        x += poly[0][i]; y += poly[0][i + 1]
                        lo, hi, la, lb = bbox[st]; self.assertTrue(lo <= x / k <= hi and la <= y / k <= lb, (f["g"], x / k, y / k))
    def test_housing_subbars_and_run_id(self):
        # Rs = the three engine housing sub-bars (-1..+1) behind R; R = 50 + 50 * mean of the available ones (>= 2), never filled
        self.assertRegex(INDEX["run_id"], r"^tract-rci-\d{8}-r\d{2}$")
        n = 0
        for g, f in BY.items():
            if "Rs" not in f: continue
            av = [v for v in f["Rs"] if v is not None]
            if f.get("R") is None: self.assertLess(len(av), 2, g); continue
            self.assertGreaterEqual(len(av), 2, g)
            self.assertAlmostEqual(f["R"], 50 + 50 * sum(av) / len(av), delta=0.3, msg=g); n += 1   # Rs rounded to 0.01 (x50 = 0.25) plus R rounded to 0.1
        self.assertGreater(n, 10000)
    def test_index_has_no_banned_words(self):
        t = json.dumps(INDEX).lower()
        for w in ("invest", "return", "price", "distressed", "blighted", "angier"): self.assertNotIn(w, t)

class Rebuild(unittest.TestCase):
    def test_rebuild_is_byte_identical(self):
        if not os.path.isdir("/workspace/artifacts/research/county_demand_bars_20261201/sources/lodes"): self.skipTest("inputs not on this machine")
        with tempfile.TemporaryDirectory() as d:
            idx = b.build("/workspace/artifacts/builds/nationwide_data_20261201/raw/acs", "/workspace/artifacts/research/county_demand_bars_20261201/sources/lodes",
                          "/workspace/artifacts/builds/tract_rci_inputs_20261201/boundaries", d, ["54"])
            fe = idx["states"]["54"]["files"]
            for lv in ("tract", "bg"): self.assertEqual(fe[lv]["sha256"], INDEX["states"]["54"]["files"][lv]["sha256"])

if __name__ == "__main__": unittest.main()
