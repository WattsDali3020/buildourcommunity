#!/usr/bin/env python3
"""Build nationwide county + tract INPUT tables for the BOC project scorer (data only; not wired into any route).

Reproducible: fetch (public bulk files, no API key) -> transform -> outputs + MANIFEST.json (sources, vintages,
retrieval times, sha256s, row counts).  Python 3.9+ stdlib, plus openpyxl only for the HUD .xlsx.

Sources
  * Census ACS 2020-2024 5-year, table-based summary file (.dat), all 2020-vintage tracts + counties (incl. PR).
  * Census LEHD LODES8 (release 8.5) WAC + RAC, S000 / JT00, LODES_YEAR (default 2024), per state.
    Connecticut: LODES block codes use the old counties; tracts are re-keyed to the 2022 planning-region tract
    GEOIDs with the official LODES ct_xwalk.csv.gz (column trct), so they join the ACS 2020-2024 tract GEOIDs.
  * HUD FY2026 Section 8 income limits (Section8-FY26.xlsx), by HUD area, keyed by county FIPS (town FIPS in
    New England).
  * Census 2024 Gazetteer (tract + county land area and internal point).

Rules (Daniel, Dec 1 2026, decision 3 option 3)
  * Keyed by FIPS / GEOID only; names are display-only.
  * A missing value stays null with a reason code.  No value is ever copied from another geography (no Cherokee,
    no neighbour county, no state average) and no older LODES year is substituted for a missing one.
  * Geographies whose LODES file for LODES_YEAR is not published are NOT_SCORABLE with a reason.

Outputs (in --out):
  tract_indicators_v04.csv.gz   exact column set of revitascore_work/ga_tract_indicators.csv (v0.4 scorer), all US tracts
  county_indicators_v04.csv.gz  same columns, one row per county / county-equivalent (cherokee_county_indicators.json shape)
  tract_status.csv.gz           geoid, state, county, scorable status, not-scorable reasons, null fields + reasons
  county_reference.csv.gz       county status + HUD FY2026 area / MFI / 50% and 80% 4-person limits, LODES years
  hud_income_limits_fy26_areas.csv.gz  every HUD FY26 row (county or New England town), untouched values
  tract_inputs_forrester.ndjson.gz  one record per tract in the ga_tract_inputs.json record shape (forrester.py)
  county_inputs_forrester.ndjson.gz same shape, one per county
  coverage_by_state.csv, MANIFEST.json
"""
import argparse, array, csv, datetime as dt, gzip, hashlib, io, json, math, os, shutil, sys, time, urllib.request, zipfile
from collections import defaultdict, Counter

ACS_YEAR = "2024"   # ACS 2020-2024 5-year (latest 5-year release; 2025 folder holds only 1-year data as of 2026-12-01)
ACS_BASE = f"https://www2.census.gov/programs-surveys/acs/summary_file/{ACS_YEAR}/table-based-SF/data/5YRData/"
ACS_TABLES = ["b01003", "b19013", "b19301", "c24010", "b25024", "b25034", "b25001", "b25002", "b25003", "b25004",
              "b23025", "b17001", "b25064", "b25077", "b08013", "b08301", "b08303", "b25070", "b25014", "b25075", "b25063"]
LODES_BASE = "https://lehd.ces.census.gov/data/lodes/LODES8/"
HUD_URL = "https://www.huduser.gov/portal/datasets/il/il26/Section8-FY26.xlsx"
GAZ_TRACTS = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_tracts_national.zip"
GAZ_COUNTIES = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_counties_national.zip"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
STATES = {  # FIPS -> USPS (50 states + DC + PR)
 "01":"AL","02":"AK","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","15":"HI",
 "16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN",
 "28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH",
 "40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA",
 "54":"WV","55":"WI","56":"WY","72":"PR"}
# ACS table-based summary file special values (Census "Notes on ACS estimate and annotation values")
ACS_SENTINEL = {-666666666: "ACS_ESTIMATE_NOT_COMPUTABLE_INSUFFICIENT_SAMPLE", -999999999: "ACS_TOO_FEW_SAMPLE_CASES",
                -888888888: "ACS_NOT_APPLICABLE", -555555555: "ACS_CONTROLLED_NO_MOE", -333333333: "ACS_MEDIAN_OPEN_ENDED_INTERVAL",
                -222222222: "ACS_MOE_NOT_COMPUTABLE"}
MIN_POP_V04 = 300   # revitascore_ref.py PARAMS['MIN_POP'] (JUDGMENT); reported as a flag, not applied to the data

def gz_text_writer(path):
    """gzip with a fixed header mtime (0) so re-running the build reproduces identical sha256s."""
    return io.TextIOWrapper(gzip.GzipFile(path, "wb", compresslevel=9, mtime=0), encoding="utf-8", newline="")
def now_utc(): return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

class Fetcher:
    def __init__(self, raw, acs_cache=None, offline=False):
        self.raw, self.acs_cache, self.offline, self.log = raw, acs_cache, offline, {}
    def head(self, url):
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=60) as r: return r.status, r.headers
        except urllib.error.HTTPError as e: return e.code, e.headers
    def get(self, url, rel, cache_candidates=()):
        dest = os.path.join(self.raw, rel); os.makedirs(os.path.dirname(dest), exist_ok=True)
        entry = {"url": url, "path": rel}
        if not os.path.exists(dest):
            for c in cache_candidates:
                if c and os.path.exists(c):
                    st, hd = (None, {}) if self.offline else self.head(url)
                    if st == 200 and int(hd.get("Content-Length", -1)) == os.path.getsize(c):
                        shutil.copyfile(c, dest)
                        entry.update(cached_from=c, cache_mtime_utc=dt.datetime.fromtimestamp(os.path.getmtime(c), dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                     cache_check="byte size equals live Content-Length", remote_last_modified=hd.get("Last-Modified"))
                        break
        if not os.path.exists(dest):
            if self.offline:   # offline rebuild: a file absent from the cache is treated as not published (it was a 404 when fetched online)
                entry.update(status="ABSENT_FROM_CACHE_OFFLINE", checked_at_utc=now_utc()); self.log[rel] = entry; return None
            for attempt in range(4):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
                    with urllib.request.urlopen(req, timeout=300) as r, open(dest + ".part", "wb") as f:
                        if r.status != 200: raise RuntimeError(f"HTTP {r.status}")
                        shutil.copyfileobj(r, f, 1 << 20)
                        entry["remote_last_modified"] = r.headers.get("Last-Modified")
                    os.replace(dest + ".part", dest); entry["retrieved_at_utc"] = now_utc(); break
                except urllib.error.HTTPError as e:
                    if e.code == 404: entry.update(status="HTTP_404_NOT_PUBLISHED", checked_at_utc=now_utc()); self.log[rel] = entry; return None
                    if attempt == 3: raise
                    time.sleep(3 * (attempt + 1))
                except Exception:
                    if attempt == 3: raise
                    time.sleep(3 * (attempt + 1))
        elif "retrieved_at_utc" not in entry and "cached_from" not in entry:
            prev = self.log.get(rel) or {}
            entry["retrieved_at_utc"] = prev.get("retrieved_at_utc") or dt.datetime.fromtimestamp(os.path.getmtime(dest), dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        entry.update(status="OK", bytes=os.path.getsize(dest), sha256=sha256_file(dest))
        self.log[rel] = entry
        return dest

# ---------------------------------------------------------------- ACS
class ACS:
    """geo (tract / county GEOID) -> table -> array('d') of [E1,M1,E2,M2,...] as published (sentinels kept)."""
    def __init__(self): self.d = defaultdict(dict); self.n = {}
    def load(self, tab, path):
        with open(path) as fh:
            hdr = fh.readline().rstrip("\n").split("|")
            self.n[tab] = (len(hdr) - 1) // 2
            for l in fh:
                if l.startswith("1400000US"): g = l[9:20]
                elif l.startswith("0500000US"): g = l[9:14]
                else: continue
                p = l.rstrip("\n").split("|")
                self.d[g][tab] = array.array("d", (float(x) if x not in ("", "null") else -888888888.0 for x in p[1:]))
    def raw(self, g, tab, n, moe=False):
        a = self.d.get(g, {}).get(tab)
        if a is None: return None
        i = 2 * (n - 1) + (1 if moe else 0)
        return a[i] if i < len(a) else None
    def E(self, g, tab, n):
        """value or None (sentinel/missing) -- same rule as v0.4 build_tables._v (x < -1e8 -> None)."""
        x = self.raw(g, tab, n)
        return None if x is None or x < -100000000 else x
    def M(self, g, tab, n):
        x = self.raw(g, tab, n, True)
        return None if x is None or x < -100000000 else x
    def why(self, g, tab, n):
        x = self.raw(g, tab, n)
        if x is None: return f"ACS_TABLE_ROW_MISSING({tab.upper()})"
        return ACS_SENTINEL.get(int(x), f"ACS_SENTINEL_{int(x)}") + f"({tab.upper()}_{n:03d})"

# v0.4 indicator definitions -- ported verbatim from revitascore_work/build_tables.py (SPECS / DIRECT / prop / CV)
SPECS = {
 'pre1970':   (['B25034_008','B25034_009','B25034_010','B25034_011'], ['B25034_001'], []),
 'othervac':  (['B25004_008'], ['B25001_001'], []),
 'commute45': (['B08303_011','B08303_012','B08303_013'], ['B08303_001'], []),
 'rentburden':(['B25070_007','B25070_008','B25070_009','B25070_010'], ['B25070_001'], ['B25070_011']),
 'crowd':     (['B25014_005','B25014_006','B25014_007','B25014_011','B25014_012','B25014_013'], ['B25014_001'], []),
 'mp':        (['C24010_003','C24010_039'], ['C24010_001'], []),
 'poverty':   (['B17001_002'], ['B17001_001'], []),
}
DIRECT = {'medval': 'B25077_001', 'medhh': 'B19013_001'}
ACS_INDS = list(SPECS) + list(DIRECT)
V04_COLS = (['geoid','pop','units'] + ACS_INDS[:7] + ['medval','medhh'] + ['jobs','res_workers','jobs_per_worker','workers_per_unit']
            + ['cv_'+k for k in ACS_INDS])
def _vk(A, g, k, moe=False):
    t, n = k.split("_"); return (A.M if moe else A.E)(g, t.lower(), int(n))
def _sum(A, g, ks):
    vs = [_vk(A, g, k) for k in ks]; ms = [_vk(A, g, k, True) for k in ks]
    if any(x is None for x in vs) or any(x is None for x in ms): return None, None
    return sum(vs), math.sqrt(sum(m * m for m in ms))
def _first_bad(A, g, ks):
    for k in ks:
        if _vk(A, g, k) is None: t, n = k.split("_"); return A.why(g, t.lower(), int(n))
        if _vk(A, g, k, True) is None: return f"ACS_MOE_SPECIAL_VALUE({k})"
    return None
def prop(A, g, nk, dk, sub):
    n, nm = _sum(A, g, nk); d, dm = _sum(A, g, dk)
    if n is None or d is None: return None, None, (_first_bad(A, g, nk + dk) or "ACS_MISSING")
    if sub:
        s, sm = _sum(A, g, sub)
        if s is None: return None, None, (_first_bad(A, g, sub) or "ACS_MISSING")
        d, dm = d - s, math.sqrt(dm * dm + sm * sm)
    if d <= 0: return None, None, "ZERO_DENOMINATOR"
    p = n / d; inside = nm * nm - p * p * dm * dm
    moe = (math.sqrt(inside) if inside >= 0 else math.sqrt(nm * nm + p * p * dm * dm)) / d
    cv = (moe / 1.645 / p) if p > 0 else None
    return p, cv, (None if cv is not None else "CV_UNDEFINED_ZERO_ESTIMATE")
def fmt(x, k):
    if x is None: return ''
    if k == 'geoid': return x
    if k in ('jobs', 'res_workers'): return str(int(x))
    if k in ('pop', 'units', 'medval', 'medhh'): return str(int(round(x)))
    return '%.6f' % x

# ---------------------------------------------------------------- LODES
CNS = {"CNS01":"11","CNS02":"21","CNS03":"22","CNS04":"23","CNS05":"31","CNS06":"42","CNS07":"44","CNS08":"48","CNS09":"51","CNS10":"52",
       "CNS11":"53","CNS12":"54","CNS13":"55","CNS14":"56","CNS15":"61","CNS16":"62","CNS17":"71","CNS18":"72","CNS19":"81","CNS20":"92"}
def lodes_agg(path, keycol, cols, xwalk=None):
    out = defaultdict(Counter)
    with gzip.open(path, "rt") as fh:
        for r in csv.DictReader(fh):
            b = r[keycol]; t = xwalk[b] if xwalk is not None else b[:11]
            o = out[t]
            for c in cols: o[c] += int(r[c])
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="/workspace/artifacts/builds/nationwide_data_20261201/raw")
    ap.add_argument("--out", default="/workspace/artifacts/builds/nationwide_data_20261201/out-data")  # not "out": that folder name is wiped on box refresh
    ap.add_argument("--acs-cache", default="/workspace/acs", help="optional dir of already-downloaded acsdt5y2024-*.dat; reused only if byte size equals the live file")
    ap.add_argument("--lodes-year", default="2024", help="LODES8 year; 2024 confirmed by Daniel Dec 1 2026 (t891u). A state whose file for this year is not published is NOT_SCORABLE; older years are never substituted.")
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    F = Fetcher(a.raw, a.acs_cache, a.offline)
    t0 = time.time()

    # ---- fetch
    acs_paths = {t: F.get(ACS_BASE + f"acsdt5y{ACS_YEAR}-{t}.dat", f"acs/acsdt5y{ACS_YEAR}-{t}.dat",
                          [os.path.join(a.acs_cache, f"acsdt5y{ACS_YEAR}-{t}.dat")] if a.acs_cache else []) for t in ACS_TABLES}
    hud_path = F.get(HUD_URL, "hud/Section8-FY26.xlsx")
    gzt = F.get(GAZ_TRACTS, "gaz/2024_Gaz_tracts_national.zip"); gzc = F.get(GAZ_COUNTIES, "gaz/2024_Gaz_counties_national.zip")
    Y = a.lodes_year; lodes = {}
    for fips, st in STATES.items():
        s = st.lower()
        w = F.get(f"{LODES_BASE}{s}/wac/{s}_wac_S000_JT00_{Y}.csv.gz", f"lodes/{s}_wac_S000_JT00_{Y}.csv.gz")
        r = F.get(f"{LODES_BASE}{s}/rac/{s}_rac_S000_JT00_{Y}.csv.gz", f"lodes/{s}_rac_S000_JT00_{Y}.csv.gz")
        x = F.get(f"{LODES_BASE}{s}/{s}_xwalk.csv.gz", f"lodes/{s}_xwalk.csv.gz") if s == "ct" else None
        v = F.get(f"{LODES_BASE}{s}/version.txt", f"lodes/{s}_version.txt") if (w or r) else None
        lodes[fips] = (w, r, x, v)
    print(f"fetch done {time.time()-t0:.0f}s", flush=True)

    # ---- load
    A = ACS()
    for t, p in acs_paths.items(): A.load(t, p); print("acs", t, flush=True)
    def gaz_rows(zp):
        z = zipfile.ZipFile(zp); n = [x for x in z.namelist() if x.endswith(".txt")][0]
        rd = csv.reader(io.TextIOWrapper(z.open(n), encoding="latin-1"), delimiter="\t")
        hdr = [h.strip() for h in next(rd)]
        return {r[hdr.index("GEOID")].strip(): {h: c.strip() for h, c in zip(hdr, r)} for r in rd}
    GT, GC = gaz_rows(gzt), gaz_rows(gzc)
    # LODES per state; tracts -> {jobs..., res...}
    L = {}; lodes_status = {}
    wcols = ["C000", "CE01", "CE02", "CE03"] + list(CNS); rcols = ["C000", "CE01"]
    for fips, (w, r, x, v) in lodes.items():
        xw = None
        if x:
            with gzip.open(x, "rt") as fh: xw = {row["tabblk2020"]: row["trct"] for row in csv.DictReader(fh)}
        W = lodes_agg(w, "w_geocode", wcols, xw) if w else None
        R = lodes_agg(r, "h_geocode", rcols, xw) if r else None
        ver = open(v).read().strip().replace("\n", " | ") if v else None
        lodes_status[fips] = {"wac": bool(W is not None), "rac": bool(R is not None), "version": ver}
        L[fips] = (W, R)
        print("lodes", STATES[fips], "wac" if W is not None else "NO-WAC", "rac" if R is not None else "NO-RAC", flush=True)

    # HUD FY26
    import openpyxl
    wb = openpyxl.load_workbook(hud_path, read_only=True, data_only=True); ws = wb.worksheets[0]
    it = ws.iter_rows(values_only=True); hh = [str(h) for h in next(it)]
    hud_rows = [dict(zip(hh, ["" if c is None else str(c) for c in row])) for row in it if row and row[0]]
    hud_by_cty = defaultdict(list)
    for h in hud_rows: hud_by_cty[h["fips"][:5]].append(h)

    # ---- derive
    tract_ids = sorted(g for g in A.d if len(g) == 11)
    county_ids = sorted(g for g in A.d if len(g) == 5)
    def lodes_tract(g):
        W, R = L.get(g[:2], (None, None))
        return W, R
    def lodes_reason(fips, kind):
        st = STATES.get(fips, fips)
        return f"LODES8_{kind}_{Y}_NOT_PUBLISHED_FOR_{st}"

    def v04_row(g, jobs, res, jobs_reason, res_reason):
        o = {'geoid': g, 'pop': A.E(g, 'b01003', 1), 'units': A.E(g, 'b25001', 1)}; nulls = {}
        if o['pop'] is None: nulls['pop'] = A.why(g, 'b01003', 1)
        if o['units'] is None: nulls['units'] = A.why(g, 'b25001', 1)
        for k, (n, d, s) in SPECS.items():
            o[k], o['cv_' + k], why = prop(A, g, n, d, s)
            if o[k] is None: nulls[k] = why
            elif o['cv_' + k] is None: nulls['cv_' + k] = why
        for k, var in DIRECT.items():
            t, n = var.split("_"); e, m = A.E(g, t.lower(), int(n)), A.M(g, t.lower(), int(n))
            o[k] = e; o['cv_' + k] = (m / 1.645 / e if (e and m is not None and e > 0) else None)
            if e is None: nulls[k] = A.why(g, t.lower(), int(n))
            elif o['cv_' + k] is None: nulls['cv_' + k] = "ACS_MOE_SPECIAL_VALUE(" + var + ")" if m is None else "CV_UNDEFINED"
        o['jobs'], o['res_workers'] = jobs, res
        if jobs is None: nulls['jobs'] = jobs_reason
        if res is None: nulls['res_workers'] = res_reason
        if jobs is not None and res: o['jobs_per_worker'] = jobs / res
        else:
            o['jobs_per_worker'] = None
            nulls['jobs_per_worker'] = jobs_reason if jobs is None else (res_reason if res is None else "ZERO_RESIDENT_WORKERS")
        emp, occ = A.E(g, 'b23025', 4), A.E(g, 'b25002', 2)
        o['workers_per_unit'] = (emp / occ) if (emp is not None and occ) else None
        if o['workers_per_unit'] is None: nulls['workers_per_unit'] = "ZERO_OCCUPIED_UNITS" if occ == 0 else "ACS_MISSING(B23025_004/B25002_002)"
        return o, nulls

    def forrester_rec(g, name, cty, land, lat, lon, wac, res, wac_reason, res_reason, hud):
        E = lambda t, n: A.E(g, t, n); nulls = {}
        def keep(field, val, t, n):
            if val is None: nulls[field] = A.why(g, t, n)
            return val
        def ratio(field, a_, b_):
            if a_ is None or b_ is None: nulls[field] = "ACS_MISSING_COMPONENT"; return None
            if not b_: nulls[field] = "ZERO_DENOMINATOR"; return None
            return a_ / b_
        pop = keep("population", E("b01003", 1), "b01003", 1)
        occ = E("c24010", 1)
        z = lambda *ns: None if any(E("c24010", i) is None for i in ns) else sum(E("c24010", i) for i in ns)
        mg, sv, so, nt, pr = z(3, 39), z(19, 55), z(27, 63), z(30, 66), z(34, 70)
        u = {"total": E("b25024", 1), "1_detached": E("b25024", 2), "1_attached": E("b25024", 3), "2_units": E("b25024", 4),
             "3_4_units": E("b25024", 5), "5_9_units": E("b25024", 6), "10_19": E("b25024", 7), "20_49": E("b25024", 8),
             "50_plus": E("b25024", 9), "mobile_home": E("b25024", 10)}
        if not u["total"]: nulls["units_in_structure"] = "ZERO_HOUSING_UNITS" if u["total"] == 0 else A.why(g, "b25024", 1)
        yb = E("b25034", 1)
        ybs = lambda ns: None if any(E("b25034", i) is None for i in ns) else sum(E("b25034", i) for i in ns)
        pre60, post00, pre70 = ybs((9, 10, 11)), ybs((2, 3, 4)), ybs((8, 9, 10, 11))
        clf, unemp = E("b23025", 3), E("b23025", 5)
        agg = E("b08013", 1); tw = E("b08301", 1); wfh = E("b08301", 21)
        comm = None if tw is None or wfh is None else tw - wfh
        acs = {"population": pop,
               "per_capita_income": keep("per_capita_income", E("b19301", 1), "b19301", 1),
               "median_household_income": keep("median_household_income", E("b19013", 1), "b19013", 1),
               "pct_mgmt_prof_occ": ratio("pct_mgmt_prof_occ", mg, occ), "pct_service_occ": ratio("pct_service_occ", sv, occ),
               "pct_sales_office_occ": ratio("pct_sales_office_occ", so, occ),
               "pct_blue_collar_occ": ratio("pct_blue_collar_occ", None if nt is None or pr is None else nt + pr, occ),
               "pct_production_transport_occ": ratio("pct_production_transport_occ", pr, occ),
               "units_in_structure": u if u["total"] else None,
               "vacancy_rate": ratio("vacancy_rate", E("b25002", 3), E("b25001", 1)),
               "unemployment_rate": ratio("unemployment_rate", unemp, clf),
               "poverty_rate": ratio("poverty_rate", E("b17001", 2), E("b17001", 1)),
               "median_gross_rent": keep("median_gross_rent", E("b25064", 1), "b25064", 1),
               "median_home_value": keep("median_home_value", E("b25077", 1), "b25077", 1),
               "pct_built_before_1960": ratio("pct_built_before_1960", pre60, yb), "pct_built_2000_or_later": ratio("pct_built_2000_or_later", post00, yb),
               "pct_built_before_1970": ratio("pct_built_before_1970", pre70, yb),
               "aggregate_commute_minutes": keep("aggregate_commute_minutes", agg, "b08013", 1),
               "mean_commute_minutes": ratio("mean_commute_minutes", agg, comm),
               "occ_total": occ, "occ_mgmt": mg, "occ_service": sv, "occ_sales_office": so, "occ_natres": nt, "occ_production": pr,
               "unemployed": unemp, "civ_labor_force": clf, "poverty_n": E("b17001", 2), "housing_units": E("b25001", 1),
               "occupied": E("b25002", 2), "owner_occ": E("b25003", 2), "renter_occ": E("b25003", 3),
               "value_brackets": [E("b25075", i) for i in range(1, 28)], "rent_brackets": [E("b25063", i) for i in range(1, 28)]}
        if wac is not None:
            cbp = {"employment_total": wac["C000"], "establishments_total": wac["C000"] if wac["C000"] else None,
                   "establishments_by_naics2": {v: wac[k] for k, v in CNS.items()}, "establishments_by_size_class": None,
                   "_note": f"LODES8 {Y} JOB counts by sector (stand-in for CBP establishment counts, same as the GA file); no firm-size data at tract level",
                   "jobs_le1250": wac["CE01"], "jobs_1251_3333": wac["CE02"], "jobs_gt3333": wac["CE03"]}
        else:
            cbp = None; nulls["cbp"] = wac_reason
        if res is None: nulls["res_workers_lodes"] = res_reason
        return {"geoid": g, "name": name, "county": cty, "land_sqmi": land, "lat": lat, "lon": lon, "acs": acs, "cbp": cbp,
                "res_workers_lodes": res, "hud_fy26": hud, "tax": {}, "crime": {}, "schools": {}, "budget": {},
                "_null_reasons": nulls}

    def hud_for_county(c5):
        rows = hud_by_cty.get(c5, [])
        areas = sorted({r["hud_area_code"] for r in rows})
        if not rows: return None, "HUD_FY26_NO_ROW_FOR_COUNTY_FIPS"
        if len(areas) > 1: return {"hud_area_codes": areas}, "COUNTY_SPANS_MULTIPLE_HUD_AREAS_TOWN_LEVEL(needs tract->county-subdivision crosswalk; not chosen)"
        r = rows[0]
        return {"hud_area_code": r["hud_area_code"], "hud_area_name": r["hud_area_name"], "median_family_income": int(float(r["median2026"])),
                "l50_4": int(float(r["l50_4"])), "l80_4": int(float(r["l80_4"])), "eli_4": int(float(r["ELI_4"]))}, None

    num = lambda s: float(s) if s not in ("", None) else None
    tstat_rows = []; v04_tract = []; cov = defaultdict(Counter); null_reason_counts = defaultdict(Counter)
    cty_jobs = defaultdict(lambda: [0, 0, False, False])
    fo = gz_text_writer(os.path.join(a.out, "tract_inputs_forrester.ndjson.gz"))
    for g in tract_ids:
        sf = g[:2]; st = STATES.get(sf, sf)
        W, R = lodes_tract(g)
        wac = (W.get(g) or Counter({c: 0 for c in wcols})) if W is not None else None   # absent tract in a published WAC file = 0 jobs (LODES lists only blocks with jobs)
        res = (R.get(g, Counter())["C000"]) if R is not None else None
        jr, rr = lodes_reason(sf, "WAC"), lodes_reason(sf, "RAC")
        o, nulls = v04_row(g, wac["C000"] if wac is not None else None, res, jr, rr)
        v04_tract.append([fmt(o.get(c), c) for c in V04_COLS])
        reasons = []
        if W is None: reasons.append(jr)
        if R is None: reasons.append(rr)
        if o['pop'] == 0: reasons.append("ZERO_POPULATION")
        status = "NOT_SCORABLE" if reasons else "INPUTS_PRESENT"
        hud, hud_why = hud_for_county(g[:5])
        if hud_why: nulls["hud_fy26"] = hud_why
        gz = GT.get(g, {})
        if not gz: nulls["gazetteer"] = "NOT_IN_2024_GAZETTEER"
        rec = forrester_rec(g, "Tract " + g[5:9] + "." + g[9:], g[2:5], num(gz.get("ALAND_SQMI")), num(gz.get("INTPTLAT")), num(gz.get("INTPTLONG")),
                            wac, res, jr, rr, hud if not hud_why else None)
        rec["_status"] = {"scorable": status, "not_scorable_reasons": reasons, "lodes_year": Y if (W is not None and R is not None) else None}
        fo.write(json.dumps(rec, separators=(",", ":")) + "\n")
        all_nulls = dict(nulls); all_nulls.update({"forrester." + k: v for k, v in rec["_null_reasons"].items()})
        tstat_rows.append([g, sf, st, g[:5], status, ";".join(reasons), "" if o['pop'] is None else int(o['pop']),
                           "1" if (o['pop'] is not None and o['pop'] < MIN_POP_V04) else "0",
                           Y if (W is not None and R is not None) else "", json.dumps(all_nulls, sort_keys=True, separators=(",", ":"))])
        c = cov[st]; c["tracts"] += 1; c["not_scorable"] += status == "NOT_SCORABLE"; c["pop_below_300"] += (o['pop'] or 0) < MIN_POP_V04
        c["rows_with_any_v04_null"] += any(o[k] is None for k in V04_COLS if not k.startswith("cv_"))
        for k, why in nulls.items():
            if k.startswith("cv_"): continue
            null_reason_counts[st][why.split("(")[0]] += 1
        cj = cty_jobs[g[:5]]
        if wac is not None: cj[0] += wac["C000"]; cj[2] = True
        if res is not None: cj[1] += res; cj[3] = True
    fo.close()

    # county rows
    v04_cty = []; cref = []
    fc = gz_text_writer(os.path.join(a.out, "county_inputs_forrester.ndjson.gz"))
    for g in county_ids:
        sf = g[:2]; st = STATES.get(sf, sf)
        W, R = L.get(sf, (None, None))
        cj = cty_jobs.get(g, [0, 0, False, False])
        jobs = cj[0] if W is not None else None; res = cj[1] if R is not None else None
        jr, rr = lodes_reason(sf, "WAC"), lodes_reason(sf, "RAC")
        o, nulls = v04_row(g, jobs, res, jr, rr)
        v04_cty.append([fmt(o.get(c), c) for c in V04_COLS])
        reasons = ([jr] if W is None else []) + ([rr] if R is None else [])
        hud, hud_why = hud_for_county(g)
        gz = GC.get(g, {})
        # county-level WAC sector sums from its own tracts only
        wac = None
        if W is not None:
            wac = Counter()
            for t, cnt in W.items():
                if t[:5] == g: wac.update(cnt)
            for k in wcols: wac.setdefault(k, 0)
        rec = forrester_rec(g, gz.get("NAME") or g, g[2:5], num(gz.get("ALAND_SQMI")), num(gz.get("INTPTLAT")), num(gz.get("INTPTLONG")),
                            wac, res, jr, rr, hud if not hud_why else None)
        rec["_status"] = {"scorable": "NOT_SCORABLE" if reasons else "INPUTS_PRESENT", "not_scorable_reasons": reasons}
        fc.write(json.dumps(rec, separators=(",", ":")) + "\n")
        cov[st]["counties"] += 1; cov[st]["counties_not_scorable"] += bool(reasons)
        cov[st]["counties_hud_single_area"] += hud_why is None
        cref.append([g, sf, st, gz.get("NAME", ""), "NOT_SCORABLE" if reasons else "INPUTS_PRESENT", ";".join(reasons),
                     Y if W is not None else "", Y if R is not None else "",
                     (hud or {}).get("hud_area_code", ""), (hud or {}).get("hud_area_name", ""), (hud or {}).get("median_family_income", ""),
                     (hud or {}).get("l50_4", ""), (hud or {}).get("l80_4", ""), hud_why or "",
                     ";".join((hud or {}).get("hud_area_codes", [])), json.dumps(nulls, sort_keys=True, separators=(",", ":"))])
    fc.close()

    def wcsv(name, header, rows):
        p = os.path.join(a.out, name)
        with gz_text_writer(p) if name.endswith(".gz") else open(p, "w", newline="") as f:
            w = csv.writer(f, lineterminator="\n"); w.writerow(header); w.writerows(rows)
    wcsv("tract_indicators_v04.csv.gz", V04_COLS, v04_tract)
    wcsv("county_indicators_v04.csv.gz", V04_COLS, v04_cty)
    wcsv("tract_status.csv.gz", ["geoid", "state_fips", "state", "county_geoid", "status", "not_scorable_reasons", "pop", "pop_below_v04_min_300", "lodes_year", "null_reasons_json"], tstat_rows)
    wcsv("county_reference.csv.gz", ["county_geoid", "state_fips", "state", "name", "status", "not_scorable_reasons", "lodes_wac_year", "lodes_rac_year",
                                     "hud_area_code", "hud_area_name", "hud_fy26_mfi", "hud_fy26_l50_4person", "hud_fy26_l80_4person", "hud_null_reason",
                                     "hud_area_codes_if_multiple", "v04_null_reasons_json"], cref)
    wcsv("hud_income_limits_fy26_areas.csv.gz", hh, [[r[h] for h in hh] for r in hud_rows])
    cov_cols = ["tracts", "not_scorable", "pop_below_300", "rows_with_any_v04_null", "counties", "counties_not_scorable", "counties_hud_single_area"]
    reason_keys = sorted({k for c in null_reason_counts.values() for k in c})
    with open(os.path.join(a.out, "coverage_by_state.csv"), "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(["state"] + cov_cols + ["lodes_wac", "lodes_rac"] + ["nulls:" + k for k in reason_keys])
        for fips, st in sorted(STATES.items(), key=lambda x: x[1]):
            ls = lodes_status.get(fips, {})
            w.writerow([st] + [cov[st][k] for k in cov_cols] + [Y if ls.get("wac") else "MISSING", Y if ls.get("rac") else "MISSING"] + [null_reason_counts[st][k] for k in reason_keys])
        tot = Counter(); [tot.update(cov[s]) for s in cov]
        rt = Counter(); [rt.update(null_reason_counts[s]) for s in null_reason_counts]
        w.writerow(["TOTAL"] + [tot[k] for k in cov_cols] + ["", ""] + [rt[k] for k in reason_keys])

    outputs = {}
    for n in sorted(os.listdir(a.out)):
        if n == "MANIFEST.json": continue
        p = os.path.join(a.out, n); rows = None
        if n.endswith(".gz"):
            with gzip.open(p, "rt") as fh: rows = sum(1 for _ in fh) - (0 if n.endswith(".ndjson.gz") else 1)
        elif n.endswith(".csv"): rows = sum(1 for _ in open(p)) - 1
        outputs[n] = {"bytes": os.path.getsize(p), "sha256": sha256_file(p), "rows": rows}
    manifest = {
        "built_at_utc": now_utc(), "builder": "scripts/data/nationwide/build_nationwide_inputs.py", "lodes_year": Y,
        "geography": {"tract_vintage": "2020 census tracts as tabulated in ACS 2020-2024 (Connecticut = 2022 planning-region GEOIDs 09110-09190)",
                      "county_vintage": "ACS 2020-2024 counties and county-equivalents: parishes (LA), independent cities (VA, MD Baltimore city, MO St. Louis city, NV Carson City), AK boroughs/census areas, CT planning regions, PR municipios",
                      "counts": {"tracts": len(tract_ids), "counties": len(county_ids)}},
        "vintage_notes": [f"LODES year {Y} used for every state where LEHD publishes it (Daniel, Dec 1 2026, t891u: LODES 2024). Where the {Y} file is not published (AK WAC, MI WAC, PR WAC+RAC) the geography is NOT_SCORABLE; no older year is substituted.",
                          f"ACS period 2020-2024 vs LODES {Y} jobs: LODES year equals the ACS end year; ACS values are 5-year averages, LODES is a single reference year (Q2 {Y} job counts).",
                          "LODES8 uses 2020 census blocks; tracts = first 11 digits of the block GEOID, except Connecticut, re-keyed with LODES ct_xwalk.csv.gz (trct, planning regions).",
                          "HUD FY2026 limits are effective 2026 program-year values; ACS/LODES describe 2020-2024 / 2024 conditions.",
                          "Gazetteer 2024 (land area, internal point) uses the same 2020 tract set as ACS 2020-2024."],
        "rules": ["keyed by FIPS/GEOID only", "missing stays null with a reason code", "no cross-geography substitution (no Cherokee, no neighbour, no state value)",
                  "no older LODES year substituted for a missing one", "NOT_SCORABLE geographies carry not_scorable_reasons"],
        "lodes_status_by_state": {STATES[k]: v for k, v in lodes_status.items()},
        "sources": {
            "ACS5": {"name": "US Census Bureau, American Community Survey 2020-2024 5-Year Estimates, table-based summary file", "vintage": "2020-2024", "tables": [t.upper() for t in ACS_TABLES], "base_url": ACS_BASE},
            "LODES8": {"name": "US Census Bureau LEHD Origin-Destination Employment Statistics, LODES8 WAC + RAC (S000, JT00)", "vintage": Y, "base_url": LODES_BASE,
                        "note": "OD files not needed (scorer uses tract jobs and resident workers only)"},
            "HUD_IL": {"name": "HUD FY2026 Section 8 Income Limits (median family income, 50%/80%/ELI limits by household size)", "vintage": "FY2026", "url": HUD_URL},
            "GAZ": {"name": "US Census Bureau 2024 Gazetteer files (tracts, counties)", "vintage": "2024", "urls": [GAZ_TRACTS, GAZ_COUNTIES]},
            "licence_note": "US federal data; not endorsed by the Census Bureau or HUD."},
        "raw_files": F.log, "outputs": outputs}
    json.dump(manifest, open(os.path.join(a.out, "MANIFEST.json"), "w"), indent=1, sort_keys=True)
    print(f"done {time.time()-t0:.0f}s tracts={len(tract_ids)} counties={len(county_ids)}")

if __name__ == "__main__":
    main()
