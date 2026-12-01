#!/usr/bin/env python3
"""curl spot-check of a deterministic sample of listed assessor URLs (non-GA; GA was checked in its own build).
Sample: every county whose FIPS sorts at positions 0, k, 2k... within each covered state (8 per state).
Records the HTTP status into the verification column ('curl <code> <date>') and writes a log CSV."""
import csv, subprocess, warnings
warnings.filterwarnings("ignore")
import csv, sys, pathlib, datetime
REPO = pathlib.Path(__file__).resolve().parents[3]
P = REPO / "server/services/projectScorer/data/us/us_assessor_links.csv"
log = pathlib.Path(sys.argv[1])
rows = list(csv.DictReader(open(P)))
fields = list(rows[0].keys())
today = "2026-12-01"
sample = []
for st in ["TX", "FL", "WA", "ID", "NE"]:
    xs = [r for r in rows if r["state"] == st and r["url"]]
    k = max(1, len(xs) // 8)
    sample += xs[::k][:8]
out = []
for r in sample:
    try:
        p = subprocess.run(["curl", "-sL", "-o", "/dev/null", "-w", "%{http_code} %{url_effective}", "-A", "Mozilla/5.0 (X11; Linux x86_64)", "--max-time", "25", r["url"]], capture_output=True, text=True, timeout=40)
        code, eff = (p.stdout.split(" ", 1) + [""])[:2]
    except Exception as e:
        code, eff = "000", str(e)
    ok = code.startswith("2")
    via = ""
    if r["url"].startswith("http://") and code == "500":
        # The box egress proxy answers every plain-http request with 500 (curl http://example.com -> 500),
        # so the listed http URL cannot be checked from here. Check the https form of the SAME host/path;
        # the stored URL is left exactly as listed.
        hs = "https://" + r["url"][7:]
        p2 = subprocess.run(["curl", "-sL", "-o", "/dev/null", "-w", "%{http_code} %{url_effective}", "-A", "Mozilla/5.0 (X11; Linux x86_64)", "--max-time", "25", hs], capture_output=True, text=True, timeout=40)
        c2, e2 = (p2.stdout.split(" ", 1) + [""])[:2]
        via = f"https-form {c2}"
        ok = c2.startswith("2")
        code, eff = f"http-unreachable-from-box;{via}", e2
    r["verification"] = f"curl {code} {today}" + (f" -> {eff}" if eff and eff.rstrip('/') != r['url'].rstrip('/') else "")
    out.append({"county_fips": r["county_fips"], "state": r["state"], "url": r["url"], "http_code": code, "final_url": eff, "verified": ok, "checked_at_utc": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")})
    print(r["county_fips"], code, r["url"])
with open(P, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(rows)
with open(log, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
