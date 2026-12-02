/**
 * Optional manual PMMS seed refresh (Decision A / t892u). The server auto-update is pmmsLive.ts (Daniel t922u).
 * Pulls the public Freddie Mac / FRED MORTGAGE30US series and writes data/pmms_rate.json.
 * This script is the only network path. The scorer request path never fetches live rates.
 *
 * Usage: npx tsx server/services/projectScorer/scripts/refresh_pmms.ts
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=MORTGAGE30US";

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

async function main() {
  const res = await fetch(FRED_CSV, { headers: { "user-agent": "BOC-project-scorer-pmms-refresh" } });
  if (!res.ok) throw new Error(`FRED fetch failed: ${res.status}`);
  const text = await res.text();
  const rows = text
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((ln) => ln.split(","))
    .filter((c) => c.length >= 2 && c[1] && c[1] !== ".");
  if (!rows.length) throw new Error("FRED CSV had no rate rows");
  const [date, value] = rows[rows.length - 1];
  const rate = Number(value) / 100; // FRED is in percent (e.g. 7.21)
  if (!Number.isFinite(rate) || rate <= 0 || rate > 0.3) throw new Error(`implausible rate ${value}`);
  const today = new Date();
  const retrieved = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const pin = {
    series: "30-year Fixed-Rate Mortgage",
    rate,
    rate_date: date,
    source: "Freddie Mac Primary Mortgage Market Survey (PMMS) via FRED MORTGAGE30US, https://www.freddiemac.com/pmms and https://fred.stlouisfed.org/series/MORTGAGE30US",
    retrieved_at: retrieved,
    expires_on: addDays(date, 10),
    expiry_rule: "rate_date + 10 days (Decision A / t892u). The request path does not fetch this series.",
  };
  const out = join(dirname(fileURLToPath(import.meta.url)), "../data/pmms_rate.json");
  writeFileSync(out, JSON.stringify(pin, null, 2) + "\n");
  console.log("wrote", out, pin);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
