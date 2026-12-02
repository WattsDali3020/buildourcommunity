// Always-on legend (UX pattern 2/5): what the colours mean at the current geography, with unit, comparison group and vintage.
import { COPY, colorFor, type GroupKey } from "@/lib/countyRci";
import { AREA_BAR_SHORT, TRACT_COPY, type Level } from "@/lib/tractRci";

// showPerBar: false once a county is picked, because the bars panel then shows the early-estimate label (once per first screen).
export function MapLegend({ level, bar, lodesLine, showPerBar = true }: { level: Level; bar: GroupKey; lodesLine?: string | null; showPerBar?: boolean }) {
  const county = level === "county";
  return (
    <div className={`text-xs text-muted-foreground ${showPerBar ? "mt-0" : "mt-1"} md:mt-2`} role="region" aria-label="Legend" data-testid="map-legend">
      <p className="font-medium text-foreground">{TRACT_COPY.legendTitle(level)}: {AREA_BAR_SHORT[bar]}</p>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 sm:gap-2 mt-0.5 sm:mt-1 text-[11px] sm:text-xs">
        <span>{county ? "below the typical county" : "below the typical neighborhood in this county"}</span>
        {[20, 35, 50, 65, 80].map((v) => <span key={v} title={`${v} of 100`} role="img" aria-label={`${v} of 100`} className={showPerBar ? "w-3 sm:w-7" : "w-4 sm:w-7"} style={{ background: colorFor(v), height: 10, display: "inline-block", border: "1px solid #52525b" }} />)}
        <span>{county ? "above" : "above"}</span>
        <span role="img" aria-label="grey: Not scorable" className={showPerBar ? "w-3 sm:w-7" : "w-4 sm:w-7"} style={{ background: colorFor(null), height: 10, display: "inline-block", border: "1px solid #52525b" }} /><span>Not scorable</span>
      </div>
      {/* The scale and source facts are the same text as before, kept in one closed disclosure so they no longer sit as a
          multi-line block above the map; the colour ramp above stays visible. */}
      <details className="mt-0.5" data-testid="legend-sources">
        <summary className="cursor-pointer underline underline-offset-2 text-[11px] min-h-[28px] sm:min-h-0 inline-flex items-center">Scale and sources</summary>
        <p className="text-[11px] leading-snug">{county
          ? "Scale: 0 to 100, 50 is the typical US county. County sources: Census County Business Patterns 2019 and 2023, ACS 2020-2024."
          : `Scale: 0 to 100, 50 is the typical neighborhood among other neighborhoods in this county (other neighborhoods in the state if the county has fewer than 5). ${lodesLine ?? ""}`}</p>
      </details>
      {showPerBar && <p className="text-[11px] leading-snug">{COPY.perBar}</p>}
    </div>
  );
}
