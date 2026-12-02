"""PR3 data tests for the "Empty or worn-out buildings" layer. Run from repo root:
    python -m unittest scripts.data.vacancy.test_vacancy_layer -v
Inputs outside the repo (read-only): the widened generator output in the PR3 evidence folder, and the Modeler's three
distress_json files. If either is missing the tests FAIL and list the paths, unless BOC_ALLOW_REBUILD_SKIP=1 (then they skip
with that reason)."""
import bisect, hashlib, json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_vacancy_layer as bv

ROOT = bv.ROOT
OUT = os.path.join(ROOT, "client", "public", "data", "vacancy")
MODELER = "/workspace/artifacts/research/county_demand_bars_20261201/distress_json/distress_{}.json"
# Demand-bar data at #21 head f94d6060: PR3 must leave every byte unchanged (the layer does not change R).
R_FILES = {
    "county-rci/MANIFEST.json": "1a1ef2b5631604775dcd09d43348385be3682d51130b073b737b60f400f20a8d",
    "county-rci/counties.geojson": "973269cd068e053fbe0c237b75dd9731a3a159b9bc3ac9188522023d98885db0",
    "county-rci/county_rci.json": "21af46b00b6639ec41d46a237a44ae8b275be55c68e1e9a02d40a457de7a4ac5",
    "county-rci/county_rci_detail.json": "a998ef1d97f2aba5d926e3d6fcf2a03328a1fbaf7328035a86b2f4dce12d0e61",
    "county-rci/county_rci_index.json": "63901fe68674d0f6f8464a5a7d1796e7d83ca275f77fa1024a17e7b0fb7612d5",
    "tract-rci/13_bg.json": "452ea46adaf574766a5dd7a20c36b456effd6cd920aad275bd3d56c57c369924",
    "tract-rci/13_tract.json": "470e8a2a5cff1ac875122f7d8101c1c9c8cac504a4ef0c43267f05ea9ddcb08a",
    "tract-rci/26_bg.json": "c382df18d697ed16dd3bb85f9a02ded13c3ab049fb0133fafe48d91426972973",
    "tract-rci/26_tract.json": "ada97e9e3c4a4f5a78eacaca44e91d2cd16a58f7d41d8ae623a7e261ef897a5b",
    "tract-rci/54_bg.json": "d9d6141d13166b1a26035f51eb80fc7c6533b787f6624b7d4cd338a693e66a94",
    "tract-rci/54_tract.json": "709303a1d51994b8ae4188711bbf98ce97e5700cfa4e15e80f03d20f57ea6aaf",
    "tract-rci/index.json": "9d8b0b5cfd2ad9f18fb149574fbc56e06bfd3e4ef5978df071000de9dee50657",
}

def need(*paths):
    missing = [p for p in paths if not os.path.exists(p)]
    if missing:
        if os.environ.get("BOC_ALLOW_REBUILD_SKIP") == "1":
            raise unittest.SkipTest(f"SKIPPED (BOC_ALLOW_REBUILD_SKIP=1): inputs missing on this machine: {missing}")
        raise AssertionError(f"inputs missing (set BOC_ALLOW_REBUILD_SKIP=1 to skip with this reason): {missing}")

def shipped(name): return json.load(open(os.path.join(OUT, name)))

class Shipped(unittest.TestCase):
    def test_index_hashes_and_run(self):
        idx = json.load(open(os.path.join(OUT, "index.json")))
        self.assertEqual(idx["run_id"], "DV-e8eb718-20261201-r01"); self.assertEqual(idx["run_kind"], "COUNTY RUN")
        self.assertEqual(sorted(idx["files"]), ["13_tract.json", "26_tract.json", "54_tract.json", "us_counties.json"])
        for f, e in idx["files"].items():
            b = open(os.path.join(OUT, f), "rb").read()
            self.assertEqual(hashlib.sha256(b).hexdigest(), e["sha256"], f); self.assertEqual(len(b), e["bytes"], f)

    def test_demand_bar_files_unchanged(self):
        for rel, sha in R_FILES.items():
            p = os.path.join(ROOT, "client", "public", "data", rel)
            self.assertEqual(hashlib.sha256(open(p, "rb").read()).hexdigest(), sha, rel)

    def test_primary_suppression_and_no_composite(self):
        files = [shipped("us_counties.json")["counties"]] + [shipped(f"{s}_tract.json")["tracts"] for s in bv.STATES]
        n = 0
        for rows in files:
            for g, pair in rows.items():
                self.assertEqual(sorted(pair), ["b", "o"], "two readings only, no composite")
                for k, r in pair.items():
                    n += 1
                    if "x" in r:
                        self.assertEqual(list(r), ["x"], f"{g}{k}: a suppressed reading carries nothing else")
                        self.assertIn(r["x"], ("units", "pop", "small", "comp", "missing"))
                    else:
                        self.assertGreaterEqual(r["n"], 5, f"{g}{k} raw count under 5 shown")
                        self.assertGreaterEqual(r["d"], 20, f"{g}{k} share with denominator under 20")
                        self.assertAlmostEqual(r["s"], round(100 * r["n"] / r["d"], 1), places=6)
        self.assertGreater(n, 2 * (3222 + 6000))

    def test_tract_geoids_own_state_and_county_peers(self):
        for s in bv.STATES:
            f = shipped(f"{s}_tract.json")
            for g in f["tracts"]:
                self.assertTrue(g.startswith(s) and len(g) == 11, g)
                self.assertIn(g[:5], f["peers"], g)

class FromInputs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        need(bv.WIDE_DEFAULT)
        cls.us, cls.per = bv.load_wide(bv.WIDE_DEFAULT)

    def test_rebuild_is_byte_identical(self):
        with tempfile.TemporaryDirectory() as d:
            bv.build(bv.WIDE_DEFAULT, d)
            for f in ("us_counties.json", "13_tract.json", "26_tract.json", "54_tract.json", "index.json"):
                self.assertEqual(open(os.path.join(d, f), "rb").read(), open(os.path.join(OUT, f), "rb").read(), f)

    def test_percentile_is_strictly_below_everywhere(self):
        """Recompute every percentile from the generator's own rates and pools with bisect_left/n."""
        pct = lambda xs, x: round(100 * bisect.bisect_left(xs, x) / len(xs), 1)
        C = self.us["counties"]
        pool = [r for r in C.values() if r["reason"] is None and r["other_vacant_rate"] is not None]
        so = sorted(r["other_vacant_rate"] for r in pool); sb = sorted(r["pre1960"] for r in pool if r["pre1960"] is not None)
        self.assertEqual(len(pool), 3221); self.assertEqual(self.us["peer_n"], 3221)
        for g, r in C.items():
            if r["reason"] is None and r["other_vacant_rate"] is not None:
                self.assertEqual(r["other_vacant_pctile"], pct(so, r["other_vacant_rate"]), g)
                self.assertEqual(r["pre1960_pctile"], pct(sb, r["pre1960"]), g)
        all_tr = {g: t for p in self.per.values() for g, t in p["tracts"].items()}
        checked = 0
        for cty, p in self.per.items():
            if p["peer_tract"]["mode"] == "county":
                peers = [t for g, t in p["tracts"].items() if t["in_peer_set"]]
            else:   # own-state fallback: in-pool tracts across the state (AP-31)
                peers = [t for g, t in all_tr.items() if g[:2] == cty[:2] and t["reason"] is None and t["other_vacant_rate"] is not None]
            self.assertEqual(len(peers), p["peer_tract"]["n"], cty)
            so = sorted(t["other_vacant_rate"] for t in peers); sb = sorted(t["pre1960"] for t in peers if t["pre1960"] is not None)
            for g, t in p["tracts"].items():
                if t["reason"] is None and t["other_vacant_rate"] is not None:
                    self.assertEqual(t["other_vacant_pctile"], pct(so, t["other_vacant_rate"]), g)
                    self.assertEqual(t["pre1960_pctile"], pct(sb, t["pre1960"]), g); checked += 1
        self.assertGreater(checked, 6000)
        # the documented tie cases: strictly-below, not mid-rank
        self.assertEqual(self.per["13057"]["tracts"]["13057091107"]["other_vacant_pctile"], 0.0)
        self.assertEqual(self.per["54047"]["tracts"]["54047953600"]["other_vacant_pctile"], 87.5)

    def test_shipped_values_are_the_generators_own_rows(self):
        """No neighbour fill: each shown reading equals that geography's own generator row."""
        C = self.us["counties"]; US = shipped("us_counties.json")["counties"]
        for g, pair in US.items():
            r = C[g]; o = pair["o"]
            if "x" not in o:
                self.assertEqual((o["n"], o["d"], o["p"]), (round(r["raw"]["other_vacant_units"]), round(r["raw"]["units"]), r["other_vacant_pctile"]), g)
        for s in bv.STATES:
            T = shipped(f"{s}_tract.json")["tracts"]
            for cty, p in self.per.items():
                if not cty.startswith(s): continue
                for g, t in p["tracts"].items():
                    o, b = T[g]["o"], T[g]["b"]
                    if t["reason"]: self.assertIn(o.get("x"), ("units", "pop")); self.assertIn(b.get("x"), ("units", "pop"))
                    if "x" not in o: self.assertEqual((o["n"], o["d"], o["p"]), (round(t["raw"]["other_vacant_units"]), round(t["raw"]["units"]), t["other_vacant_pctile"]), g)
                    if "x" not in b: self.assertEqual((b["n"], b["d"], b["p"]), (round(t["raw"]["pre1960_units"]), round(t["raw"]["yearbuilt_units"]), t["pre1960_pctile"]), g)

    def test_complementary_suppression(self):
        """Inside each county whose own reading is shown: if any tract is hidden, at least 2 are hidden and the hidden cells
        other than the largest hold at least 5 units, so county total minus shown tracts can't reveal a small cell."""
        US = shipped("us_counties.json")["counties"]; bad = []
        for s in bv.STATES:
            T = shipped(f"{s}_tract.json")["tracts"]
            for cty, p in self.per.items():
                if not cty.startswith(s): continue
                for k, rawk in (("o", "other_vacant_units"), ("b", "pre1960_units")):
                    if "x" in US[cty][k]: continue
                    hid = [(p["tracts"][g]["raw"] or {}).get(rawk) or 0 for g in p["tracts"] if "x" in T[g][k]]
                    if hid and (len(hid) < 2 or sum(hid) - max(hid) < 5):
                        if any("x" not in T[g][k] for g in p["tracts"]): bad.append((cty, k))
        self.assertEqual(bad, [])

class ModelerFiles(unittest.TestCase):
    def test_three_named_counties_match_the_modeler(self):
        paths = [MODELER.format(c) for c in ("13057", "26163", "54047")]
        need(*paths)
        _, per = bv.load_wide(bv.WIDE_DEFAULT) if os.path.exists(bv.WIDE_DEFAULT) else need(bv.WIDE_DEFAULT)
        for c, path in zip(("13057", "26163", "54047"), paths):
            m = json.load(open(path)); w = per[c]
            self.assertEqual(m["run_id"], "DV-e8eb718-20261201")
            for g, t in m["tracts"].items():
                wt = dict(w["tracts"][g]); wt["raw"] = {k: v for k, v in wt["raw"].items() if k not in ("pre1960_units", "yearbuilt_units")}
                self.assertEqual(t, wt, g)
            cr = dict(w["county_row"]); cr.pop("raw"); self.assertEqual(m["county_row"], cr, c)
        self.assertEqual(len(m["tracts"]), 8)

if __name__ == "__main__":
    unittest.main(verbosity=2)
