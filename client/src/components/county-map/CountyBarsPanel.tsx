// Presentational panel: three bars (homes / storefronts / industrial) for one county, with the required labels.
// No router, query or DOM dependencies so it can be rendered to a string in tests.
import {
  BAR_ORDER, COPY, CORRECTIONS_URL, growthMissingText, HOUSING_TOOLTIP, barLabel, featureLabel, judgmentDisplay, safeHover, LOW_N_TEXT, METHOD_NOTES, SUB_COPY, SECTOR_COPY, HOUSING_COPY, driverText, detailValue, inputRows, runLabel, describe, fmt, groupValue, percentileText, ratioLine, reasonText, sourceLine, subBars,
  type CountyRciMeta, type CountyRec, type GroupKey,
} from "@/lib/countyRci";

function Bar({ value, label }: { value: number | null; label: string }) {
  const half = value == null ? 0 : Math.min(50, Math.abs(value - 50));
  return (
    <div role="img" aria-label={`${label}: ${fmt(value)} out of 100, 50 is the typical county`} className="relative h-3 md:h-3.5 rounded-full bg-muted overflow-hidden">
      <div className="absolute inset-y-0 left-1/2 w-px bg-foreground/40" />
      {value != null && (
        <div className="absolute inset-y-0" style={{ background: value < 50 ? "#2563eb" : "#d97706", width: `${half}%`, left: value < 50 ? `${50 - half}%` : "50%" }} />
      )}
    </div>
  );
}

export function CountyBarsPanel({
  county, meta, detail, today, detailError,
}: { county: CountyRec; meta: CountyRciMeta; detail?: Record<string, [number | null, number | null]> | null; detailError?: boolean; today?: Date }) {
  return (
    <section aria-labelledby="county-title" data-testid="county-panel">
      <h2 id="county-title" className="font-serif text-lg leading-tight md:text-2xl mb-0.5 md:mb-1">{county.n}, {county.s}</h2>
      <p className="text-[11px] leading-snug md:text-xs text-muted-foreground mb-1.5 md:mb-4">{COPY.countyIntro}</p>
      {/* S23 first screen: the three summary bars sit together; the housing groups, sub-bars, sector notes, sources and
          input tables are inside each figure's existing disclosure below the three bars (same text, same values). */}
      <div className="space-y-2 md:space-y-4" data-testid="summary-bars">
        {BAR_ORDER.map((k: GroupKey) => {
          const v = groupValue(county, k);
          const why = reasonText(county, k, meta);
          return (
            <div key={k} data-testid={`bar-${k}`}>
              {/* The number and the bar are the visual; under each bar only the plain reading. The early-estimate label is shown once, after the three bars. */}
              <div className="flex items-end justify-between gap-3">
                <h3 className="text-sm font-semibold leading-tight">{COPY.barLabels[k]}</h3>
                <p className="tabular-nums whitespace-nowrap leading-none">{v == null ? <span className="text-sm">Not scorable</span> : <><span className="text-xl md:text-2xl font-semibold">{fmt(v)}</span><span className="sr-only"> {"\u00b7"} </span></>}</p>
              </div>
              <div className="mt-1"><Bar value={v} label={COPY.barLabels[k]} /></div>
              {v != null && <p className="text-[11px] leading-tight mt-0.5 md:mt-1 font-medium">{describe(v)}</p>}
              {why && <p className="text-xs" data-testid={`reason-${k}`}>{COPY.missing} <span className="text-muted-foreground">({why})</span></p>}
              {k === "I" && county.su ? <p className="text-xs text-muted-foreground" data-testid="split-undefined">{meta.reason_codes.SPLIT_UNDEFINED}</p> : null}
              {k === "C" && county.job_center && county.C != null && county.I != null && <p className="text-xs font-medium mt-1" data-testid="job-center" title={SUB_COPY.jobCenterRule}>{SUB_COPY.jobCenter}</p>}
              {county.low_n?.includes(k) && <p className="text-xs" data-testid={`low-n-${k}`}>{LOW_N_TEXT}</p>}
            </div>
          );
        })}
        <p className="text-[11px] leading-snug text-muted-foreground" data-testid="early-estimate">{COPY.perBar}</p>
      </div>
      <div className="mt-4 space-y-3">
        {BAR_ORDER.map((k: GroupKey) => {
          const ratio = ratioLine(county, k);
          return (
            <div key={k} className="border-t pt-2">
              <p className="text-xs font-semibold">{COPY.barLabels[k]}</p>
              {k === "R" ? (
                <details className="mt-1" data-testid="nine-bar-R">
                  <summary className="text-xs cursor-pointer py-[14px]">Nine-bar detail behind this figure</summary>
                  <div className="mt-2 pl-3 border-l space-y-2" data-testid="sub-R">
                    <p className="text-xs font-medium">{HOUSING_COPY.heading}</p>
                    {meta.mapping.R.bars.map((bk) => {
                      const sc = county.b[bk]?.[0] ?? null; const v = sc == null ? null : 50 + 50 * sc;
                      return (
                        <div key={bk} data-testid={`sub-R-${bk}`}>
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="text-xs" title={HOUSING_TOOLTIP}>{barLabel(bk)}</p>
                            <p className="text-xs tabular-nums">{v == null ? "Not available" : `${fmt(v)} \u00b7 ${describe(v)}`}</p>
                          </div>
                          <Bar value={v} label={barLabel(bk)} />
                        </div>
                      );
                    })}
                    <p className="text-xs text-muted-foreground">{HOUSING_COPY.note}</p>
                    <p className="text-xs text-muted-foreground" data-testid="housing-tooltip">{HOUSING_TOOLTIP}</p>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">Sources: {sourceLine(k, meta, today)}.</p>
                  <ul className="text-xs mt-1 space-y-1">
                    {meta.mapping.R.bars.map((bk) => {
                      const [sc, cov] = county.b[bk] ?? [null, 0];
                      return (
                        <li key={bk}>
                          <span title={HOUSING_TOOLTIP}>{barLabel(bk)}</span>: {sc == null ? "Not scorable" : sc.toFixed(2)} (scale \u22121 to +1; inputs available {Math.round(cov * 100)}%)
                        </li>
                      );
                    })}
                  </ul>
                  {detailError && <p className="text-xs mt-2" data-testid="detail-error">The input detail file could not be loaded. {COPY.missing}</p>}
                  {detail && (
                    <table className="text-xs mt-2 w-full">
                      <thead><tr><th className="text-left">Input</th><th className="text-right">Value</th><th className="text-right">Vs typical county (z)</th></tr></thead>
                      <tbody>
                        {Array.from(new Set(meta.mapping.R.bars.flatMap((bk) => meta.bars[bk].components.map((c) => c.feature)))).map((f) => (
                          <tr key={f}>
                            <td title={safeHover(meta.features[f]?.formula)}>{featureLabel(f)}</td>
                            <td className="text-right tabular-nums">{detailValue(f, detail[f]?.[0])}</td>
                            <td className="text-right tabular-nums">{detail[f]?.[1] ?? "n/a"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </details>
              ) : (
                <details className="mt-1" data-testid={`inputs-${k}`}>
                  <summary className="text-xs cursor-pointer py-[14px]">Inputs behind this figure</summary>
                  <p className="text-xs text-muted-foreground" data-testid={`sectors-${k}`}>{SECTOR_COPY[k as "C" | "I"]}</p>
                  {ratio && <p className="text-xs text-muted-foreground">{ratio}</p>}
                  {k === "C" && county.dc ? <p className="text-xs text-muted-foreground">{county.dc.toLocaleString("en-US")} data-center jobs (NAICS 518210) are not counted.</p> : null}
                  {(() => {
                    const sb = subBars(county, k);
                    if (!sb.workers || !sb.growth) return null;
                    if ((k === "C" ? county.C : county.I) == null) return null;   // Auditor R3-2: no sub-bars or growth note when the headline is Not scorable
                    const rows: { key: string; label: string; v: number | null; pct: number | null }[] = [
                      { key: "workers", label: SUB_COPY.workers, v: sb.workers[0], pct: sb.workers[2] },
                      { key: "growth", label: SUB_COPY.growth, v: sb.growth[0], pct: sb.growth[2] },
                    ];
                    return (
                      <div className="mt-2 pl-3 border-l space-y-2" data-testid={`sub-${k}`}>
                        {rows.map((r) => (
                          <div key={r.key} data-testid={`sub-${k}-${r.key}`}>
                            <div className="flex items-baseline justify-between gap-3">
                              <p className="text-xs font-medium">{r.label}</p>
                              <p className="text-xs tabular-nums">{r.v == null ? "Not available" : `${fmt(r.v)} \u00b7 ${describe(r.v)}`}</p>
                            </div>
                            <Bar value={r.v} label={r.label} />
                            {percentileText(r.pct) && <p className="text-xs text-muted-foreground">{percentileText(r.pct)}</p>}
                            {r.key === "growth" && driverText(k === "C" ? county.Cd : county.Id) && (
                              <p className="text-xs text-muted-foreground" data-testid={`driver-${k}`} title="County Business Patterns 2019 and 2023, NAICS 2-digit employment">{driverText(k === "C" ? county.Cd : county.Id)}</p>
                            )}
                          </div>
                        ))}
                        {sb.growth[0] == null && growthMissingText(county, k as "C" | "I", meta) && <p className="text-xs" data-testid={`growth-missing-${k}`}>{growthMissingText(county, k as "C" | "I", meta)}</p>}
                        {(sb.workers[0] ?? 100) <= 20 && <p className="text-xs text-muted-foreground">{SUB_COPY.note}</p>}
                        {county.low_n?.includes(`${k}_growth`) && <p className="text-xs">{LOW_N_TEXT}</p>}
                      </div>
                    );
                  })()}
                  <p className="text-xs text-muted-foreground mt-2">Sources: {sourceLine(k, meta, today)}.</p>
                  <table className="text-xs mt-2 w-full">
                    <thead><tr><th className="text-left">Input</th><th className="text-right">Value</th><th className="text-left pl-2">Source</th></tr></thead>
                    <tbody>
                      {inputRows(county, k as "C" | "I").map((r) => (
                        <tr key={r.label}><td>{r.label}</td><td className="text-right tabular-nums">{r.value}</td><td className="pl-2 text-muted-foreground">{r.source}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground mt-4">{COPY.barNote}</p>
      <p className="text-[11px] leading-snug text-muted-foreground mt-1">{METHOD_NOTES.scale}</p>
    </section>
  );
}

export function PageStatement({ meta }: { meta: CountyRciMeta }) {
  return (
    <div className="text-sm space-y-3" data-testid="page-statement">
      <p><strong>What this page is:</strong> {COPY.whatItIs}</p>
      <p><strong>What this page is not:</strong> {COPY.whatItIsNot}</p>
      <p>{METHOD_NOTES.engine}</p>
      <p data-testid="label-changelog">{METHOD_NOTES.changelog}</p>
      <div>
        <p className="font-semibold">Data sources</p>
        <ul className="list-disc pl-5">
          <li>U.S. Census Bureau — American Community Survey 5-year, county — {meta.sources.acs.vintage} — used for: county bars (homes) and the nine-bar detail. Review date {meta.sources.acs.expires_on}.</li>
          <li>U.S. Census Bureau — County Business Patterns, county — {meta.sources.cbp.vintage} — used for: county bars (local jobs for storefronts and industrial; business inputs). Review date {meta.sources.cbp.expires_on}.</li>
          <li>U.S. Census Bureau — American Community Survey 5-year, county, table C24070 (workers by industry and class of worker) — {meta.sources.acs_industry.vintage} — used for: resident workers for storefronts and industrial. Review date {meta.sources.acs_industry.expires_on}.</li>
          <li>U.S. Census Bureau — County Business Patterns, county — {meta.sources.cbp_2019.vintage} — used for: job-growth reading only (2019 to 2023). Review date {meta.sources.cbp_2019.expires_on}.</li>
          <li>U.S. Census Bureau — cartographic boundary files, counties — {meta.sources.geometry.vintage} — used for: map outlines.</li>
        </ul>
        <p className="text-xs text-muted-foreground mt-1">Refresh: {meta.refresh}</p>
      </div>
      <div>
        <p className="font-semibold">Judgment calls in the method</p>
        <ul className="list-disc pl-5 text-xs">{meta.judgments.map((j) => <li key={j}>{judgmentDisplay(j)}</li>)}</ul>
      </div>
      <p data-testid="run-label">Run label: {runLabel(meta)}</p>
      <p data-testid="corrections">
        {COPY.corrections.split(CORRECTIONS_URL)[0]}
        <a href={CORRECTIONS_URL} target="_blank" rel="noopener noreferrer" className="underline break-all">{CORRECTIONS_URL}</a>
        {COPY.corrections.split(CORRECTIONS_URL)[1]}
      </p>
      <p className="text-xs text-muted-foreground">
        Not scorable by design: storefront and industrial bars for Puerto Rico (County Business Patterns does not cover it), Kalawao County, HI and King County, TX (no County Business Patterns row). {COPY.missing}
      </p>
    </div>
  );
}
