"""Tests for the tract / block-group build. Run from repo root:
   python -m unittest scripts/data/tract_rci/test_tract_rci.py -v
Golden: golden_tract_r02.json = per-tract values from the Modeler's tract_json/tracts_{13057,26163,54047}.json
(run RCI-TRACT-e8eb718-20261201, ANALOG, r02 rules), with their sha256s."""
import ast, glob, hashlib, json, os, re, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
OUT = os.path.join(ROOT, "client", "public", "data", "tract-rci")
sys.path.insert(0, HERE)
import build_tract_rci as b
import apply_r02 as ap

INDEX = json.load(open(os.path.join(OUT, "index.json")))
def load(st, lv): return json.load(open(os.path.join(OUT, "%s_%s.json" % (st, lv))))
BY = {}
for st in INDEX["states"]:
    for lv in ("tract", "bg"):
        for f in load(st, lv)["features"]: BY[f["g"]] = f

GOLD = json.load(open(os.path.join(HERE, "golden_tract_r02.json")))
MODELER_SHA = {"13057": "d0895390afa6e9c9d8b2df35b47e181bec689aa109cedaf30b59fd3aca7edfab",
               "26163": "52ac1050bc093e7d3f696c14f02ddbc14278fede9c2cb852f8994fb7f87353a2",
               "54047": "14fc527ea2d65d1714040322ec2e07b49208aa73b237913bfc348bd897b42ab1"}
WATER_NO_SHAPE = {"26163990100", "26163990200"}   # all-null, population 0; not in the 1:500,000 cartographic boundary file

class R02(unittest.TestCase):
    def test_golden_is_modeler_files(self):
        self.assertEqual(GOLD["sha256"], MODELER_SHA)
        for c, m in GOLD["meta"].items():
            self.assertEqual(m["floor"], {"null_below": 50, "low_n_below": 150}); self.assertEqual(m["data_center_limitation"], "LODES is 2-digit; 518210 cannot be removed")
    def test_every_county_tract_matches_modeler_r02(self):
        n = 0
        for g, (R, C, I, Cs, Is, ln, jc, wj) in GOLD["tracts"].items():
            if g in WATER_NO_SHAPE: self.assertNotIn(g, BY); self.assertEqual((R, C, I), (None, None, None)); continue
            f = BY[g]
            if "x" in f: self.assertEqual((R, C, I), (None, None, None), g); continue
            self.assertEqual((f["R"], f["C"], f["I"], f["Cs"], f["Is"], sorted(f.get("ln", [])), bool(f.get("jc")), f["wj"]), (R, C, I, Cs, Is, ln, jc, wj), g); n += 1
        self.assertGreater(n, 600)
    def test_acceptance_tracts(self):
        a = BY["13057091001"]; self.assertEqual((a["R"], a["C"], a["Cs"], a["I"], a["Is"], a.get("jc")), (69, 23, [0, 48], 34, [20, 48], 1))
        b = BY["26163517200"]; self.assertEqual((b["R"], b["C"], b["Cs"], b["I"], b["Is"], b.get("jc"), b.get("ln")), (63, 12, [0, 75], 73, [0, 100], 1, ["I"]))
        c = BY["54047954503"]; self.assertEqual((c["R"], c["C"], c["Cs"], c["I"], c.get("jc")), (51, 26, [24, 27], None, 1)); self.assertEqual(c["w"][4], 9)   # J_I = 9 < 50
        self.assertEqual(c["ne"], ["I"])
    def test_floor_rules_statewide(self):
        for g, f in BY.items():
            if "x" in f or "w" not in f: continue
            wC, jC, jC0, wI, jI, jI0 = f["w"]
            if wC < 50 or jC < 50: self.assertIsNone(f["C"], g)
            if wI < 50 or jI < 50: self.assertIsNone(f["I"], g)
            if f.get("jc") and f["wj"][0] is not None: self.assertLess(f["wj"][0], 0.8 * f["wj"][1] + 1e-3, g)
            for k in ("R", "C", "I"):
                if f.get(k) is not None: self.assertTrue(0 <= f[k] <= 100 and f[k] == int(f[k]), (g, k))
    def test_lodes_year_and_data_center_limit_in_index(self):
        self.assertEqual(INDEX["run_id"], "RCI-TRACT-e8eb718-20261201-r01"); self.assertEqual(INDEX["label"], "COUNTY RUN")
        for st in ("13", "26", "54"):
            for lv in ("tract", "bg"): self.assertEqual(load(st, lv)["run_id"], "RCI-TRACT-e8eb718-20261201-r01")
        self.assertFalse(INDEX["rules"]["neighbor_fill"])
        for st, (y, fb) in {"13": (2024, False), "26": (2021, True), "54": (2024, False)}.items():
            e = INDEX["states"][st]; self.assertEqual((e["lodes_year"], e["lodes_year_fallback"]), (y, fb))
            self.assertEqual(e["data_center_limitation"], "LODES is 2-digit; 518210 cannot be removed")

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
        self.assertEqual(INDEX["run_id"], "RCI-TRACT-e8eb718-20261201-r01")
        n = 0
        for g, f in BY.items():
            if "Rs" not in f: continue
            av = [v for v in f["Rs"] if v is not None]
            if f.get("R") is None: self.assertLess(len(av), 2, g); continue
            self.assertGreaterEqual(len(av), 2, g)
            self.assertAlmostEqual(f["R"], 50 + 50 * sum(av) / len(av), delta=0.8, msg=g); n += 1   # Rs rounded to 0.01 (x50 = 0.25) plus Modeler R rounded to an integer
        self.assertGreater(n, 10000)
    def test_index_has_no_banned_words(self):
        t = json.dumps(INDEX).lower()
        for w in ("invest", "return", "price", "distressed", "blighted", "angier"): self.assertNotIn(w, t)

ALL_SCORED = ap.ALL_SCORED_DEFAULT   # evidence copy, not scratch
BOUNDARIES = "/workspace/artifacts/builds/tract_rci_inputs_20261201/boundaries"
ACS_DIR = "/workspace/artifacts/builds/nationwide_data_20261201/raw/acs"
LODES_DIR = "/workspace/artifacts/research/county_demand_bars_20261201/sources/lodes"

class Rebuild(unittest.TestCase):
    def test_rebuild_is_byte_identical(self):
        # Auditor: never pass silently. Missing inputs FAIL with the paths listed, unless BOC_ALLOW_REBUILD_SKIP=1 is set,
        # in which case the skip reason (with the paths) is printed in the test output.
        missing = [p for p in (ALL_SCORED, BOUNDARIES, ACS_DIR, LODES_DIR) if not os.path.exists(p)]
        if missing:
            msg = "rebuild inputs missing on this machine: " + ", ".join(missing)
            if os.environ.get("BOC_ALLOW_REBUILD_SKIP") == "1":
                print("\nSKIPPED (BOC_ALLOW_REBUILD_SKIP=1): " + msg, file=sys.stderr); self.skipTest(msg)
            self.fail(msg + " (set BOC_ALLOW_REBUILD_SKIP=1 to skip explicitly)")
        with tempfile.TemporaryDirectory() as d:
            b.build(ACS_DIR, LODES_DIR, BOUNDARIES, d, ["54"])
            ap.apply(ALL_SCORED, d, states=("54",))
            with open(os.path.join(d, "index.json")) as fh: idx = json.load(fh)
            fe = idx["states"]["54"]["files"]
            for lv in ("tract", "bg"): self.assertEqual(fe[lv]["sha256"], INDEX["states"]["54"]["files"][lv]["sha256"])

if __name__ == "__main__": unittest.main()
