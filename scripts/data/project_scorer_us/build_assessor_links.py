#!/usr/bin/env python3
"""Nationwide county assessor-link table by 5-digit FIPS (feat/project-scorer-us).

Official state government directories only (pages saved under the evidence raw/assessor_sources/):
  GA  data/ga_assessor_urls.json (Georgia DOR Property Records Online; existing pinned table)
  TX  Texas Comptroller county directory, appraisal district "Website" per county page
  FL  Florida DOR Property Tax Local Officials (page's own county list, PALink field)
  WA  Washington DOR county assessor and treasurer websites
  ID  Idaho State Tax Commission, County Assessors and Treasurers table
  NE  Nebraska DOR County Assessors and Parcel Search
Every other county: url empty (null) with a note. URLs are copied exactly; none is guessed.
verification: 'listed' until spot_check_assessors.py records a curl status.
"""
import csv, json, re, sys, html, pathlib
RAW = pathlib.Path(sys.argv[1])
REPO = pathlib.Path(__file__).resolve().parents[3]
DATA = REPO / "server/services/projectScorer/data"
RET = "2026-12-01"

counties = list(csv.DictReader(open(DATA / "us/us_counties.csv")))
def norm(s):
    s = html.unescape(s).lower().strip()
    s = re.sub(r"^saint ", "st. ", s)
    s = re.sub(r"^st ", "st. ", s)
    s = re.sub(r"\s+(county|parish|borough|census area|city and borough|municipality)$", "", s.strip())
    return re.sub(r"[^a-z.]", "", s)
by_state = {}
for c in counties:
    by_state.setdefault(c["state"], {})[norm(c["name"])] = c["geoid"]

rows = {c["geoid"]: {"county_fips": c["geoid"], "state": c["state"], "county_name": c["name"], "url": "", "source": "", "note": "", "verification": ""} for c in counties}
unmatched = []
def put(st, name, url, source):
    f = by_state.get(st, {}).get(norm(name))
    if not f:
        unmatched.append((st, name)); return
    url = html.unescape(url.strip())
    note = ""
    m = re.match(r"https://[a-z0-9]+\.safelinks\.protection\.outlook\.com/\?url=([^&]+)", url)
    if m:
        import urllib.parse
        url = urllib.parse.unquote(m.group(1))
        note = "target URL unwrapped from an Outlook safelinks wrapper on the state page (url= parameter, copied exactly)"
    if url and not re.match(r"https?://", url):
        url = "http://" + url
    r = rows[f]
    r.update(url=url, source=source, verification="listed" if url else "", note=note if url else "listed by the state directory without a website")

# GA
ga = json.load(open(DATA / "ga_assessor_urls.json"))
for f, v in ga["counties"].items():
    r = rows.get(f)
    if not r: continue
    r.update(url=v.get("url") or "", source=v.get("source", ""), verification=v.get("verification") or "", note=v.get("note", "") if not v.get("url") else "")
# FL
for it in json.load(open(RAW / "fl_counties.json"))["value"]:
    put("FL", it["Title"], it.get("PALink") or "", f"Florida Department of Revenue, Property Tax - Local Officials, https://floridarevenue.com/property/Pages/LocalOfficials.aspx (county list PALink), retrieved {RET}")
# WA
w = open(RAW / "wa.html").read()
for name, url in re.findall(r"<td>\s*([A-Z][A-Z .']+?)\s*</td>\s*<td>\s*<a href=\"([^\"]+)\"[^>]*>\s*Assessor", w):
    put("WA", name.title(), url, f"Washington Department of Revenue, County assessor and treasurer websites, https://dor.wa.gov/taxes-rates/property-tax/county-assessor-and-treasurer-websites, retrieved {RET}")
# ID
d = open(RAW / "id.html").read()
for name, url in re.findall(r'<td class="column-1">([^<]+)</td><td class="column-2"><a[^>]*href="([^"]+)"', d):
    put("ID", name, url, f"Idaho State Tax Commission, Contacting Property Tax (County Assessors and Treasurers), https://tax.idaho.gov/contact-us/contact-property-tax/, retrieved {RET}")
# NE
n = open(RAW / "ne.html").read()
for m in re.finditer(r'<h2 class="card-header">(.+?) County Assessor</h2>\s*<div class="card-body">(.*?)<hr>', n, re.S):
    links = re.findall(r'href="(https?://[^"]+)"', m.group(2))
    links = [l for l in links if not l.startswith("mailto")]
    put("NE", m.group(1), links[0] if links else "", f"Nebraska Department of Revenue, County Assessors and Parcel Search, https://revenue.nebraska.gov/PAD/county-assessors-and-parcel-search, retrieved {RET}")
# TX
import tarfile, io
with tarfile.open(RAW / "tx_county_directory_pages.tar.gz") as tf:
    for mem in tf.getmembers():
        if not mem.isfile(): continue
        t = tf.extractfile(mem).read().decode("utf-8", "replace")
        h1 = re.search(r"<h1>\s*(.+?)\s+\d{3}\s*</h1>", t)
        a = t.find("Appraisal District </h3>") if "Appraisal District </h3>" in t else t.find("Appraisal District")
        b = t.find("Tax Assessor/Collector", a)
        seg = t[a:b] if a > 0 else ""
        wm = re.search(r"<strong>Website:</strong>\s*<a href=\"([^\"]+)\"", seg)
        if h1:
            put("TX", h1.group(1), wm.group(1) if wm else "", f"Texas Comptroller of Public Accounts, Property Tax county directory, https://comptroller.texas.gov/taxes/property-tax/county-directory/{mem.name.split('/')[-1][:-5]} (Appraisal District website), retrieved {RET}")
covered = {"GA", "TX", "FL", "WA", "ID", "NE"}
for r in rows.values():
    if r["state"] not in covered:
        r["note"] = "No official state directory parsed in this build (2026-12-01); left null, no URL guessed."
    elif not r["url"] and not r["note"]:
        r["note"] = "Not found in the official state directory; left null."
out = DATA / "us/us_assessor_links.csv"
with open(out, "w", newline="") as f:
    w2 = csv.DictWriter(f, fieldnames=["county_fips", "state", "county_name", "url", "source", "note", "verification"], lineterminator="\n")
    w2.writeheader()
    for k in sorted(rows): w2.writerow(rows[k])
print("unmatched", unmatched)
from collections import Counter
print(Counter((r["state"], bool(r["url"])) for r in rows.values() if r["state"] in covered))
