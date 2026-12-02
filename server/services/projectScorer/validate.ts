import { Frac } from "./fraction.ts";
import {
  ASSESSED_VALUE_MAX,
  ASSESSED_VALUE_MIN,
  AS_OF_MIN,
  HUD_MFI_MAX,
  HUD_MFI_MIN,
  JOB_COUNT_PLAUSIBILITY,
  RANGE_LIMITS,
  RENT_MAX,
  SITE_ACTIONS,
  TOL_ACREAGE_RELATIVE,
  TOL_ACRES,
  TOL_SHARE,
  isOutOfScopeUseClass,
  outOfScopeMessage,
  resolveUseClass,
  useClassSpec,
} from "./params.ts";
import type { NotScorableReason, ProjectIntake, SourceCitation } from "./types.ts";
import { countyRow, hudForProject } from "./loadData.ts";
import { validateProvenance } from "./provenance.ts";
import { isProjectIdSlug } from "./claims.ts";
import { floorThreshold, isBelowValueFloor, rentValueFloor, saleValueFloor } from "./valueFloor.ts";

export class ValidationBatch {
  reasons: NotScorableReason[] = [];
  add(code: string, detail: string) {
    this.reasons.push({ code, detail });
  }
  ok() {
    return this.reasons.length === 0;
  }
}

/** Strict calendar YYYY-MM-DD. Rejects 2026-02-31; does not use Date.parse rollover. */
export function isStrictIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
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
    if (!isFiniteNumber(x.value) || !(x.value > 0) || x.value > RANGE_LIMITS.acres) {
      v.add("RANGE", `acreage ${String(x.value)} is out of range`);
    }
    if (!x.source || !String(x.source).trim()) {
      v.add("MISSING_INPUT", "each acreage figure must name its source");
    }
  }
  if (values.length === 1) return isFiniteNumber(values[0].value) ? values[0].value : null;
  const primary = values.filter((x) => x.role === "primary");
  const chosen = primary.length === 1 ? primary[0] : null;
  const base = chosen ?? values[0];
  if (!isFiniteNumber(base.value)) return null;
  const conflict = values.some((x) => isFiniteNumber(x.value) && relativeDisagree(x.value, base.value, TOL_ACREAGE_RELATIVE));
  if (conflict && primary.length !== 1) {
    v.add(
      "ACREAGE_CONFLICT",
      `acreage figures disagree by more than ${TOL_ACREAGE_RELATIVE.toDec(2)} relative tolerance (${values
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

function parseShareList(
  i: Partial<ProjectIntake>,
  v: ValidationBatch
): { geoid: string; share: number }[] | null {
  if (!i.tracts || !Array.isArray(i.tracts) || i.tracts.length === 0) return null;
  const rows: { geoid: string; share: number }[] = [];
  let sum = 0;
  for (const t of i.tracts) {
    if (!t || typeof t.geoid !== "string" || !/^\d{11}$/.test(t.geoid)) {
      v.add("MISSING_INPUT", "each tracts[] entry needs an 11-digit geoid");
      continue;
    }
    if (typeof i.county_fips === "string" && t.geoid.slice(0, 2) !== i.county_fips.slice(0, 2)) {
      v.add("DISCREPANCY", `secondary tract ${t.geoid} is in a different state from county_fips ${i.county_fips}`);
    }
    if (!isFiniteNumber(t.share) || t.share < 0 || t.share > 1) {
      v.add("RANGE", `tract share for ${t.geoid} must be a number in [0, 1]`);
      continue;
    }
    rows.push({ geoid: t.geoid, share: t.share });
    sum += t.share;
  }
  if (rows.length && new Frac(String(Math.abs(sum - 1))).gt(TOL_SHARE)) {
    v.add("INVALID_INPUT", `tract shares sum to ${sum}, must sum to about 1 (tolerance ${TOL_SHARE.toDec(3)})`);
  }
  return rows;
}

/** Largest share wins; lexicographically smallest GEOID breaks a tie. */
export function chooseMainTract(shares: { geoid: string; share: number }[]): { geoid: string; share: number } {
  const sorted = [...shares].sort((a, b) => {
    if (b.share !== a.share) return b.share - a.share;
    return a.geoid < b.geoid ? -1 : a.geoid > b.geoid ? 1 : 0;
  });
  return sorted[0];
}

export function tractDisclosure(shares: { geoid: string; share: number }[], main: string): string {
  const others = shares
    .filter((s) => s.geoid !== main)
    .sort((a, b) => a.geoid.localeCompare(b.geoid))
    .map((s) => `${s.geoid} (${s.share})`);
  const otherText = others.length ? others.join(", ") : "none";
  return `main tract used: ${main}, other tracts: ${otherText}`;
}

/**
 * Fail-closed intake validator. Collects every reason; does not guess or fill from another county or a fixture.
 */
export function validateIntake(raw: unknown, now?: string): { intake?: ProjectIntake; reasons: NotScorableReason[]; usedImplausibleFloor: boolean } {
  let usedImplausibleFloor = false;
  const v = new ValidationBatch();
  if (!raw || typeof raw !== "object") {
    return { reasons: [{ code: "MISSING_INPUT", detail: "intake body is required" }], usedImplausibleFloor: false };
  }
  const i = raw as Partial<ProjectIntake> & Record<string, unknown>;

  if (i.run_kind !== "PROJECT" && i.run_kind !== "ANALOG") {
    v.add("RUN_KIND_REQUIRED", "run_kind must be an explicit 'PROJECT' or 'ANALOG' input; it is never inferred");
  }
  if (!isProjectIdSlug(i.project_id)) {
    v.add(
      "PROJECT_ID_REQUIRED",
      "project_id must be an explicit slug (lowercase letters, digits, hyphens; 2–80 characters), e.g. angier-ave; it is never inferred"
    );
  }

  if (!isStrictIsoDate(i.as_of)) {
    v.add("BAD_DATE", `as_of must be a valid calendar YYYY-MM-DD, got ${String(i.as_of)}`);
  } else {
    if (i.as_of < AS_OF_MIN) {
      v.add("BAD_DATE", `as_of ${i.as_of} is before the pinned data vintage start ${AS_OF_MIN}`);
    }
    // Upper bound vs server/injected "now" is applied in scoreProject (needs the now option).
  }

  if (typeof i.county_fips !== "string" || !/^\d{5}$/.test(i.county_fips)) {
    v.add(
      "MISSING_INPUT",
      "county_fips (5-digit Census state+county FIPS string) is required; counties are looked up by FIPS, not name. A numeric FIPS is not accepted."
    );
  } else if (!countyRow(i.county_fips)) {
    v.add(
      "COUNTY_NOT_IN_TABLE",
      `county_fips ${i.county_fips} is not a 2020-2024 ACS county or county-equivalent in the nationwide table. Name ${JSON.stringify(i.county_name ?? null)} was not used for lookup; no other county was substituted.`
    );
  }

  const shareList = parseShareList(i, v);

  if (i.tract_geoid != null && typeof i.tract_geoid !== "string") {
    v.add("MISSING_INPUT", "tract_geoid must be an 11-digit Census tract GEOID string");
  } else if (!i.tract_geoid || !/^\d{11}$/.test(i.tract_geoid)) {
    if (!shareList || shareList.length === 0) {
      v.add("MISSING_INPUT", "tract_geoid must be an 11-digit Census tract GEOID");
    }
  } else if (typeof i.county_fips === "string" && i.tract_geoid.slice(0, 5) !== i.county_fips) {
    v.add("DISCREPANCY", `tract_geoid ${i.tract_geoid} is not in county_fips ${i.county_fips}`);
  }

  if (!i.site_action || !SITE_ACTIONS.includes(i.site_action as string)) {
    v.add("RANGE", `site_action must be one of ${SITE_ACTIONS.join(", ")}`);
  }
  if (!i.tenure || !["rent", "for_sale", "mixed"].includes(i.tenure as string)) {
    v.add("MISSING_INPUT", "tenure must be rent, for_sale, or mixed");
  }

  const units = i.units;
  if (!units || typeof units !== "object") {
    v.add("MISSING_INPUT", "units {UH,H,PH} is required");
  } else {
    for (const k of ["UH", "H", "PH"] as const) {
      const n = (units as any)[k];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > RANGE_LIMITS.units) {
        v.add("RANGE", `units.${k} must be a non-negative integer, got ${n}`);
      }
    }
  }
  const totalUnits = units ? ((units as any).UH ?? 0) + ((units as any).H ?? 0) + ((units as any).PH ?? 0) : 0;
  if (totalUnits > 0 && !i.structure) {
    v.add("MISSING_INPUT", "structure (1unit or 5plus) is required when the project has housing units");
  }

  const uses = Array.isArray(i.uses) ? i.uses : [];
  if (totalUnits === 0 && uses.length === 0) {
    v.add("EMPTY_PROGRAM", "not scorable: the program has 0 units and no uses");
  }

  if (!Array.isArray(i.parcels) || i.parcels.length === 0) {
    v.add("MISSING_INPUT", "parcels[] is required and is built only from this intake (no fixture parcels)");
  } else {
    const tracts = new Set<string>();
    let parcelAcres = 0;
    for (const p of i.parcels) {
      if (!p.parcel_id) v.add("MISSING_INPUT", "each parcel needs parcel_id");
      if (!isFiniteNumber(p.acres) || p.acres <= 0) v.add("RANGE", `parcel ${p.parcel_id} acres`);
      else parcelAcres += p.acres;
      if (!p.tract_geoid) v.add("MISSING_INPUT", `parcel ${p.parcel_id} tract_geoid`);
      else {
        if (typeof p.tract_geoid !== "string" || !/^\d{11}$/.test(p.tract_geoid)) {
          v.add("MISSING_INPUT", `parcel ${p.parcel_id} tract_geoid must be an 11-digit string`);
        } else if (typeof i.county_fips === "string" && p.tract_geoid.slice(0, 2) !== i.county_fips.slice(0, 2)) {
          v.add("DISCREPANCY", `parcel ${p.parcel_id} tract ${p.tract_geoid} is in a different state from county_fips ${i.county_fips}`);
        } else {
          tracts.add(p.tract_geoid);
        }
      }
    }
    if (tracts.size > 1) {
      if (shareList && shareList.length >= 2) {
        for (const g of Array.from(tracts)) {
          if (!shareList.some((s) => s.geoid === g)) {
            v.add("DISCREPANCY", `parcel tract ${g} is not in the tracts[] share list`);
          }
        }
        const main = chooseMainTract(shareList);
        // Stash the chosen main tract on the intake so score/buildRecord can use it.
        if (!i.tract_geoid) {
          (i as any).tract_geoid = main.geoid;
        } else if (i.tract_geoid !== main.geoid) {
          // Intake may pre-declare the main tract; it must match the rule.
          v.add(
            "DISCREPANCY",
            `tract_geoid ${i.tract_geoid} is not the largest-share tract ${main.geoid} (ties break to the lexicographically smallest GEOID)`
          );
        }
        if (typeof i.county_fips === "string" && main.geoid.slice(0, 5) !== i.county_fips) {
          v.add("DISCREPANCY", `main tract ${main.geoid} is not in county_fips ${i.county_fips}`);
        }
        (i as any)._tract_disclosure = tractDisclosure(shareList, main.geoid);
        (i as any)._main_tract = main.geoid;
      } else {
        v.add(
          "MULTI_TRACT",
          `parcels span ${Array.from(tracts).sort().join(", ")}. Provide tracts[] shares summing to about 1 to score the largest-share tract (Decision T). Do not silently assign one tract.`
        );
      }
    }
    if (i.tract_geoid && tracts.size === 1 && Array.from(tracts).some((t) => t !== i.tract_geoid)) {
      v.add("DISCREPANCY", "a parcel tract_geoid differs from the project tract_geoid");
    }

    const chosenAcres = pickAcres((i.acres_reported as SourceCitation[]) ?? [], v);
    if (chosenAcres != null && Math.abs(parcelAcres - chosenAcres) > Number(TOL_ACRES.toDec(8))) {
      v.add(
        "ACREAGE_CONFLICT",
        `parcel acres sum to ${parcelAcres} but the chosen acreage is ${chosenAcres} (absolute tolerance TOL_ACRES=${TOL_ACRES.toDec(2)} acres)`
      );
    }
  }

  if (!Array.isArray(i.parcels) || i.parcels.length === 0) {
    pickAcres((i.acres_reported as SourceCitation[]) ?? [], v);
  }

  const avStatus = i.assessed_value_status ?? (i.assessed_value == null ? "missing" : "known");
  if (avStatus === "missing" || i.assessed_value == null) {
    v.add("AV_MISSING", "assessed value needed");
  } else if (!isFiniteNumber(i.assessed_value)) {
    v.add("INVALID_INPUT", "assessed_value must be a finite number");
  } else if (i.assessed_value < ASSESSED_VALUE_MIN || i.assessed_value > ASSESSED_VALUE_MAX) {
    v.add(
      "RANGE",
      `assessed_value ${i.assessed_value} is outside the accepted range [${ASSESSED_VALUE_MIN}, ${ASSESSED_VALUE_MAX}] (floor and typo ceiling are JUDGMENT)`
    );
  } else if (!i.assessed_value_source || !String(i.assessed_value_source.source || "").trim()) {
    v.add("MISSING_INPUT", "assessed value needs a source (assessor URL or record) and should include a tax year");
  }

  if (!isFiniteNumber(i.valuation_res)) {
    v.add("MISSING_INPUT", "valuation_res is required (do not read a missing value as 0)");
  } else if (i.valuation_res < 0 || i.valuation_res > RANGE_LIMITS.value) {
    v.add("RANGE", `valuation_res ${i.valuation_res} is out of range`);
  }
  if (!isFiniteNumber(i.valuation_nonres)) {
    v.add("MISSING_INPUT", "valuation_nonres is required (do not read a missing value as 0; use 0 only when there is no non-residential valuation)");
  } else if (i.valuation_nonres < 0 || i.valuation_nonres > RANGE_LIMITS.value) {
    v.add("RANGE", `valuation_nonres ${i.valuation_nonres} is out of range`);
  }
  if (!isFiniteNumber(i.abated_share)) {
    v.add("MISSING_INPUT", "abated_share is required and must be in [0, 1]");
  } else if (i.abated_share < 0 || i.abated_share > 1) {
    v.add("RANGE", `abated_share ${i.abated_share} must be in [0, 1]`);
  }

  if (i.jobs_status === "unknown") {
    v.add("JOBS_UNKNOWN", "jobs are marked unknown; will not guess");
  }
  const allowedJobSources = new Set(JOB_COUNT_PLAUSIBILITY.source_types as readonly string[]);
  for (const u of uses) {
    const cls = u.use_class;
    if (isOutOfScopeUseClass(cls)) {
      const msg = outOfScopeMessage(cls) ?? "out of scope";
      v.add("OUT_OF_SCOPE", msg);
    } else if (!useClassSpec(cls)) {
      v.add("UNSUPPORTED_USE_CLASS", `${cls}`);
    }
    if (!isFiniteNumber(u.sqft) || !(u.sqft > 0) || u.sqft > RANGE_LIMITS.sqft) v.add("RANGE", `use ${u.id} sqft`);
    const spec = useClassSpec(cls);
    const isMfg = spec && !spec.needs_cbecs_density;
    const sub = (u as { naics_subsector?: unknown }).naics_subsector;
    if (sub != null) {
      if (!isMfg || typeof sub !== "string" || !/^3[1-3]\d$/.test(sub)) {
        v.add("RANGE", `use ${u.id} naics_subsector must be a 3-digit manufacturing NAICS (311-339) and only on manufacturing uses`);
      }
    }
    if (isMfg) {
      const src = u.job_count_source;
      const hasSrc =
        src &&
        allowedJobSources.has(src.source_type) &&
        typeof src.name === "string" &&
        src.name.trim().length > 0 &&
        isStrictIsoDate(src.date);
      if (!isFiniteNumber(u.claimed_jobs) || u.claimed_jobs < 0 || !hasSrc) {
        v.add("JOB_COUNT_NEEDED", "not scorable: job count needed");
      } else if (u.claimed_jobs > RANGE_LIMITS.jobs) {
        v.add("RANGE", `use ${u.id} claimed_jobs is above the typo ceiling`);
      }
    } else if (!isFiniteNumber(u.claimed_jobs) || u.claimed_jobs < 0) {
      v.add("MISSING_INPUT", `use ${u.id} claimed_jobs is required (or mark jobs_status=unknown to fail closed)`);
    }
  }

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
        if (b.ami_pct_cap != null && (!isFiniteNumber(b.ami_pct_cap) || b.ami_pct_cap < 0 || b.ami_pct_cap > 300)) {
          v.add("RANGE", "existing_homes ami_pct_cap is out of range");
        }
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

  const cov = i.covenant_tiers ?? [];
  if (i.covenant_tiers) {
    const nCov = cov.reduce((s, r) => s + (r.count || 0), 0);
    if (totalUnits > 0 && nCov !== totalUnits) {
      v.add("DISCREPANCY", `covenant tier counts (${nCov}) must equal units total (${totalUnits})`);
    }
    for (const t of cov) {
      if (t.ami_pct_cap != null && (!isFiniteNumber(t.ami_pct_cap) || t.ami_pct_cap < 0 || t.ami_pct_cap > 300)) {
        v.add("RANGE", `covenant ami_pct_cap ${String(t.ami_pct_cap)} is out of range`);
      }
    }
  }

  function bandCountSum(label: string, rows: { count?: unknown }[]): number {
    let sum = 0;
    let ok = true;
    for (const r of rows) {
      if (!Number.isInteger(r.count) || (r.count as number) < 0) {
        v.add("RANGE", `${label} count must be an integer ≥ 0 (no negatives, no fractions)`);
        ok = false;
      } else {
        sum += r.count as number;
      }
    }
    return ok ? sum : sum;
  }

  if ((i.tenure === "rent" || i.tenure === "mixed") && totalUnits > 0) {
    const rents = i.rents ?? [];
    for (const r of rents) {
      const missing = r.monthly_rent == null || (typeof r.monthly_rent === "number" && r.monthly_rent === 0);
      if (missing) {
        v.add("RENT_NEEDED", "each rent band needs a monthly_rent above 0 and at most RENT_MAX");
      } else if (!isFiniteNumber(r.monthly_rent) || r.monthly_rent < 0 || r.monthly_rent > RENT_MAX) {
        v.add("INVALID_INPUT", "each rent band needs a monthly_rent above 0 and at most RENT_MAX");
      } else {
        const floor = rentValueFloor(String(i.county_fips || ""), (r as { bedrooms?: number }).bedrooms);
        if (!floor.ok) {
          v.add("IMPLAUSIBLE_FLOOR_DATA_MISSING", floor.detail);
        } else {
          usedImplausibleFloor = true;
          if (isBelowValueFloor(r.monthly_rent, floor.basis, floor.share)) {
            v.add(
              "IMPLAUSIBLE_VALUE",
              `monthly_rent ${r.monthly_rent} is below ${floor.share * 100}% of own-county ${floor.source} $${floor.basis} (floor $${floorThreshold(floor)}; JUDGMENT) and is treated as a typo, not UH`
            );
          }
        }
      }
    }
    const nRent = bandCountSum("rent band", rents);
    if (i.tenure === "rent") {
      if (rents.length === 0 || nRent !== totalUnits) {
        v.add("DISCREPANCY", `rent-roll counts (${nRent}) must equal units total (${totalUnits})`);
      }
    }
  }

  if ((i.tenure === "for_sale" || i.tenure === "mixed") && totalUnits > 0) {
    const bands = i.sale_bands ?? [];
    const nSale = bandCountSum("sale_bands", bands);
    const nRentOnly = i.tenure === "mixed" ? (i.rents ?? []).reduce((s, r) => s + (Number.isInteger(r.count) && (r.count as number) >= 0 ? (r.count as number) : 0), 0) : 0;
    if (i.tenure === "for_sale") {
      if (bands.length === 0 || nSale !== totalUnits) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      }
    } else {
      const uncovered = totalUnits - nRentOnly;
      if (uncovered > 0 && (bands.length === 0 || nSale !== uncovered)) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      }
      if (nRentOnly + nSale !== totalUnits && (bands.length > 0 || (i.rents ?? []).length > 0)) {
        v.add("DISCREPANCY", `rent-roll (${nRentOnly}) plus sale-band counts (${nSale}) must equal units total (${totalUnits})`);
      }
    }
    for (const b of bands) {
      if (!isFiniteNumber(b.sale_price) || !(b.sale_price > 0) || b.sale_price > RANGE_LIMITS.value) {
        v.add("SALE_PRICE_NEEDED", "sale price needed");
      } else {
        const floor = saleValueFloor(String(i.county_fips || ""));
        if (!floor.ok) {
          v.add("IMPLAUSIBLE_FLOOR_DATA_MISSING", floor.detail);
        } else {
          usedImplausibleFloor = true;
          if (isBelowValueFloor(b.sale_price, floor.basis, floor.share)) {
            v.add(
              "IMPLAUSIBLE_VALUE",
              `sale_price ${b.sale_price} is below ${floor.share * 100}% of own-county ${floor.source} $${floor.basis} (floor $${floorThreshold(floor)}; JUDGMENT) and is treated as a typo, not UH`
            );
          }
        }
      }
    }
  }

  if (i.hud_mfi) {
    const pinned =
      typeof i.county_fips === "string" && typeof i.tract_geoid === "string" ? hudForProject(i.county_fips, i.tract_geoid).mfi : null;
    // S1: a pinned county MFI is kept; the intake figure is ignored (and flagged in score), even if out of range.
    if (pinned == null) {
      if (!isFiniteNumber(i.hud_mfi.value) || i.hud_mfi.value < HUD_MFI_MIN || i.hud_mfi.value > HUD_MFI_MAX) {
        v.add("RANGE", `intake hud_mfi ${String(i.hud_mfi.value)} is out of range`);
      }
      if (!i.hud_mfi.source || !String(i.hud_mfi.source).trim()) {
        v.add("MISSING_INPUT", "intake hud_mfi must name its source");
      }
    }
  }

  // Daniel (8:36 AM): every provided project fact carries {value, source, date, source_type}.
  for (const r of validateProvenance(i, now)) v.add(r.code, r.detail);

  return { intake: v.ok() ? (i as ProjectIntake) : undefined, reasons: v.reasons, usedImplausibleFloor };
}
