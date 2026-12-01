/**
 * PMMS auto-update (Daniel t922u, 2026-12-01).
 *
 * Server-side only. Runs once at startup and then weekly, and ONLY when PROJECT_SCORER_ENABLED=1
 * (started from registerProjectScorerRoutes). With the default (flag unset) nothing is fetched.
 * Never runs on the request path.
 *
 * Source: Freddie Mac's official, no-key PMMS history CSV
 *   https://www.freddiemac.com/pmms/docs/PMMS_history.csv
 * (verified with curl 2026-12-01: HTTP 200 text/csv; header
 *  date,pmms30,pmms30p,pmms15,pmms15p,pmms51,pmms51p,pmms51m,pmms51spread; dates M/D/YYYY; values in percent).
 *
 * Validation before a value is accepted: the header matches, the newest row's date parses, is not in
 * the future, and is NEWER than the value in use, and the 30-year rate is plausible (1%..20%).
 * Stored with: source URL, as-of date, retrieved time (UTC), sha256 of the downloaded CSV,
 * expires_on = as-of + PMMS_EXPIRY_DAYS (14).
 * On any failure the last good value is kept unchanged and the failure is logged. No rate is ever
 * made up. Past expiry, scoring continues and every output that uses the rate is flagged
 * PMMS_DATA_OUTDATED with the as-of date (reference.ts freshnessFlags).
 *
 * Persistence: the last good value is written to var/pmms/last_good.json (or
 * PROJECT_SCORER_PMMS_DIR). That file store is NOT durable on Replit/redeploys; after a restart the
 * scorer falls back to the pinned seed data/pmms_rate.json and re-pulls at startup.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _setPmmsOverride, pmmsPin, type PmmsPin } from "./loadData.ts";

export const PMMS_CSV_URL = "https://www.freddiemac.com/pmms/docs/PMMS_history.csv";
export const PMMS_EXPIRY_DAYS = 14;
export const PMMS_REFRESH_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const PMMS_RATE_MIN_PCT = 1;
export const PMMS_RATE_MAX_PCT = 20;
const EXPECTED_HEADER = ["date", "pmms30"];
/** Auditor F2: the newest row must have at least this many cells (the live file's quoted rows have 8). */
export const PMMS_MIN_ROW_CELLS = 8;
/** Auditor F6, JUDGMENT: week-over-week change above this (percentage points) is flagged for review only. */
export const PMMS_JUMP_REVIEW_PP = 0.5;

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type PmmsRefreshResult =
  | { status: "updated"; pin: PmmsPin }
  | { status: "unchanged"; reason: string; pin: PmmsPin }
  | { status: "failed"; reason: string; pin: PmmsPin };

let testDir: string | null = null;
export function _setPmmsDir(dir: string | null): void {
  testDir = dir;
}
export function pmmsDir(): string {
  if (testDir) return testDir;
  if (process.env.PROJECT_SCORER_PMMS_DIR) return process.env.PROJECT_SCORER_PMMS_DIR;
  try {
    return join(dirname(fileURLToPath(import.meta.url)), "var", "pmms");
  } catch {
    return join(process.cwd(), "server/services/projectScorer/var/pmms");
  }
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function mdyToIso(s: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const [mo, da, yr] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(yr, mo - 1, da));
  if (d.getUTCFullYear() !== yr || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return null;
  return d.toISOString().slice(0, 10);
}

function splitCsvLine(line: string): string[] {
  return line.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1").trim());
}

/** Parse and validate the CSV. Returns the newest 30-year row or an error reason. */
export function parsePmmsCsv(
  text: string,
  nowUtc: Date
): { ok: true; rate_date: string; rate_pct: number; prev_rate_pct: number | null; review_flags: string[] } | { ok: false; reason: string } {
  // Auditor F2: a body cut off mid-download has no final newline; reject it (last good value is kept).
  if (!/\n$/.test(text)) return { ok: false, reason: "PMMS_TRUNCATED: body does not end with a newline" };
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return { ok: false, reason: "PMMS_SCHEMA_MISMATCH: fewer than 2 lines" };
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  if (header[0] !== EXPECTED_HEADER[0] || header[1] !== EXPECTED_HEADER[1]) {
    return { ok: false, reason: `PMMS_SCHEMA_MISMATCH: header starts ${JSON.stringify(header.slice(0, 2))}, expected ${JSON.stringify(EXPECTED_HEADER)}` };
  }
  let best: { rate_date: string; raw: string; cells: number } | null = null;
  let prev: { rate_date: string; raw: string } | null = null;
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    if (!cells[1]) continue;
    const iso = mdyToIso(cells[0]);
    if (!iso) return { ok: false, reason: `PMMS_SCHEMA_MISMATCH: unparseable date ${JSON.stringify(cells[0])}` };
    if (!best || iso > best.rate_date) {
      if (best) prev = best;
      best = { rate_date: iso, raw: cells[1], cells: cells.length };
    } else if (!prev || iso > prev.rate_date) prev = { rate_date: iso, raw: cells[1] };
  }
  if (!best) return { ok: false, reason: "PMMS_SCHEMA_MISMATCH: no 30-year rows" };
  if (best.cells < PMMS_MIN_ROW_CELLS) {
    return { ok: false, reason: `PMMS_ROW_INCOMPLETE: newest row ${best.rate_date} has ${best.cells} cells, need >= ${PMMS_MIN_ROW_CELLS}` };
  }
  const ratePct = Number(best.raw);
  if (!/^\d+(\.\d+)?$/.test(best.raw) || !Number.isFinite(ratePct)) return { ok: false, reason: `PMMS_RATE_INVALID: ${JSON.stringify(best.raw)}` };
  if (ratePct < PMMS_RATE_MIN_PCT || ratePct > PMMS_RATE_MAX_PCT) {
    return { ok: false, reason: `PMMS_RATE_IMPLAUSIBLE: ${ratePct}% outside ${PMMS_RATE_MIN_PCT}%..${PMMS_RATE_MAX_PCT}%` };
  }
  const tomorrow = new Date(nowUtc.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (best.rate_date > tomorrow) return { ok: false, reason: `PMMS_DATE_IN_FUTURE: ${best.rate_date}` };
  const prevPct = prev && /^\d+(\.\d+)?$/.test(prev.raw) ? Number(prev.raw) : null;
  const review_flags: string[] = [];
  if (prevPct !== null && Math.round(Math.abs(ratePct - prevPct) * 10000) > Math.round(PMMS_JUMP_REVIEW_PP * 10000)) review_flags.push("PMMS_RATE_JUMP_REVIEW");
  return { ok: true, rate_date: best.rate_date, rate_pct: ratePct, prev_rate_pct: prevPct, review_flags };
}

function persist(pin: PmmsPin): void {
  const dir = pmmsDir();
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `last_good.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(pin, null, 2));
  renameSync(tmp, join(dir, "last_good.json"));
}

/** Load a persisted last good value at startup if it is valid and newer than what is in use. */
export function loadPersistedPmms(): PmmsPin | null {
  const f = join(pmmsDir(), "last_good.json");
  if (!existsSync(f)) return null;
  try {
    const pin = JSON.parse(readFileSync(f, "utf8")) as PmmsPin;
    const ok =
      pin.origin === "live" &&
      typeof pin.rate === "number" &&
      pin.rate * 100 >= PMMS_RATE_MIN_PCT &&
      pin.rate * 100 <= PMMS_RATE_MAX_PCT &&
      /^\d{4}-\d{2}-\d{2}$/.test(pin.rate_date) &&
      /^\d{4}-\d{2}-\d{2}$/.test(pin.expires_on);
    if (!ok) {
      console.error("[project-scorer] PMMS persisted value rejected (schema); keeping current value");
      return null;
    }
    if (pin.rate_date > pmmsPin().rate_date) {
      _setPmmsOverride(pin);
      return pin;
    }
    return null;
  } catch (err) {
    console.error("[project-scorer] PMMS persisted value unreadable; keeping current value:", (err as Error).message);
    return null;
  }
}

/** One refresh attempt. Never throws; on failure the last good value stays in use unchanged. */
export async function refreshPmms(fetchImpl: FetchLike = fetch as unknown as FetchLike, now: Date = new Date()): Promise<PmmsRefreshResult> {
  const current = pmmsPin();
  let text: string;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const res = await fetchImpl(PMMS_CSV_URL, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const reason = `PMMS_FETCH_FAILED: ${(err as Error).message}`;
    console.error(`[project-scorer] ${reason}; keeping last good PMMS ${current.rate} as of ${current.rate_date}`);
    return { status: "failed", reason, pin: current };
  }
  const parsed = parsePmmsCsv(text, now);
  if (!parsed.ok) {
    console.error(`[project-scorer] ${parsed.reason}; keeping last good PMMS ${current.rate} as of ${current.rate_date}`);
    return { status: "failed", reason: parsed.reason, pin: current };
  }
  if (parsed.rate_date <= current.rate_date) {
    const reason = `PMMS_NOT_NEWER: newest ${parsed.rate_date} <= in use ${current.rate_date}`;
    console.log(`[project-scorer] ${reason}; no change`);
    return { status: "unchanged", reason, pin: current };
  }
  const expires_on = addDaysIso(parsed.rate_date, PMMS_EXPIRY_DAYS);
  const pin: PmmsPin = {
    series: "30-year Fixed-Rate Mortgage",
    // Percent -> fraction, rounded to the 4 decimals PMMS publishes (7.21 -> 0.0721).
    rate: Math.round(parsed.rate_pct * 100) / 10000,
    rate_date: parsed.rate_date,
    source: `Freddie Mac Primary Mortgage Market Survey (PMMS), ${PMMS_CSV_URL}`,
    source_url: PMMS_CSV_URL,
    retrieved_at: now.toISOString(),
    sha256: createHash("sha256").update(text).digest("hex"),
    expires_on,
    expiry_rule: `rate_date + ${PMMS_EXPIRY_DAYS} days (Daniel t922u). ${parsed.rate_date} + ${PMMS_EXPIRY_DAYS} days = ${expires_on}.`,
    origin: "live",
    ...(parsed.review_flags.length
      ? {
          review_flags: parsed.review_flags,
          review_note: `Week-over-week change ${parsed.prev_rate_pct}% -> ${parsed.rate_pct}% exceeds ${PMMS_JUMP_REVIEW_PP} pp (JUDGMENT threshold, Auditor F6). Flag only; value used.`,
        }
      : {}),
  };
  _setPmmsOverride(pin);
  try {
    persist(pin);
  } catch (err) {
    console.error("[project-scorer] PMMS value in use but not persisted (file store):", (err as Error).message);
  }
  if (parsed.review_flags.length) console.error(`[project-scorer] PMMS_RATE_JUMP_REVIEW: ${parsed.prev_rate_pct}% -> ${parsed.rate_pct}% (flag only)`);
  console.log(`[project-scorer] PMMS updated to ${parsed.rate_pct}% as of ${parsed.rate_date} (expires ${expires_on})`);
  return { status: "updated", pin };
}

let timer: ReturnType<typeof setInterval> | null = null;
/**
 * Startup pull plus weekly refresh. Callers must only invoke this when PROJECT_SCORER_ENABLED=1;
 * it also re-checks the flag so the default does nothing.
 */
export function startPmmsAutoUpdate(fetchImpl?: FetchLike): boolean {
  if (process.env.PROJECT_SCORER_ENABLED !== "1") return false;
  if (timer) return true;
  loadPersistedPmms();
  void refreshPmms(fetchImpl);
  timer = setInterval(() => void refreshPmms(fetchImpl), PMMS_REFRESH_INTERVAL_MS);
  timer.unref?.();
  return true;
}
export function stopPmmsAutoUpdate(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
