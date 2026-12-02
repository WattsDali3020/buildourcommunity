#!/usr/bin/env python3
"""Tests for the county R/C/I build. Run: python3 -m unittest scripts/data/county_rci/test_county_rci.py -v  (from repo root)
Golden: the Modeler's expected values (golden_v1_test_output_lines.txt = v1 lines; golden_v1_1_test_output_lines.txt = v1.1 lines 59-75 of county_demand_bars_20261201/test_output.txt, spec sha 20dd7b3b) for
FIPS 13057, 26163, 54047, 13121. Inputs-dependent tests skip when the pinned input files are not on this machine."""
import ast, hashlib, json, os, re, unittest, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(ROOT, "client", "public", "data", "county-rci")
ACS_DIR = os.environ.get("ACS_DIR", "/workspace/artifacts/builds/nationwide_data_20261201/raw/acs")
CBP_ZIP = os.environ.get("CBP_ZIP", "/workspace/urban-dynamics/data/ri/raw/cbp/cbp23co.zip")
CBP19_ZIP = os.environ.get("CBP19_ZIP", "/workspace/artifacts/research/county_demand_bars_20261201/sources/cbp19co.zip")
BND_ZIP = os.environ.get("BND_ZIP", "/workspace/artifacts/builds/county_demand_bars_plan_20261201/evidence/cb_2024_us_county_20m.zip")
BANNED = [r"\binvest", r"\breturns?\b", r"\bROI\b", r"\bAPR\b", r"\byield\b", r"\bdividend", r"\bprices?\b", r"\btokens?\b", r"\bprofit\b",
          r"\bblight", r"\bslum\b", r"\bdistressed\b", r"\bangier\b", r"sign[- ]?up", r"\bwaitlist\b", r"\$\s?\d"]

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f: h.update(f.read())
    return h.hexdigest()

def golden11():
    g, cur = {}, None
    for l in open(os.path.join(HERE, "golden_v1_1_test_output_lines.txt")):
        m = re.match(r"\s+(\d{5}) .*?: R=(\d+) C=(\d+) I=(\d+) JOB_CENTER=(True|False) \(W/J=([\d.]+)\) LOW_N=(\[.*?\])", l)
        if m:
            cur = m.group(1); g[cur] = dict(R=int(m.group(2)), hC=int(m.group(3)), hI=int(m.group(4)), jc=m.group(5) == "True", wj=float(m.group(6)), low=ast.literal_eval(m.group(7)))
            continue
        m = re.match(r"\s+([CI]) sub-bars: workers (\d+) \(z (-?[\d.]+), pct ([\d.]+)\) \| growth (\d+) \(z (-?[\d.]+), ann (-?[\d.]+)\)", l)
        if m and cur:
            g[cur][m.group(1)] = dict(w=int(m.group(2)), z1=float(m.group(3)), pct=float(m.group(4)), gr=int(m.group(5)), z2=float(m.group(6)), ann=float(m.group(7)))
    return g

def golden():
    g = {}
    for l in open(os.path.join(HERE, "golden_v1_test_output_lines.txt")):
        m = re.match(r"\s+(\d{5}) .*?: R=(\d+) C=(\d+) I=(\d+) LOW_N=(\[.*?\]) \| LR_C=([\d.]+) LR_I=([\d.]+) \| (\{.*?\}) \| housing scores (\{.*\})", l)
        if m:
            g[m.group(1)] = dict(R=int(m.group(2)), C=int(m.group(3)), I=int(m.group(4)), low=ast.literal_eval(m.group(5)), LC=float(m.group(6)),
                                 LI=float(m.group(7)), raw=ast.literal_eval(m.group(8)), hs=ast.literal_eval(m.group(9)))
    return g

DATA = json.load(open(os.path.join(OUT, "county_rci.json")))
BY = {c["g"]: c for c in DATA["counties"]}

class Golden(unittest.TestCase):
    def test_four_counties_match_modeler_output(self):
        g = golden(); self.assertEqual(sorted(g), ["13057", "13121", "26163", "54047"])
        for fips, e in g.items():
            c = BY[fips]
            self.assertEqual(round(c["R"]), e["R"], fips)
            self.assertAlmostEqual(c["LR_C"], e["LC"], places=3, msg=fips); self.assertAlmostEqual(c["LR_I"], e["LI"], places=3, msg=fips)
            self.assertEqual(c["w"], [int(e["raw"]["W_C"]), int(e["raw"]["J_C"]), int(e["raw"]["W_I"]), int(e["raw"]["J_I"])], fips)
            for k, v in e["hs"].items(): self.assertAlmostEqual(c["b"][k][0], v, places=3, msg=fips + k)

    def test_v1_1_headlines_and_sub_bars_match_modeler_output(self):
        g = golden11(); self.assertEqual(sorted(g), ["13057", "13121", "26163", "54047"])
        for fips, e in g.items():
            c = BY[fips]
            self.assertEqual(round(c["R"]), e["R"], fips); self.assertEqual(round(c["C"]), e["hC"], fips); self.assertEqual(round(c["I"]), e["hI"], fips)
            self.assertEqual(bool(c.get("job_center")), e["jc"], fips); self.assertAlmostEqual(c["wj"][0] / c["wj"][1], e["wj"], places=3, msg=fips)
            self.assertEqual(c.get("low_n", []), e["low"], fips)
            for k in "CI":
                w, gr = c[k + "w"], c[k + "g"]; ex = e[k]
                self.assertEqual(round(w[0]), ex["w"], fips + k); self.assertAlmostEqual(w[1], ex["z1"], places=3); self.assertAlmostEqual(w[2], ex["pct"], places=1)
                self.assertEqual(round(gr[0]), ex["gr"], fips + k); self.assertAlmostEqual(gr[1], ex["z2"], places=3); self.assertAlmostEqual(gr[3], ex["ann"], places=4)

    def test_counts_match_spec_v1_1(self):  # growth null C 91 / I 173; JOB_CENTER 196 (test_output.txt v1.1)
        cs = DATA["counties"]
        self.assertEqual(sum(c["Cg"][0] is None for c in cs), 91); self.assertEqual(sum(c["Ig"][0] is None for c in cs), 173)
        self.assertEqual(sum(bool(c.get("job_center")) for c in cs), 196)

    def test_null_counts_match_spec(self):  # spec s.7 item 6: R 0, C 80, I 145 nulls of 3,222
        n = len(DATA["counties"]); self.assertEqual(n, 3222)
        self.assertEqual(sum(c["R"] is None for c in DATA["counties"]), 0)
        self.assertEqual(sum(c["C"] is None for c in DATA["counties"]), 80)
        self.assertEqual(sum(c["I"] is None for c in DATA["counties"]), 145)

class Integrity(unittest.TestCase):
    def test_engine_unmodified(self):
        self.assertEqual(sha(os.path.join(HERE, "engine", "forrester.py")), "5b40dbf96120472ba31d2c29a58fbc12871c3e59a3bb3eac7009f8733140364d")
        self.assertFalse(DATA["meta"]["engine"]["modified"])

    def test_manifest_hashes(self):
        man = json.load(open(os.path.join(OUT, "MANIFEST.json")))
        for k, v in man["outputs"].items():
            self.assertEqual(sha(os.path.join(OUT, k)), v["sha256"], k)
            self.assertEqual(os.path.getsize(os.path.join(OUT, k)), v["bytes"], k)

    def test_geometry_matches_data(self):
        gj = json.load(open(os.path.join(OUT, "counties.geojson")))
        self.assertEqual(sorted(f["id"] for f in gj["features"]), sorted(BY))

    def test_ranges_and_fail_closed(self):
        for c in DATA["counties"]:
            for k in "RCI":
                if c[k] is not None: self.assertTrue(0 <= c[k] <= 100, (c["g"], k))
                else: self.assertIn(k, c.get("x", {}), (c["g"], k))      # every null carries a reason
        for g in ("15005", "48269"):  # no CBP county row
            self.assertIsNone(BY[g]["C"]); self.assertEqual(BY[g]["x"]["C"], "NO_CBP_ROW"); self.assertEqual(BY[g]["x"]["I"], "NO_CBP_ROW")
        pr = [c for c in DATA["counties"] if c["g"].startswith("72")]
        self.assertEqual(len(pr), 78)
        for c in pr: self.assertIsNone(c["C"]); self.assertIsNone(c["I"]); self.assertEqual(c["x"]["C"], "PR_NO_CBP_COVERAGE")
        self.assertGreater(sum(c["R"] is not None for c in pr), 0)       # R still computed from ACS where inputs exist

    def test_low_n_flag_is_flag_only(self):
        c = BY["54047"]; self.assertEqual(c["low_n"], ["I", "I_growth"]); self.assertIsNotNone(c["I"])
        for c in DATA["counties"]:
            if "w" in c:
                self.assertEqual(("I" in c.get("low_n", [])), c["w"][3] < 500); self.assertEqual(("C" in c.get("low_n", [])), c["w"][1] < 500)

    def test_meta_has_no_banned_words(self):
        strings = []
        def walk(o):
            if isinstance(o, str): strings.append(o)
            elif isinstance(o, dict): [walk(v) for v in o.values()]
            elif isinstance(o, list): [walk(v) for v in o]
        walk(DATA["meta"])
        t = " ".join(strings)
        t = re.sub(r"not an offer", "", t, flags=re.I)
        for p in BANNED: self.assertIsNone(re.search(p, t, re.I), p)

    def test_every_source_has_vintage_and_expiry(self):
        for k in ("acs", "cbp"):
            s = DATA["meta"]["sources"][k]; self.assertTrue(s["vintage"] and s["expires_on"] and s["url"])

    def test_pre1960_uses_lines_9_to_11(self):
        src = open(os.path.join(HERE, "build_county_rci.py")).read()
        self.assertIn("for i in (9, 10, 11)", src); self.assertNotIn("(8, 9, 10, 11)", src)

@unittest.skipUnless(os.path.exists(os.path.join(ACS_DIR, "acsdt5y2024-b01003.dat")) and os.path.exists(CBP_ZIP) and os.path.exists(CBP19_ZIP) and os.path.exists(BND_ZIP), "pinned inputs not on this machine")
class Rebuild(unittest.TestCase):
    def test_rebuild_is_byte_identical(self):
        import sys; sys.path.insert(0, HERE)
        import build_county_rci as b
        with tempfile.TemporaryDirectory() as d:
            b.build(ACS_DIR, CBP_ZIP, BND_ZIP, d, CBP19_ZIP)
            for f in ("county_rci.json", "county_rci_detail.json", "counties.geojson", "MANIFEST.json"):
                self.assertEqual(sha(os.path.join(d, f)), sha(os.path.join(OUT, f)), f)

if __name__ == "__main__":
    unittest.main()
