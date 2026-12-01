/**
 * Mandatory claims check, run_id, and PROJECT/ANALOG label (Daniel, Dec 1, 2026, 7:56 AM ET, t896u).
 * Every figure in a scorer output must carry source, county, and estimate.
 * run_kind is an explicit intake field; it is never inferred.
 * run_id is <project_id>-<YYYYMMDD>-r<NN> (t910u); hashes stay in trace_id / run_trace.
 */
import { createHash, randomBytes } from "node:crypto";
import { FORMULA_VERSION } from "./params.ts";
import { loadScorerData } from "./loadData.ts";
import { calendarStamp } from "./calendar.ts";
import { allocateRunSeq, _resetPersistentRegistry, RunIdCollisionError } from "./runRegistry.ts";

export { calendarStamp } from "./calendar.ts";
export { RunIdCollisionError, RunRegistryNotDurableError } from "./runRegistry.ts";

export type RunKind = "PROJECT" | "ANALOG";

export type ClaimedFigure = {
  path: string;
  value: string | number | boolean | null;
  /** Dataset, table and vintage, or "project-stated: <named source>". */
  source: string;
  /** FIPS the figure belongs to, or "national" for a national series applied to the project. */
  county: string;
  /** true if the figure is an estimate (survey, model, or judgment). */
  estimate: boolean;
  estimate_reason?: "judgment" | "county figure used" | "ACS estimate" | "computed" | "project-stated" | "national series" | "CBP 2023 county" | "CBP 2023 state (state-level fallback, not county data)";
};

export type ClaimsCheck = "pass" | "fail";

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function stable(value: unknown): string {
  if (value == null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stable(obj[k])).join(",") + "}";
}

/**
 * Official run ID (t910u / t913u): <project_id>-<YYYYMMDD>-r<NN>.
 * Hashes and the per-call nonce live in separate fields (trace_id / run_trace), never in run_id.
 * The sequence is per (project_id, America/New_York calendar date), starting at r01,
 * and is persisted (Auditor R3-2) so a restart or a second instance cannot reuse it.
 */
export const RUN_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*-\d{8}-r\d{2,}$/;
export const PROJECT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PROJECT_ID_MAX = 80;
/** Reserved slug when intake.project_id is missing or not a slug; not a real project id. */
export const UNSPECIFIED_PROJECT_ID = "unspecified";

export function _resetRunCounters(): void {
  _resetPersistentRegistry();
}

export function isProjectIdSlug(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value) && value.length >= 2 && value.length <= PROJECT_ID_MAX;
}

/** A seq allocated before scoring (Postgres mode, async route path). Must match project_id and date. */
export type PreallocatedRun = { project_id: string; yyyymmdd: string; seq: number };

/** project_id the run_id will use for this raw intake (slug or "unspecified"). */
export function runProjectIdFor(rawIntake: unknown): string {
  const rawId = rawIntake && typeof rawIntake === "object" ? (rawIntake as { project_id?: unknown }).project_id : undefined;
  return isProjectIdSlug(rawId) ? rawId : UNSPECIFIED_PROJECT_ID;
}

export function buildOfficialRunId(projectId: string, now: string, pre?: PreallocatedRun): string {
  const yyyymmdd = calendarStamp(now);
  let n: number;
  if (pre) {
    if (pre.project_id !== projectId || pre.yyyymmdd !== yyyymmdd || !Number.isInteger(pre.seq) || pre.seq < 1) {
      throw new RunIdCollisionError(`preallocated run seq does not match ${projectId} on ${yyyymmdd}; failing closed`);
    }
    n = pre.seq;
  } else {
    n = allocateRunSeq(projectId, yyyymmdd);
  }
  return `${projectId}-${yyyymmdd}-r${String(n).padStart(2, "0")}`;
}

/** Trace fields only; never touches run_registry (Daniel S17: rejected intakes get no run number). */
export function buildRunTrace(rawIntake: unknown, now: string): { trace_id: string; input_hash: string; manifest_hash: string; code_ref: string; project_id: string } {
  const t = traceParts(rawIntake, now);
  return t;
}

function traceParts(rawIntake: unknown, now: string) {
  const input_hash = sha256(stable(rawIntake)).slice(0, 16);
  let manifest_hash = "manifest-unavailable";
  try {
    manifest_hash = sha256(stable(loadScorerData().manifest)).slice(0, 16);
  } catch {
    // manifest not loaded yet (should not happen on a normal run)
  }
  const code_ref = (process.env.PROJECT_SCORER_CODE_SHA || FORMULA_VERSION).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 24);
  const stamp = calendarStamp(now);
  const nonce = randomBytes(4).toString("hex");
  const trace_id = `${input_hash}-${manifest_hash.slice(0, 8)}-${code_ref}-${stamp}-${nonce}`;
  const project_id = runProjectIdFor(rawIntake);
  return { trace_id, input_hash, manifest_hash, code_ref, project_id };
}

export function buildRunId(rawIntake: unknown, now: string, pre?: PreallocatedRun): {
  run_id: string;
  trace_id: string;
  input_hash: string;
  manifest_hash: string;
  code_ref: string;
  project_id: string;
} {
  const t = traceParts(rawIntake, now);
  const run_id = buildOfficialRunId(t.project_id, now, pre);
  return { run_id, ...t };
}

export function requireRunKind(raw: unknown): { kind?: RunKind; reason?: { code: string; detail: string } } {
  const k = raw && typeof raw === "object" ? (raw as { run_kind?: unknown }).run_kind : undefined;
  if (k === "PROJECT" || k === "ANALOG") return { kind: k };
  return {
    reason: {
      code: "RUN_KIND_REQUIRED",
      detail: "run_kind must be an explicit 'PROJECT' or 'ANALOG' input; it is never inferred",
    },
  };
}

function isFigure(v: unknown): v is ClaimedFigure {
  return !!v && typeof v === "object" && typeof (v as ClaimedFigure).path === "string";
}

/** Fail if any listed figure is missing source, county, or estimate. */
export function claimsCheck(figures: ClaimedFigure[]): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const f of figures) {
    if (!isFigure(f)) {
      missing.push("(malformed figure)");
      continue;
    }
    if (!f.source || !String(f.source).trim()) missing.push(`${f.path}.source`);
    if (!f.county || !String(f.county).trim()) missing.push(`${f.path}.county`);
    if (typeof f.estimate !== "boolean") missing.push(`${f.path}.estimate`);
  }
  return { ok: missing.length === 0, missing };
}

export function fig(
  path: string,
  value: string | number | boolean | null | undefined,
  source: string,
  county: string,
  estimate: boolean,
  estimate_reason?: ClaimedFigure["estimate_reason"]
): ClaimedFigure {
  const out: ClaimedFigure = {
    path,
    value: value == null ? null : value,
    source,
    county,
    estimate,
  };
  if (estimate_reason) out.estimate_reason = estimate_reason;
  return out;
}

const ACS = "ACS 5-year 2020-2024, ga_tract_indicators.json";
const LODES = "LEHD LODES8 release 8.5, year 2024, data vintage 20261014_0725, ga_tract_indicators.json";
const ACS_US = "ACS 5-year 2020-2024, data/us/tracts (nationwide build data/nationwide-tract-inputs 03c9d7b)";
const LODES_US = "LEHD LODES8 release 8.5, year 2024, data vintage 20261014_0725, data/us/tracts (nationwide build 03c9d7b)";

export function indicatorClaim(field: string, value: string | number | null, county: string, used: string, reason?: string): ClaimedFigure {
  const lodes = field === "jobs" || field === "res_workers" || field === "jobs_per_worker" || field === "workers_per_unit";
  const ga = String(county).startsWith("13");
  const dataset = lodes ? (ga ? LODES : LODES_US) : ga ? ACS : ACS_US;
  if (used === "county figure used") {
    return fig(`indicators.${field}`, value, `${dataset} (county aggregate / official county figure)`, county, true, "county figure used");
  }
  return fig(`indicators.${field}`, value, dataset, county, true, lodes ? undefined : "ACS estimate");
}
