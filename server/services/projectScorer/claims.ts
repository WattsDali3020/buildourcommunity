/**
 * Mandatory claims check, run_id, and PROJECT/ANALOG label (Daniel, Dec 1, 2026, 7:56 AM ET, t896u).
 * Every figure in a scorer output must carry source, county, and estimate.
 * run_kind is an explicit intake field; it is never inferred.
 */
import { createHash, randomBytes } from "node:crypto";
import { FORMULA_VERSION } from "./params.ts";
import { loadScorerData } from "./loadData.ts";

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
  estimate_reason?: "judgment" | "county figure used" | "ACS estimate" | "computed" | "project-stated" | "national series";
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
 * Traceable and unique per run: input hash + manifest hash + code ref + calendar
 * stamp (from injectable `now`) + a per-call nonce. The first four parts replay
 * the inputs; the nonce makes two calls with the same intake distinct.
 */
export function buildRunId(rawIntake: unknown, now: string): { run_id: string; input_hash: string; manifest_hash: string; code_ref: string } {
  const input_hash = sha256(stable(rawIntake)).slice(0, 16);
  let manifest_hash = "manifest-unavailable";
  try {
    manifest_hash = sha256(stable(loadScorerData().manifest)).slice(0, 16);
  } catch {
    // manifest not loaded yet (should not happen on a normal run)
  }
  const code_ref = (process.env.PROJECT_SCORER_CODE_SHA || FORMULA_VERSION).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 24);
  const stamp = now.replace(/[^0-9]/g, "");
  const nonce = randomBytes(4).toString("hex");
  const run_id = `${input_hash}-${manifest_hash.slice(0, 8)}-${code_ref}-${stamp}-${nonce}`;
  return { run_id, input_hash, manifest_hash, code_ref };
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

export function indicatorClaim(field: string, value: string | number | null, county: string, used: string, reason?: string): ClaimedFigure {
  const lodes = field === "jobs" || field === "res_workers" || field === "jobs_per_worker" || field === "workers_per_unit";
  const dataset = lodes ? LODES : ACS;
  if (used === "county figure used") {
    return fig(`indicators.${field}`, value, `${dataset} (county aggregate / official county figure)`, county, true, "county figure used");
  }
  return fig(`indicators.${field}`, value, dataset, county, true, lodes ? undefined : "ACS estimate");
}
