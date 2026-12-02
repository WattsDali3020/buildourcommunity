// Presentational: one or two census tracts / block groups in the selected county (UX patterns 3 and 5).
// Copy: Legal pr2_pr3_page_wording_20261201.md (sha 8e89d532...87fc) section 2, verbatim via LEGAL_PR2. Bars show the Modeler's
// tract v1.3 values (comparison group: other neighborhoods in this county; own-state if the county has fewer than 5). Never filled from a neighbour.
import { HOUSING_LABELS, HOUSING_TOOLTIP } from "@/lib/countyRci";
import {
  LEGAL_PR2, S0_NOTE, STATE_NAMES, fallbackText, JOB_CENTER_TRACT, LOW_N_TRACT, DATA_CENTER_NOTE, lodesYearText, runLabelTract, TRACT_CHANGELOG, TRACT_COPY, areaBars, areaName, rankLine, type AreaRec, type ShadeLevel, type TractIndex,
} from "@/lib/tractRci";

const RUN_DATE = "December 1, 2026 (America/New_York)";

function MiniBar({ value, label }: { value: number | null; label: string }) {
  const half = value == null ? 0 : Math.min(50, Math.abs(value - 50));
  return (
    <div role="img" aria-label={value == null ? `${label}: not scorable` : `${label}: ${Math.round(value)} out of 100, 50 is the typical neighborhood in its comparison group`} className="relative h-2 rounded-full bg-muted overflow-hidden">
      <div className="absolute inset-y-0 left-1/2 w-px bg-foreground/40" />
      {value != null && <div className="absolute inset-y-0" style={{ background: value < 50 ? "#1d4ed8" : "#b45309", width: `${half}%`, left: value < 50 ? `${50 - half}%` : "50%" }} />}
    </div>
  );
}

export function areaTitleName(g: string): string {
  return g.length === 12 ? g : areaName(g).replace(/^Census Tract /, "");
}

export function sourceLines(idx: TractIndex, st: string): string[] {
  const e = idx.states[st]; const out: string[] = [];
  out.push(LEGAL_PR2.source("U.S. Census Bureau", "American Community Survey 5-year, tracts and block groups", idx.sources.acs?.vintage ?? "2020-2024", "Homes"));
  if (e?.lodes_year) out.push(LEGAL_PR2.source("U.S. Census Bureau", "LEHD Origin-Destination Employment Statistics (LODES 8.5)",
    `${e.lodes_year}${e.growth_from ? ` (growth from ${e.growth_from})` : ""}${e.note ? `, ${e.note}` : ""}`, "Storefronts and local businesses; Factories, warehouses & transport"));
  out.push(LEGAL_PR2.source("U.S. Census Bureau", "cartographic boundary files 1:500,000", idx.sources.geometry?.vintage ?? "2024", "map shapes"));
  return out;
}

export function AreaCard({ area, idx, county, state }: { area: AreaRec; idx: TractIndex; county: string; state?: string }) {
  const lvl: ShadeLevel = area.g.length === 12 ? "bg" : "tract";
  const st = area.g.slice(0, 2);
  const stateName = state ?? STATE_NAMES[st] ?? idx.states[st]?.postal ?? "this state";
  const peer = area.p?.[0] ?? "c";
  const e = idx.states[st];
  const group = peer === "s" ? LEGAL_PR2.groupState(stateName) : LEGAL_PR2.groupCounty;
  const vint = `American Community Survey ${idx.sources.acs?.vintage ?? "2020-2024"}${e?.lodes_year ? `, LODES 8.5 ${e.lodes_year}` : ""}`;
  const title = LEGAL_PR2.title(lvl, areaTitleName(area.g), county, stateName);
  return (
    <section className="border rounded-md p-3" data-testid={`area-${area.g}`} aria-label={title}>
      <h3 className="font-serif text-lg leading-tight">{title}</h3>
      <p className="text-xs" data-testid="area-subhead">{LEGAL_PR2.subhead(lvl, county, stateName)}</p>
      <p className="text-xs text-muted-foreground">GEOID {area.g}{area.pop != null ? ` \u00b7 ${area.pop.toLocaleString("en-US")} residents (ACS 2020-2024, estimate)` : ""}</p>
      <p className="text-xs mt-1" data-testid="area-rank-line">{rankLine(peer, stateName)}{peer === "s0" ? ` ${S0_NOTE(stateName)}` : ""}</p>
      <p className="text-xs mt-1 mb-2" data-testid="area-intro">{LEGAL_PR2.intro}</p>
      <div className="space-y-3">
        {areaBars(area, idx).map((v) => (
          <div key={v.bar} data-testid={`area-bar-${v.bar}`}>
            <div className="flex justify-between gap-2 text-xs"><span className="font-medium">{LEGAL_PR2.bars[v.bar]}</span>
              <span className="tabular-nums">{v.value != null ? TRACT_COPY.valueLine(v.value) : LEGAL_PR2.notScorable}</span></div>
            <MiniBar value={v.value} label={LEGAL_PR2.bars[v.bar]} />
            <p className="text-[11px] text-muted-foreground">{LEGAL_PR2.perBar}</p>
            {v.value == null && v.reason && <p className="text-[11px]" data-testid={`area-reason-${v.bar}`}>Reason: {v.reason}</p>}
            {v.bar === "R" && area.Rs && (
              <ul className="text-[11px] mt-1 space-y-0.5" data-testid="homes-drilldown" aria-label="Homes drill-down">
                {(["housing_premium", "housing_worker", "housing_underemployed"] as const).map((k, i) => (
                  <li key={k} title={HOUSING_TOOLTIP}>{HOUSING_LABELS[k]}{" \u2014 "}{area.Rs![i] == null ? "Not scorable" : `${area.Rs![i]!.toFixed(2)} (scale \u22121 to +1)`}. <span className="text-muted-foreground">{HOUSING_TOOLTIP}</span></li>
                ))}
              </ul>
            )}
            {v.subs && v.value != null && (v.subs[0] != null || v.subs[1] != null) && (
              <p className="text-[11px] text-muted-foreground">Workers reading: {v.subs[0] == null ? "not available" : `${Math.round(v.subs[0])} of 100`}{" \u00b7 "}Job growth reading ({e?.growth_from}-{e?.lodes_year}): {v.subs[1] == null ? "not available" : `${Math.round(v.subs[1])} of 100`}</p>
            )}
            {v.lowN && v.value != null && <p className="text-[11px]">{LOW_N_TRACT}</p>}
          </div>
        ))}
      </div>
      {area.jc ? <p className="text-[11px] text-muted-foreground mt-2" data-testid="area-job-center">{JOB_CENTER_TRACT}</p> : null}
      <p className="text-[11px] text-muted-foreground mt-2" data-testid="area-lodes-year">{lodesYearText(e, stateName)}</p>
      <p className="text-[11px] text-muted-foreground" data-testid="area-data-center">{DATA_CENTER_NOTE}</p>
      {area.f?.length ? <p className="text-[11px] text-muted-foreground" data-testid="parent-fallback">{fallbackText(area.f)}</p> : null}
      <p className="text-[11px] text-muted-foreground mt-2" data-testid="area-run-label">{runLabelTract(idx.run_id)}</p>
      <p className="text-[11px] text-muted-foreground" data-testid="area-run-detail">{RUN_DATE}. Comparison group: {group}, {vint}.</p>
      <p className="text-[11px] text-muted-foreground" data-testid="tract-label-changelog">{TRACT_CHANGELOG}</p>
      <div className="text-[11px] text-muted-foreground" data-testid="area-sources"><span>Sources:</span>{sourceLines(idx, st).map((l) => <p key={l}>{l}</p>)}</div>
    </section>
  );
}

export function TractPanel({ pins, byG, idx, county, state, note, onClear }: {
  pins: string[]; byG: Map<string, AreaRec>; idx: TractIndex; county: string; state?: string; note?: string | null; onClear?: () => void;
}) {
  const areas = pins.map((g) => byG.get(g)).filter(Boolean) as AreaRec[];
  return (
    <section className="space-y-3 mt-6" data-testid="tract-panel" aria-labelledby="tract-panel-h">
      <h2 id="tract-panel-h" className="font-serif text-xl">{LEGAL_PR2.header}</h2>
      <div className="flex items-baseline justify-between"><p className="text-sm font-semibold">{areas.length === 2 ? "Compare two areas in this county" : "Area in this county"}</p>
        {areas.length > 0 && onClear && <button type="button" className="text-xs underline min-h-[44px] min-w-[44px]" onClick={onClear}>Clear</button>}</div>
      <p role="status" aria-live="polite" className="text-xs">{note ?? ""}</p>
      {areas.length === 0 ? <p className="text-xs text-muted-foreground">{TRACT_COPY.zoomPrompt} {TRACT_COPY.compareHint}</p>
        : <div className={areas.length === 2 ? "grid gap-3" : ""}>{areas.map((a) => <AreaCard key={a.g} area={a} idx={idx} county={county} state={state} />)}</div>}
    </section>
  );
}
