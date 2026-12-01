/**
 * Official run_id calendar date is always the America/New_York civil date
 * (Eastern Time), never the server's UTC date. A date-only string YYYY-MM-DD
 * is taken as that civil date and is not parsed through Date (UTC midnight
 * of 2026-12-02 is 2026-12-01 evening in Eastern Time). An ISO timestamp is
 * converted with Intl timeZone America/New_York.
 *
 * Example: 2026-12-02T03:30Z → 20261201 (22:30 on 2026-12-01, EST, UTC-5).
 */
export const RUN_ID_TIME_ZONE = "America/New_York";

function pad2(n: number | string): string {
  return String(n).padStart(2, "0");
}

/** YYYY-MM-DD of `d` in America/New_York. */
export function americaNewYorkIsoDate(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: RUN_ID_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (!y || !m || !day) {
    throw new Error("could not format America/New_York calendar date");
  }
  return `${y}-${pad2(m)}-${pad2(day)}`;
}

/**
 * YYYYMMDD stamp used in official run_id.
 * Date-only `YYYY-MM-DD` is that date. Timestamps use America/New_York.
 */
export function calendarStamp(now: string): string {
  const s = String(now).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s.replace(/-/g, "");
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`calendarStamp: cannot parse now=${JSON.stringify(now)} as a date or timestamp`);
  }
  return americaNewYorkIsoDate(d).replace(/-/g, "");
}
