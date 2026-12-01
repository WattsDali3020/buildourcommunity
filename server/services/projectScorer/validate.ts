import { Frac } from "./fraction.ts";
import {
  GA_STATE_FIPS,
  RANGE_LIMITS,
  SITE_ACTIONS,
  TOL_ACRES,
  USE_CLASSES,
} from "./params.ts";
import type { NotScorableReason, ProjectIntake, SourceCitation } from "./types.ts";

export class ValidationBatch {
  reasons: NotScorableReason[] = [];
  add(code: string, detail: string) {
    this.reasons.push({ code, detail });
  }
  ok() {
    return this.reasons.length === 0;
  }
}

function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00"));
}

function relativeDisagree(a: number, b: number, tol: Frac): boolean {
  if (b === 0) return a !== 0;
  return new Frac(Math.abs(a - b)).gt(tol.mul(Math.abs(b)));
}

function pickAcres(values: SourceCitation[], v: ValidationBatch): number | null {
  if (!values || values.length === 0) {
    v.add("MISSING_INPUT", "acres_reported is required (every source, with a citation)");
    return null;
  }
  for (const x of values) {
    if (!(typeof x.value === "number") || !(x.value > 0) || x.value > RANGE_LIMITS.acres) {
      v.add("RANGE", `acreage ${x.value} is out of range`);
    }
    if (!x.source || !String(x.source).trim()) {
      v.add("MISSING_INPUT", "each acreage figure must name its source");
    }
  }
  if (values.length === 1) return values[0].value;
  const primary = values.filter((x) => x.role === "primary");
  // pairwise tolerance vs a chosen official figure
  const chosen = primary.length === 1 ? primary[0] : null;
  const base = chosen ?? values[0];
  const conflict = values.some((x) => relativeDisagree(x.value, base.value, TOL_ACRES));
  if (conflict && primary.length !== 1) {
    v.add(
      "ACREAGE_CONFLICT",
      `acreage figures disagree by more than ${TOL_ACRES.toDec(2)} relative tolerance (${values
        .map((x) => `${x.value} [${x.source}]`)
        .join("; ")}). Cite one primary source or stop.`
    );
    return null;
  }
  if (conflict && primary.length === 1) return primary[0].value;
  if (primary.length > 1) {
    v.add("ACREAGE_CONFLICT", "more than one acreage source is marked primary");
    return null;
  }
  return (chosen ?? values[0]).value;
}

/**
 * Fail-closed intake validator. Collects every reason; does not guess or fill from another county or a fixture.
 */
export function validateIntake(raw: unknown): { intake?: ProjectIntake; reasons: NotScorableReason[] } {
  const v = new ValidationBatch();
  if (!raw || typeof raw !== "object") {
    return { reasons: [{ code: "MISSING_INPUT", detail: "intake body is required" }] };
  }
  const i = raw as Partial<ProjectIntake>;

  if (!i.as_of || !isIsoDate(i.as_of)) v.add("BAD_DATE", `as_of must be YYYY-MM-DD, got ${i.as_of!}`);

  if (!i.county_fips || !/^\d{5}$/.test(i.county_fips)) {
    v.add("MISSING_INPUT", "county_fips (5-digit Census state+county FIPS) is required; counties are looked up by FIPS, not name");
  } else if (!i.county_fips.startsWith(GA_STATE_FIPS)) {
    v.add(
      "GEOID_NOT_GEORGIA",
      `county_fips ${i.county_fips} is outside Georgia (must start with 13). Nationwide scoring is a separate pending decision. Name ${JSON.stringify(i.county_name ?? null)} was not used for lookup.`
    );
  }

  if (!i.tract_geoid || !/^\d{11}$/.test(i.tract_geoid)) {
    v.add("MISSING_INPUT", "tract_geoid must be an 11-digit Census tract GEOID");
  } else if (!i.tract_geoid.startsWith(GA_STATE_FIPS)) {
    v.add(
      "GEOID_NOT_GEORGIA",
      `tract_geoid ${i.tract_geoid} is outside Georgia (must start with 13). Nationwide scoring is a separate pending decision.`
    );
  } else if (i.county_fips && i.tract_geoid.slice(0, 5) !== i.county_fips) {
    v.add(
      "DISCREPANCY",
      `tract_geoid ${i.tract_geoid} is not in county_fips ${i.county_fips}`
    );
  }

  if (!i.site_action || !SITE_ACTIONS.includes(i.site_action)) {
    v.add("RANGE", `site_action must be one of ${SITE_ACTIONS.join(", ")}`);
  }
  if (!i.tenure || !["rent", "for_sale", "mixed"].includes(i.tenure)) {
    v.add("MISSING_INPUT", "tenure must be rent, for_sale, or mixed");
  }

  const units = i.units;
  if (!units || typeof units !== "object") {
    v.add("MISSING_INPUT", "units {UH,H,PH} is required");
  } else {
    for (const k of ["UH", "H", "PH"] as const) {
      const n = units[k];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > RANGE_LIMITS.units) {
        v.add("RANGE", `units.${k} must be a non-negative integer, got ${n}`);
      }
    }
  }
  const totalUnits = units ? (units.UH ?? 0) + (units.H ?? 0) + (units.PH ?? 0) : 0;
  if (totalUnits > 0 && !i.structure) {
    v.add("MISSING_INPUT", "structure (1unit or 5plus) is required when the project has housing units");
  }

  if (!Array.isArray(i.parcels) || i.parcels.length === 0) {
    v.add("MISSING_INPUT", "parcels[] is required and is built only from this intake (no fixture parcels)");
  } else {
    const tracts = new Set<string>();
    for (const p of i.parcels) {
      if (!p.parcel_id) v.add("MISSING_INPUT", "each parcel needs parcel_id");
      if (!(typeof p.acres === "number") || p.acres <= 0) v.add("RANGE", `parcel ${p.parcel_id} acres`);
      if (!p.tract_geoid) v.add("MISSING_INPUT", `parcel ${p.parcel_id} tract_geoid`);
      else tracts.add(p.tract_geoid);
    }
    if (tracts.size > 1) {
      v.add(
        "MULTI_TRACT",
        `parcels span ${Array.from(tracts).join(", ")}. Multi-tract sites are not scored until a split rule is approved. Do not silently assign one tract.`
      );
    }
    if (i.tract_geoid && Array.from(tracts).some((t) => t !== i.tract_geoid)) {
      v.add("DISCREPANCY", "a parcel tract_geoid differs from the project tract_geoid");
    }
  }

  pickAcres(i.acres_reported ?? [], v);

  const avStatus = i.assessed_value_status ?? (i.assessed_value == null ? "missing" : "known");
  if (avStatus === "missing" || i.assessed_value == null || i.assessed_value <= 0) {
    v.add("AV_MISSING", "official assessed value is missing or not positive; will not invent a placeholder");
  } else if (i.assessed_value > RANGE_LIMITS.value) {
    v.add("RANGE", "assessed_value above the typo ceiling");
  }

  if (i.jobs_status === "unknown") {
    v.add("JOBS_UNKNOWN", "jobs are marked unknown; will not guess");
  }
  const uses = i.uses ?? [];
  for (const u of uses) {
    if (!USE_CLASSES[u.use_class]) v.add("UNSUPPORTED_USE_CLASS", `${u.use_class}`);
    if (!(u.sqft > 0) || u.sqft > RANGE_LIMITS.sqft) v.add("RANGE", `use ${u.id} sqft`);
    if (typeof u.claimed_jobs !== "number" || u.claimed_jobs < 0) {
      v.add("MISSING_INPUT", `use ${u.id} claimed_jobs is required (or mark jobs_status=unknown to fail closed)`);
    }
  }

  // Existing homes (Decision 7). Never guess.
  if (!i.existing_homes || !i.existing_homes.status) {
    v.add("EXISTING_HOMES_UNKNOWN", "existing homes unknown (existing_homes.status is required: known, none, or unknown)");
  } else if (i.existing_homes.status === "unknown") {
    v.add("EXISTING_HOMES_UNKNOWN", "existing homes unknown");
  } else if (i.existing_homes.status === "known") {
    const eh = i.existing_homes;
    const reported = eh.counts_reported ?? [];
    if (reported.length > 1) {
      const primary = reported.filter((x) => x.role === "primary");
      const vals = reported.map((x) => x.value);
      const disagree = vals.some((x) => x !== vals[0]);
      if (disagree && primary.length !== 1) {
        v.add(
          "EXISTING_UNIT_CONFLICT",
          `existing unit counts disagree (${reported.map((x) => `${x.value} [${x.source}]`).join("; ")}). Cite one primary source or stop.`
        );
      }
    }
    const bands = eh.bands ?? [];
    if (bands.length === 0) {
      v.add("EXISTING_HOMES_UNKNOWN", "existing homes known but no occupancy / affordability bands were given; will not guess");
    } else {
      let sum = 0;
      for (const b of bands) {
        if (!Number.isInteger(b.count) || b.count < 0) v.add("RANGE", "existing_homes band count");
        if (b.occupancy !== "occupied" && b.occupancy !== "vacant") v.add("RANGE", "existing_homes occupancy must be occupied or vacant");
        sum += b.count;
      }
      const primaryCount =
        reported.find((x) => x.role === "primary")?.value ??
        (reported.length === 1 ? reported[0].value : sum);
      if (reported.length && primaryCount !== sum) {
        v.add("DISCREPANCY", `existing_homes bands sum to ${sum} but the cited count is ${primaryCount}`);
      }
    }
  }

  // Rent: require rents that cover the unit total so $0 cannot silently re-tier everything as UH.
  if (i.tenure === "rent" && totalUnits > 0) {
    const rents = i.rents ?? [];
    const nRent = rents.reduce((s, r) => s + (r.count || 0), 0);
    if (nRent !== totalUnits) {
      v.add("DISCREPANCY", `rent-roll counts (${nRent}) must equal units total (${totalUnits})`);
    }
  }

  // Decision 6: for-sale units need no rent roll, but each band needs an expected sale price.
  // Never guess a price. Mixed: rents plus sale_bands must cover the unit total.
  if ((i.tenure === "for_sale" || i.tenure === "mixed") && totalUnits > 0) {
    const cov = i.covenant_tiers ?? [];
    const nCov = cov.reduce((s, r) => s + (r.count || 0), 0);
    if (i.covenant_tiers && nCov !== totalUnits) {
      v.add("DISCREPANCY", `covenant tier counts (${nCov}) must equal units total (${totalUnits})`);
    }
    const bands = i.sale_bands ?? [];
    const nSale = bands.reduce((s, b) => s + (b.count || 0), 0);
    const nRent = (i.rents ?? []).reduce((s, r) => s + (r.count || 0), 0);
    if (i.tenure === "for_sale") {
      if (bands.length === 0 || nSale !== totalUnits) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      }
    } else {
      // mixed: sale_bands cover units not on the rent roll
      const uncovered = totalUnits - nRent;
      if (uncovered > 0 && (bands.length === 0 || nSale !== uncovered)) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      }
      if (nRent + nSale !== totalUnits && (bands.length > 0 || (i.rents ?? []).length > 0)) {
        if (nRent + nSale !== totalUnits) {
          v.add("DISCREPANCY", `rent-roll (${nRent}) plus sale-band counts (${nSale}) must equal units total (${totalUnits})`);
        }
      }
    }
    for (const b of bands) {
      if (!Number.isInteger(b.count) || b.count < 0) v.add("RANGE", "sale_bands count");
      if (typeof b.sale_price !== "number" || !(b.sale_price > 0) || b.sale_price > RANGE_LIMITS.value) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      }
    }
  }

  return { intake: v.ok() ? (i as ProjectIntake) : undefined, reasons: v.reasons };
}
