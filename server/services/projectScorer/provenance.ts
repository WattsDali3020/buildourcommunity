/**
 * Fact provenance (Daniel, Dec 1, 2026, 8:36 AM ET, via the Researcher).
 * Every provided project fact carries {value, source, date, source_type}.
 * Missing or empty pieces fail closed and name the field. Synthetic sources force ANALOG.
 */
export const PROVENANCE_FACTS = [
  "location",
  "use",
  "size",
  "price_rent",
  "assessed_value",
  "existing_homes_removed",
  "job_count",
] as const;
export type ProvenanceFact = (typeof PROVENANCE_FACTS)[number];

export const SOURCE_TYPES = [
  "assessor_record",
  "listing",
  "permit",
  "developer_disclosure",
  "government_dataset",
  "news",
  "synthetic",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type FactProvenance = {
  value: string | number | boolean | Record<string, unknown> | unknown[];
  source: string;
  /** ISO YYYY-MM-DD, not after the run date. */
  date: string;
  source_type: SourceType;
};

export type ProvenanceBlock = Partial<Record<ProvenanceFact, FactProvenance>>;

function strictIso(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isEmpty(v: unknown): boolean {
  if (v == null) return true;
  if (typeof v === "string") return v.trim().length === 0;
  if (typeof v === "number") return !Number.isFinite(v);
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

/** Which facts the intake provides, so which need provenance. */
export function requiredFacts(i: Record<string, any>): ProvenanceFact[] {
  const out: ProvenanceFact[] = ["location", "use", "size"];
  const u = i.units || {};
  const total = (u.UH ?? 0) + (u.H ?? 0) + (u.PH ?? 0);
  if (total > 0 || (Array.isArray(i.rents) && i.rents.length) || (Array.isArray(i.sale_bands) && i.sale_bands.length)) out.push("price_rent");
  if (i.assessed_value != null) out.push("assessed_value");
  const eh = i.existing_homes?.status;
  if (eh === "known" || eh === "none") out.push("existing_homes_removed");
  if (Array.isArray(i.uses) && i.uses.some((x: any) => x && x.claimed_jobs != null)) out.push("job_count");
  return out;
}

export function validateProvenance(i: Record<string, any>, now?: string): { code: string; detail: string }[] {
  const reasons: { code: string; detail: string }[] = [];
  const today = now ?? localToday();
  const block = i.provenance;
  const req = requiredFacts(i);
  if (block != null && (typeof block !== "object" || Array.isArray(block))) {
    return [{ code: "FACT_SOURCE_MISSING", detail: "provenance must be an object keyed by fact name" }];
  }
  for (const f of req) {
    const p = block?.[f];
    if (p == null || typeof p !== "object") {
      reasons.push({ code: "FACT_SOURCE_MISSING", detail: `provenance.${f} is required ({value, source, date, source_type})` });
      continue;
    }
    if (isEmpty(p.value)) reasons.push({ code: "FACT_SOURCE_MISSING", detail: `provenance.${f}.value is missing or empty` });
    if (isEmpty(p.source)) reasons.push({ code: "FACT_SOURCE_MISSING", detail: `provenance.${f}.source is missing or empty` });
    if (isEmpty(p.date)) reasons.push({ code: "FACT_SOURCE_MISSING", detail: `provenance.${f}.date is missing or empty` });
    else if (!strictIso(p.date)) reasons.push({ code: "FACT_DATE_INVALID", detail: `provenance.${f}.date must be an ISO calendar date YYYY-MM-DD, got ${JSON.stringify(p.date)}` });
    else if (p.date > today) reasons.push({ code: "FACT_DATE_INVALID", detail: `provenance.${f}.date ${p.date} is after the run date ${today}` });
    if (isEmpty(p.source_type)) reasons.push({ code: "FACT_SOURCE_MISSING", detail: `provenance.${f}.source_type is missing or empty` });
    else if (!(SOURCE_TYPES as readonly string[]).includes(p.source_type)) {
      reasons.push({ code: "FACT_SOURCE_TYPE_INVALID", detail: `provenance.${f}.source_type ${JSON.stringify(p.source_type)} is not one of ${SOURCE_TYPES.join(", ")}` });
    }
  }
  // Numeric cross-check where the fact has one intake number.
  const av = block?.assessed_value?.value;
  if (typeof av === "number" && typeof i.assessed_value === "number" && av !== i.assessed_value) {
    reasons.push({ code: "DISCREPANCY", detail: `provenance.assessed_value.value ${av} differs from assessed_value ${i.assessed_value}` });
  }
  if (block && typeof block === "object") {
    for (const k of Object.keys(block)) {
      if (!(PROVENANCE_FACTS as readonly string[]).includes(k)) {
        reasons.push({ code: "FACT_SOURCE_TYPE_INVALID", detail: `provenance.${k} is not a known fact (${PROVENANCE_FACTS.join(", ")})` });
      }
    }
  }
  return reasons;
}

export function hasSyntheticSource(raw: unknown): boolean {
  const b = (raw as any)?.provenance;
  if (!b || typeof b !== "object") return false;
  return Object.values(b).some((p: any) => p && p.source_type === "synthetic");
}

/** Echo of the provenance block (known facts only) for the output. */
export function echoProvenance(raw: unknown): ProvenanceBlock | null {
  const b = (raw as any)?.provenance;
  if (!b || typeof b !== "object") return null;
  const out: ProvenanceBlock = {};
  for (const f of PROVENANCE_FACTS) {
    const p = b[f];
    if (p && typeof p === "object") out[f] = { value: p.value, source: p.source, date: p.date, source_type: p.source_type };
  }
  return out;
}
