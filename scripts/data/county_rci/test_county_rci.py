#!/usr/bin/env python3
"""Tests for the county R/C/I build. Run: python3 -m unittest scripts/data/county_rci/test_county_rci.py -v  (from repo root)
Golden: spec v1.3-r02 (equation_spec.md sha ea1f4855, frozen Dec 1, 2026 ~9:13 PM ET); authority = golden_v1_3_r02_test_output_lines.txt (v1.3-r02 block, lines 96-193 of test_output.txt sha f32bd09e). R and housing bars still match the v1 golden.
R and the housing bars are unchanged since v1 (golden_v1_test_output_lines.txt). golden_v1_1_test_output_lines.txt is superseded (kept for history; not tested). For
FIPS 13057, 26163, 54047, 13121. Inputs-dependent tests skip when the pinned input files are not on this machine."""
import ast, hashlib, json, os, re, unittest, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(ROOT, "client", "public", "data", "county-rci")
ACS_DIR = os.environ.get("ACS_DIR", "/workspace/artifacts/builds/nationwide_data_20261201/raw/acs")
CBP_ZIP = os.environ.get("CBP_ZIP", "/workspace/urban-dynamics/data/ri/raw/cbp/cbp23co.zip")
CBP19_ZIP = os.environ.get("CBP19_ZIP", "/workspace/artifacts/research/county_demand_bars_20261201/sources/cbp19co.zip")
C24070 = os.environ.get("C24070", "/workspace/artifacts/research/county_demand_bars_20261201/sources/acsdt5y2024-c24070.dat")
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

def golden12():
    g, cur = {}, None
    for l in open(os.path.join(HERE, "golden_v1_2_test_output_lines.txt")):
        m = re.match(r"\s+(\d{5}) .*?: R=(\d+) \(test: unclipped ([\d.]+), without UH ([\d.]+)\) C=(\d+) I=(\d+) JOB_CENTER=(True|False) \(W/J=([\d.]+)\) LOW_N=(\[.*?\])", l)
        if m:
            cur = m.group(1); g[cur] = dict(R=int(m.group(2)), hC=int(m.group(5)), hI=int(m.group(6)), jc=m.group(7) == "True", wj=float(m.group(8)), low=ast.literal_eval(m.group(9)))
            continue
        m = re.match(r"\s+([CI]): workers (\d+) \| growth (\d+) \(ann (-?[\d.]+); top driver (\{.*\})\)", l)
        if m and cur:
            g[cur][m.group(1)] = dict(w=int(m.group(2)), gr=int(m.group(3)), ann=float(m.group(4)), drv=ast.literal_eval(m.group(5))); continue
        m = re.match(r"\s+raw (\{.*\})", l)
        if m and cur: g[cur]["raw"] = ast.literal_eval(m.group(1))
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

# Authority (Dec 1, 2026, ~9:16 PM ET): spec v1.3-r02, equation_spec.md sha256 ea1f4855...1c37 (frozen), and the v1.3-r02 block of
# test_output.txt (sha f32bd09e...f5b4), copied unchanged to golden_v1_3_r02_test_output_lines.txt (lines 96-193).
GOLD = open(os.path.join(HERE, "golden_v1_3_r02_test_output_lines.txt")).read()
def r02_list(label):
    m = re.search(re.escape(label) + r" \(\d+\): ([\d,]+)", GOLD); return sorted(m.group(1).split(","))
def r02_tests():
    g = {}
    for m in re.finditer(r"  (\d{5}) [^:]+: R=(\d+) C=(\S+) I=(\S+) JOB_CENTER=(True|False) \(W/J=([\d.]+)\) LOW_N=(\[.*?\])", GOLD):
        v = lambda s: None if s == "None" else int(s)
        g[m.group(1)] = dict(R=int(m.group(2)), C=v(m.group(3)), I=v(m.group(4)), jc=m.group(5) == "True", wj=float(m.group(6)), low=ast.literal_eval(m.group(7)))
    return g

class Golden(unittest.TestCase):
    def test_spec_pin(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("b", os.path.join(HERE, "build_county_rci.py")); b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
        self.assertEqual(b.SPEC_SHA256, "ea1f48558b0a3ce89efd3037b9ea2ca5084348d7c1534617db6f4fea7d4e1c37"); self.assertEqual(b.RUN_ID, "county-rci-20261201-r02")
        self.assertEqual(DATA["meta"]["run_id"], "county-rci-20261201-r02"); self.assertIn("v1.3-r02", DATA["meta"]["spec"])

    def test_R_and_housing_bars_unchanged_since_v1(self):
        g = golden(); self.assertEqual(sorted(g), ["13057", "13121", "26163", "54047"])
        for fips, e in g.items():
            c = BY[fips]
            self.assertEqual(round(c["R"]), e["R"], fips)
            for k, v in e["hs"].items(): self.assertAlmostEqual(c["b"][k][0], v, places=3, msg=fips + k)

    def test_r02_goldens_and_loving(self):   # hub acceptance: 83/74/59, 53/38/45, 34/73/69 (LOW_N I, I_growth), 74/28/43 JC; Loving null, no badge
        g = r02_tests(); self.assertEqual(sorted(g), ["13057", "13121", "26163", "54047"])
        self.assertEqual((g["13057"]["C"], g["13057"]["I"], g["54047"]["C"], g["54047"]["I"], g["13121"]["I"]), (74, 59, 73, 69, 43))
        for fips, e in g.items():
            c = BY[fips]; rd = lambda x: None if x is None else round(x)
            self.assertEqual((rd(c["R"]), rd(c["C"]), rd(c["I"])), (e["R"], e["C"], e["I"]), fips)
            self.assertEqual(bool(c.get("job_center")), e["jc"], fips); self.assertEqual(sorted(c.get("low_n", [])), sorted(e["low"]), fips)
            self.assertAlmostEqual(c["wj"][0] / c["wj"][1], e["wj"], places=3, msg=fips)
        self.assertIn("48301 Loving County TX: pop=33 R=33 C=None (not enough data) I=None (not enough data) JOB_CENTER=False", GOLD)
        lv = BY["48301"]; self.assertEqual((round(lv["R"]), lv["C"], lv["I"], bool(lv.get("job_center"))), (33, None, None, False))
        self.assertEqual(lv["x"], {"C": "BELOW_FLOOR_50", "I": "BELOW_FLOOR_50"}); self.assertEqual(lv["low_n"], ["C", "C_growth", "I", "I_growth"])

    def test_r02_null_lists_split_undefined_and_badges(self):
        cs = DATA["counties"]
        self.assertEqual(sorted(c["g"] for c in cs if c["C"] is None), r02_list("all counties at the floor on C"))
        self.assertEqual(sorted(c["g"] for c in cs if c["I"] is None), r02_list("all counties at the floor on I"))
        self.assertEqual(sorted(c["g"] for c in cs if c.get("su")), r02_list("SPLIT_UNDEFINED counties"))
        self.assertEqual(sum(bool(c.get("job_center")) for c in cs), 204)
        self.assertEqual(sum(c["R"] is None for c in cs), 0)
        self.assertEqual(DATA["meta"]["national_private_workers_per_job"], 0.9678); self.assertEqual(DATA["meta"]["job_center_cut"], 0.7742)

    def test_r02_z_pool(self):   # "z-pool ln LR_C n=3112 mean=0.2282 sd=0.4164 | ln LR_I n=2965 mean=0.2748 sd=0.5814"
        m = re.search(r"z-pool ln LR_C n=(\d+) mean=([\d.-]+) sd=([\d.]+) \| ln LR_I n=(\d+) mean=([\d.-]+) sd=([\d.]+)", GOLD)
        zp = DATA["meta"]["z_pool"]
        self.assertEqual((zp["C"]["n"], zp["I"]["n"]), (int(m.group(1)), int(m.group(4))))
        for side, mu, sd in (("C", m.group(2), m.group(3)), ("I", m.group(5), m.group(6))):
            self.assertAlmostEqual(zp[side]["mean"], float(mu), places=4); self.assertAlmostEqual(zp[side]["sd"], float(sd), places=4)

    def test_r02_extremes_after_floor(self):
        blk = GOLD.split("remaining 0 or 100 after the floor:")[1].split("4 test counties")[0]
        rows = re.findall(r"    (\d{5}) pop=\S+ ([CI])=(\d+) W=(\d+) J=(\d+)", blk); self.assertEqual(len(rows), 81)
        for g, k, v, W, J in rows:
            c = BY[g]; self.assertEqual(round(c[k]), int(v), (g, k)); i = 0 if k == "C" else 2
            self.assertEqual((c["w"][i], c["w"][i + 1]), (int(W), int(J)), g)

    def test_no_tshare_fill(self):   # Auditor R2-2 / AP-23
        src = open(os.path.join(HERE, "build_county_rci.py")).read(); self.assertNotIn("else 1.0", src)
        for g in ("08111", "13259"): self.assertIsNone(BY[g]["I"], g); self.assertEqual(BY[g]["x"]["I"], "BELOW_FLOOR_50")

    def test_growth_missing_reason_per_county(self):   # FactChecker P15: 28055, 31117 are zero-job cases, not a FIPS change
        for g in ("28055", "31117"): self.assertEqual(BY[g]["gx"]["C"], "GROWTH_ZERO_JOBS", g)
        for c in DATA["counties"]:
            for side in "CI":
                if c[side + "g"][0] is None and not c["g"].startswith("72") and "w" in c: self.assertIn(side, c.get("gx", {}), (c["g"], side))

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
                self.assertEqual(("I" in c.get("low_n", [])), min(c["w"][2], c["w"][3]) < 500, c["g"]); self.assertEqual(("C" in c.get("low_n", [])), min(c["w"][0], c["w"][1]) < 500, c["g"])
                for i, side in ((0, "C"), (2, "I")):
                    if min(c["w"][i], c["w"][i + 1]) < 50: self.assertIsNone(c[side], c["g"])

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

@unittest.skipUnless(os.path.exists(os.path.join(ACS_DIR, "acsdt5y2024-b01003.dat")) and os.path.exists(CBP_ZIP) and os.path.exists(CBP19_ZIP) and os.path.exists(C24070) and os.path.exists(BND_ZIP), "pinned inputs not on this machine")
class Rebuild(unittest.TestCase):
    def test_rebuild_is_byte_identical(self):
        import sys; sys.path.insert(0, HERE)
        import build_county_rci as b
        with tempfile.TemporaryDirectory() as d:
            b.build(ACS_DIR, CBP_ZIP, BND_ZIP, d, CBP19_ZIP, C24070)
            for f in ("county_rci.json", "county_rci_detail.json", "counties.geojson", "MANIFEST.json"):
                self.assertEqual(sha(os.path.join(d, f)), sha(os.path.join(OUT, f)), f)

if __name__ == "__main__":
    unittest.main()
