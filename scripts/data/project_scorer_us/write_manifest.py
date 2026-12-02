#!/usr/bin/env python3
"""Write server/services/projectScorer/data/us/MANIFEST.json from build_report.json.
Vintages, retrieval dates (UTC), source URLs, sha256s and expiries for every nationwide table."""
import json, sys, os, hashlib
rep = json.load(open(sys.argv[1]))
out = sys.argv[2]
def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()
files = {}
for root, _, fs in os.walk(os.path.dirname(out)):
    for f in fs:
        if f.endswith(".csv"):
            p = os.path.join(root, f)
            files[os.path.relpath(p, os.path.dirname(out))] = sha(p)
NAT = "data/nationwide-tract-inputs @ 03c9d7b954499a7d1680adfd03e34915febc10f3 (tables kept out of git; sha256 below)"
m = {
 "title": "Project scorer nationwide tables (feat/project-scorer-us)",
 "built_at": "2026-12-01",
 "builder": "scripts/data/project_scorer_us/build_us_scorer_tables.py",
 "label": "ANALOG data build. Educational. Proposed design, not live, not an offer.",
 "georgia_rule": "Georgia (state 13) keeps the pinned ga_*.json tables from feat/project-scorer-ga a9426dc for tracts, counties, HUD, BPS, tax and premium housing, so GA results do not move. QCEW is now the nationwide file for every county, including GA; Cherokee 13057 values equal the former pin.",
 "own_county_rule": "Every row is keyed by the project's own FIPS. No value is copied from another county or state (no Cherokee/Canton fill, no borrowed fixture). Missing stays empty with a reason and the scorer fails closed.",
 "scorer_sources": {
  "ACS5_US": {"label": "ACS 2020-2024 (nationwide)", "vintage": "2020-2024", "vintage_end": "2024-12-31", "expires_on": "2027-12-31",
              "expiry_rule": "vintage_end + 36 months (same as ACS5)", "source": "US Census Bureau ACS 5-year 2020-2024 table-based summary file via " + NAT,
              "url": "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/", "retrieved_at": "2026-11-22/2026-12-01", "file": "us/tracts/<ST>.csv, us/us_counties.csv"},
  "LODES_US": {"label": "LODES 2024 (nationwide)", "vintage": "2024", "vintage_end": "2024-12-31", "expires_on": "2027-12-31",
               "expiry_rule": "vintage_end + 36 months (Decision J / t891u: LODES 2024)", "source": "LEHD LODES8 release 8.5, data vintage 20261014_0725, WAC+RAC S000/JT00 via " + NAT,
               "url": "https://lehd.ces.census.gov/data/lodes/LODES8/", "retrieved_at": "2026-12-01", "file": "us/tracts/<ST>.csv",
               "gap": "AK WAC (latest 2016), MI WAC (latest 2021) and PR WAC+RAC are not published for 2024; those tracts are NOT_SCORABLE (LODES_NOT_PUBLISHED). No older year is substituted."},
  "BPS_US": {"label": "BPS 2025 (nationwide)", "vintage": "CY2025", "vintage_end": "2025-12-31", "expires_on": "2027-06-30", "expiry_rule": "vintage_end + 18 months",
             "source": "US Census Bureau Building Permits Survey county annual co2025a.txt (imputed totals, same columns as ga_bps_2025.json)", "url": "https://www2.census.gov/econ/bps/County/co2025a.txt",
             "retrieved_at": "2026-12-01T13:36:33Z", "last_modified": "Thu, 14 May 2026 13:45:24 GMT", "sha256": rep["input_sha256"]["raw/co2025a.txt"], "file": "us/us_counties.csv"},
  "HUD_MFI_US": {"label": "HUD FY2026 MFI (nationwide)", "vintage": "FY2026", "vintage_end": "2026-05-01", "expires_on": "2027-11-01", "expiry_rule": "vintage_end + 18 months (same as HUD_MFI)",
                 "source": "HUD FY2026 Section 8 income limits Section8-FY26.xlsx via " + NAT + "; New England town-level areas resolved per tract with LEHD LODES8 geography crosswalks (ct/me/ma/nh/ri_xwalk.csv.gz, ctycsub).",
                 "url": "https://www.huduser.gov/portal/datasets/il/il26/Section8-FY26.xlsx", "retrieved_at": "2026-12-01", "file": "us/us_counties.csv, us/tracts/<ST>.csv"},
  "ACS_TAX_US": {"label": "ACS 2020-2024 county tax rates (nationwide)", "vintage": "2020-2024", "vintage_end": "2024-12-31", "expires_on": "2027-12-31", "expiry_rule": "same as ACS5",
                 "source": "ACS 5-year 2020-2024 B25103_E001 / B25077_E001 official county medians (acsdt5y2024-b25103.dat, -b25077.dat)",
                 "url": "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/", "retrieved_at": "2026-12-01", "file": "us/us_counties.csv",
                 "decision": "Daniel t923u, 2026-12-01: keep the ACS effective property-tax rate (B25103 median taxes / B25077 median value). Not pending."},
  "QCEW": {"label": "QCEW CY2025", "vintage": "CY2025 annual (own_code 5, private)", "vintage_end": "2025-12-31", "expires_on": "2027-06-30",
           "expiry_rule": "Decision 5 option 3: vintage_end + 18 months = 2027-06-30",
           "source": "US BLS QCEW 2025 annual single file (2025.annual.singlefile.csv), county rows, own_code 5, NAICS 10/1024/31-33/44-45/445/493/54/621/722. Suppressed cells (disclosure_code N) are stored empty and fail closed.",
           "url": "https://data.bls.gov/cew/data/files/2025/csv/2025_annual_singlefile.zip", "retrieved_at": "2026-12-01T13:36:33Z", "last_modified": "Fri, 21 Aug 2026 13:12:50 GMT",
           "sha256": rep["input_sha256"]["raw/2025_annual_singlefile.zip"], "file": "us/us_qcew_county_own5.csv"},
  "QCEW_Q": {"label": "QCEW 2026 Q1 (reference only)", "vintage": "2026 Q1", "vintage_end": "2026-03-31", "expires_on": "2027-09-30", "expiry_rule": "vintage_end + 18 months",
             "source": "US BLS QCEW 2026 quarterly single file (2026.q1-q1.singlefile.csv). Latest quarter published as of 2026-12-01: the 2026 Q2 county API returned 404. Stored for reference; the score uses the annual 2025 pay.",
             "url": "https://data.bls.gov/cew/data/files/2026/csv/2026_qtrly_singlefile.zip", "retrieved_at": "2026-12-01T13:36:33Z", "last_modified": "Fri, 21 Aug 2026 15:36:22 GMT",
             "sha256": rep["input_sha256"]["raw/2026_qtrly_singlefile.zip"], "file": "us/us_qcew_county_own5.csv"},
  "CBP": {"label": "CBP 2023", "vintage": "2023 (employment: week of March 12, 2023)", "vintage_end": "2023-12-31", "expires_on": "2027-12-31",
          "expiry_rule": "JUDGMENT: vintage_end + 48 months. Census says 2023 is the most current CBP release and has no planned 2024 release date. Recheck N/residual/emp_nf logic before swapping vintages (SCB-20261201 section 7).",
          "source": "US Census Bureau County Business Patterns 2023 bulk files cbp23co.zip (county) and cbp23st.zip (state, lfo '-'), size classes n<5 ... n1000_4",
          "url": "https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip ; https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip",
          "retrieved_at": "2026-12-01T13:37:47Z (county); state copy from the Modeler's r2/cbp download 2026-12-01 ~8:38 AM ET, sha256 verified",
          "sha256": {"cbp23co.zip": rep["input_sha256"]["raw/cbp23co.zip"], "cbp23st.zip": rep["input_sha256"]["raw/cbp23st.zip"]}, "file": "us/us_cbp2023_size_classes.csv"},
 },
 "median_gross_rent": {"file": "us/us_county_median_gross_rent.csv", "builder": "scripts/data/project_scorer_us/build_median_rent.py",
  "source": "US Census Bureau ACS 5-year 2020-2024 B25064_E001/M001, county SUMLEVEL 050, acsdt5y2024-b25064.dat",
  "url": "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b25064.dat",
  "retrieved_at": "2026-12-01T14:05:01Z", "sha256": hashlib.sha256(open(os.path.join(os.path.dirname(sys.argv[1]), "raw/acsdt5y2024-b25064.dat"), "rb").read()).hexdigest(),
  "use": "Implausible-value floor basis (R3-2, 10% JUDGMENT) outside GA; GA keeps ga_county_median_rents.json (159/159 identical). 7 counties have no published estimate (06003, 06091, 48033, 48261, 48269, 48301, 48443): rent floors there fail closed. Sale floor uses the county B25077 median already in us_counties.csv. No HUD FMR file is committed for any state (same as GA), so the FMR branch is unused."},
 "assessor_links": {"file": "us/us_assessor_links.csv", "built_at": "2026-12-01",
  "builder": "scripts/data/project_scorer_us/build_assessor_links.py + spot_check_assessors.py",
  "sources": "Official state government directories only: GA DOR (pinned ga_assessor_urls.json), Texas Comptroller county directory (appraisal district website), Florida DOR Local Officials (PALink), Washington DOR, Idaho State Tax Commission, Nebraska DOR. Raw pages kept in evidence raw/assessor_sources/.",
  "rule": "URLs copied exactly from the state page (Outlook safelinks unwrapped to their url= target). Every other state is null with a note; no URL guessed. verification = 'listed' or the curl spot-check result. The box egress proxy returns 500 for any plain-http URL, so http URLs were checked in their https form and say so."},
 "commercial_cost": {"file": "us/us_commercial_cost.csv", "builder": "scripts/data/project_scorer_us/build_commercial_cost.py", "decision": "Daniel t928u, 2026-12-01",
  "source": "Rider Levett Bucknall, North America Quarterly Construction Cost Report Q3 2026, p.10 Indicative Construction Costs (USD/sf GFA, hard cost)",
  "url": "https://www.rlb.com/wp-content/uploads/sites/4/2026/09/Q3-2026-QCR.pdf", "retrieved_at": "2026-12-01T14:54:41Z",
  "sha256": "13884c218026a527cc98302cd6b42453a94931e07187888dc67e62551f332d00",
  "rule": "County containing the named RLB city only (18 cities, 22 counties). Everything else: COMMERCIAL_COST_NEEDED, no commercial capital component. No default/national/neighbor value."},
 "input_sha256": rep["input_sha256"],
 "file_sha256": dict(sorted(files.items())),
 "ga_parity": rep["ga_parity"],
 "hud_new_england_tracts": rep["hud_new_england_tracts"],
}
json.dump(m, open(out, "w"), indent=1)
print("ok", len(files))

# R3-5 (feat/project-scorer-ga f0e0098): every loaded data file is listed in sources_manifest.json
# input_checksums. Add the nationwide files (keys relative to the data dir: us/..., us/tracts/<ST>.csv).
# Runs after MANIFEST.json is written so its own hash is current.
data_dir = os.path.dirname(os.path.dirname(out))
sm_path = os.path.join(data_dir, "sources_manifest.json")
sm = json.load(open(sm_path))
sums = sm.setdefault("input_checksums", {})
for k in [k for k in sums if k.startswith("us/")]:
    del sums[k]
us_dir = os.path.dirname(out)
for root, _, fs in os.walk(us_dir):
    for f in sorted(fs):
        if f.endswith(".csv") or f == "MANIFEST.json":
            p = os.path.join(root, f)
            sums[os.path.relpath(p, data_dir)] = sha(p)
with open(sm_path, "w") as fh:
    json.dump(sm, fh, indent=2, ensure_ascii=False)
    fh.write("\n")
print("input_checksums us/ entries:", sum(1 for k in sums if k.startswith("us/")))
